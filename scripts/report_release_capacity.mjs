// PT-OPS-003: reproducible static footprint and copied-PDF.js notice inventory.
// This does not measure a browser request, memory, or live Pages transfer.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'

const json = path => JSON.parse(readFileSync(path, 'utf8'))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function assetPath(root, path) {
  assert(typeof path === 'string' && path.length && !path.includes('\\'), 'Invalid asset path')
  const file = resolve(root, path)
  assert(file.startsWith(root + sep), 'Asset path outside dist')
  return file
}

function filesBelow(directory, base = directory) {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap(entry => {
      const file = join(directory, entry.name)
      if (entry.isDirectory()) return filesBelow(file, base)
      assert(entry.isFile(), `Unexpected non-regular file: ${file}`)
      return [relative(base, file).split(sep).join('/')]
    }).sort()
}

function footprint(dir, files) {
  return files.reduce((result, name) => {
    const bytes = readFileSync(assetPath(dir, name))
    result.files++
    result.rawBytes += bytes.length
    result.simulatedGzipBytes += gzipSync(bytes).length
    return result
  }, { files: 0, rawBytes: 0, simulatedGzipBytes: 0 })
}

// Match the static manifest-closure definition in measure_startup.mjs.
// Dynamic imports are deliberately excluded; a separate lab run measures requests.
export function initialManifestFiles(manifest) {
  const keys = new Set(), files = new Set()
  function walk(key) {
    if (keys.has(key)) return
    const entry = manifest[key]
    assert(entry?.file, `Missing manifest import: ${key}`)
    keys.add(key)
    files.add(entry.file)
    for (const css of entry.css ?? []) files.add(css)
    for (const imported of entry.imports ?? []) walk(imported)
  }
  walk('index.html')
  return [...files].sort()
}

function equalCopies(dist, installed, pairs) {
  for (const [source, target] of pairs) {
    const original = readFileSync(assetPath(installed, source))
    const copied = readFileSync(assetPath(dist, target))
    assert(original.equals(copied), `PDF.js asset differs from installed package: ${target}`)
  }
  return footprint(dist, pairs.map(([, target]) => target))
}

export function reportReleaseCapacity(distArg, appArg) {
  const dist = resolve(distArg), app = resolve(appArg)
  const lockBytes = readFileSync(join(app, 'package-lock.json'))
  const lock = JSON.parse(lockBytes)
  const packageRoot = join(app, 'node_modules/pdfjs-dist')
  const runtime = Object.keys(lock.packages[''].dependencies).sort().map(name => {
    const dependency = lock.packages[`node_modules/${name}`]
    assert(dependency?.version && dependency?.license, `Missing locked dependency: ${name}`)
    return { name, version: dependency.version, license: dependency.license }
  })
  const pdfjs = runtime.find(dependency => dependency.name === 'pdfjs-dist')
  assert.equal(json(join(packageRoot, 'package.json')).version, pdfjs?.version, 'Installed PDF.js version differs from lock')
  const initial = initialManifestFiles(json(join(dist, '.vite/manifest.json')))
  // Evaluate SDK copies by exact membership and bytes, not just filenames or totals.
  const groups = {}
  for (const directory of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    const sourceFiles = filesBelow(join(packageRoot, directory))
    assert(sourceFiles.length > 0, `Empty PDF.js support directory: ${directory}`)
    const targetFiles = filesBelow(join(dist, 'assets', directory))
    assert.deepEqual(targetFiles, sourceFiles, `PDF.js support inventory differs: ${directory}`)
    groups[directory] = equalCopies(dist, packageRoot, sourceFiles.map(file => [
      `${directory}/${file}`, `assets/${directory}/${file}`,
    ]))
  }
  groups.legacyWorker = equalCopies(dist, packageRoot, [
    ['legacy/build/pdf.worker.min.mjs', 'assets/pdf.worker.min.mjs'],
  ])
  groups.workerLicense = equalCopies(dist, packageRoot, [['LICENSE', 'assets/LICENSE_PDFJS']])
  const publicFiles = filesBelow(dist)
  const noticeInventory = readFileSync(join(dist, 'THIRD_PARTY_LICENSE_INVENTORY.txt'), 'utf8')
  assert(noticeInventory.includes('assets/LICENSE_PDFJS'), 'Missing pointer to upstream worker license')
  const notices = publicFiles.filter(path => /licen[cs]e|notice|copyright/i.test(path))
    .map(file => ({ file, bytes: readFileSync(assetPath(dist, file)).length, sha256: sha(readFileSync(assetPath(dist, file))) }))
  return {
    lockSha256: sha(lockBytes), lockedPackages: Object.keys(lock.packages).length - 1, runtime,
    distribution: footprint(dist, publicFiles),
    initialJs: footprint(dist, initial.filter(file => file.endsWith('.js'))),
    initialCss: footprint(dist, initial.filter(file => file.endsWith('.css'))),
    pdfjs: { version: pdfjs.version, groups, exactCopiesVerified: true },
    notices,
    note: 'Static files and independent per-file gzip estimates, not measured network transfers or native memory. Includes .vite manifest; deployed receipt adds further metadata. Run supply-chain and browser/release gates separately.',
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [dist, output] = process.argv.slice(2)
  assert(dist && output, 'Usage: node scripts/report_release_capacity.mjs DIST OUTPUT_JSON')
  const app = resolve(dirname(fileURLToPath(import.meta.url)), '../app')
  const report = reportReleaseCapacity(dist, app)
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report, null, 2))
}
