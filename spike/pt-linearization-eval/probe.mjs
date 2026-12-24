/** Synthetic-only qpdf WASM and PDF.js Node HTTP Range probe. No app shipping code. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

// The wrapper writes CLI results to stdout regardless of the supplied print callback.
// A subprocess makes actual exit status and diagnostics independently observable.
if (process.argv[2] === '--qpdf-child') {
  const [dir, inputPath, outputPath, ...args] = process.argv.slice(3)
  const require = createRequire(join(dir, 'package.json'))
  const createQpdf = require('@neslinesli93/qpdf-wasm')
  const wasmPath = require.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm')
  const qpdf = await createQpdf({ locateFile: () => wasmPath })
  if (args.includes('/input.pdf')) qpdf.FS.writeFile('/input.pdf', readFileSync(inputPath))
  const code = qpdf.callMain(args)
  if (args.includes('/result.pdf') && code === 0) writeFileSync(outputPath, qpdf.FS.readFile('/result.pdf'))
  process.exit(code)
}
const [dependencyDir, appDir, workDir] = process.argv.slice(2).map(p => resolve(p))
const appRequire = createRequire(join(appDir, 'package.json'))
const pdfjs = await import(pathToFileURL(appRequire.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href)
const packageRoot = dirname(appRequire.resolve('pdfjs-dist/package.json'))
const { createCanvas } = appRequire('@napi-rs/canvas')

function runQpdf(args, bytes) {
  const inputPath = join(workDir, 'temporary-input.pdf'), outputPath = join(workDir, 'temporary-output.pdf')
  if (bytes) writeFileSync(inputPath, bytes)
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--qpdf-child',
    dependencyDir, inputPath, outputPath, ...args], { encoding: 'utf8', timeout: 15000 })
  assert(!child.error && child.status !== null, String(child.error ?? child.signal))
  const messages = (child.stdout + '\n' + child.stderr).trim().split('\n')
  const output = args.includes('/result.pdf') && child.status === 0 ? readFileSync(outputPath) : null
  return { code: child.status, messages, output }
}
const version = await runQpdf(['--version'])
assert.equal(version.code, 0)
const results = []
for (const name of ['small', 'large']) {
  const bytes = readFileSync(join(workDir, name + '.pdf'))
  const transformed = await runQpdf(['--linearize', '--stream-data=preserve', '--object-streams=preserve', '/input.pdf', '/result.pdf'], bytes)
  assert.equal(transformed.code, 0, transformed.messages.join('\n'))
  const checked = await runQpdf(['--check-linearization', '/input.pdf'], transformed.output)
  assert.equal(checked.code, 0, checked.messages.join('\n'))
  assert(checked.messages.some(line => /no linearization errors/i.test(line)), checked.messages.join('\n'))
  writeFileSync(join(workDir, name + '-linearized.pdf'), transformed.output)
  // Corrupt only the claimed file length (same number of characters): structure verifier must refuse.
  const source = transformed.output.toString('latin1')
  const broken = Buffer.from(source.replace(/(\/L\s+)(\d+)/, (_, prefix, length) =>
    prefix + String(Number(length) + 1).padStart(length.length, '0')), 'latin1')
  assert.notDeepEqual(broken, transformed.output)
  const corrupt = await runQpdf(['--check-linearization', '/input.pdf'], broken)
  assert(corrupt.code !== 0 || !corrupt.messages.some(line => /no linearization errors/i.test(line)), 'Tampered linearization was positively certified')
  assert(corrupt.messages.some(line => /not linearized|linearization.*error/i.test(line)), corrupt.messages.join('\n'))
  results.push({ fixture: name, qpdfCheck: checked.messages, qpdfCheckCode: checked.code, tamperedCheckCode: corrupt.code, tamperedCheckMessages: corrupt.messages })
}

// Real localhost HTTP 206 responses with an intentionally slow initial 200 body. Node PDF.js
// uses its own network implementation; this is not browser/production deployment evidence.
async function measureRange(file) {
  const data = readFileSync(file), requests = []
  const server = createServer((request, response) => {
    const header = request.headers.range
    const match = header && /^bytes=(\d+)-(\d+)$/.exec(header)
    if (header && !match) { response.writeHead(416); response.end(); return }
    const start = match ? Number(match[1]) : 0
    const end = match ? Math.min(Number(match[2]) + 1, data.length) : data.length
    if (start >= end) { response.writeHead(416); response.end(); return }
    const row = { range: header ?? null, status: match ? 206 : 200, writtenBodyBytes: 0 }
    requests.push(row)
    response.writeHead(row.status, {
      'Content-Type': 'application/pdf', 'Content-Length': end - start,
      'Accept-Ranges': 'bytes', ...(match ? { 'Content-Range': `bytes ${start}-${end - 1}/${data.length}` } : {}),
    })
    response.flushHeaders()
    if (match) {
      response.end(data.subarray(start, end)); row.writtenBodyBytes = end - start
    } else {
      let position = start
      const timer = setInterval(() => {
        if (response.destroyed) { clearInterval(timer); return }
        const next = Math.min(end, position + 4096)
        response.write(data.subarray(position, next)); row.writtenBodyBytes += next - position
        position = next
        if (position === end) { clearInterval(timer); response.end() }
      }, 30)
      response.on('close', () => clearInterval(timer))
    }
  })
  await new Promise((ok, reject) => server.listen(0, '127.0.0.1', ok).once('error', reject))
  const task = pdfjs.getDocument({
    url: `http://127.0.0.1:${server.address().port}/synthetic.pdf`,
    disableAutoFetch: true, disableStream: true, rangeChunkSize: 65536,
    standardFontDataUrl: join(packageRoot, 'standard_fonts') + '/',
  })
  let timer
  try {
    const result = await Promise.race([
      (async () => {
        const document = await task.promise
        const page = await document.getPage(1)
        const text = (await page.getTextContent()).items.map(item => item.str).join(' ')
        assert.match(text, /FAST WEB VIEW SYNTHETIC PAGE 1/)
        assert(requests.some(r => r.status === 206), 'No actual range response')
        const bytesAtText = requests.reduce((n, r) => n + r.writtenBodyBytes, 0)
        const viewport = page.getViewport({ scale: 1 })
        const canvas = createCanvas(viewport.width, viewport.height)
        const context = canvas.getContext('2d')
        await page.render({ canvasContext: context, viewport, canvas }).promise
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
        assert(pixels.some((v, i) => i % 4 !== 3 && v < 100), 'First page render is unexpectedly blank')
        return { firstPageText: text, fileBytes: data.length, requests: structuredClone(requests),
          bodyBytesWrittenBeforeFirstPageText: bytesAtText,
          bodyBytesWrittenBeforeFirstPagePaint: requests.reduce((n, r) => n + r.writtenBodyBytes, 0),
          firstPagePixelSha256: createHash('sha256').update(pixels).digest('hex') }
      })(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error('range probe timeout')), 15000) }),
    ])
    return result
  } finally {
    clearTimeout(timer)
    await task.destroy()
    server.closeAllConnections()
    await new Promise(ok => server.close(ok))
  }
}

const report = { wasmQpdfVersion: version.messages, results, ranges: {} }
for (const name of ['large', 'large-linearized']) report.ranges[name] = await measureRange(join(workDir, name + '.pdf'))
assert.equal(report.ranges.large.firstPagePixelSha256, report.ranges['large-linearized'].firstPagePixelSha256)
console.log(JSON.stringify(report, null, 2))
