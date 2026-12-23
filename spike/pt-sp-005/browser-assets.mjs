import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'

const appRequire = createRequire(new URL("../../app/package.json", import.meta.url))
const { chromium, devices, webkit } = appRequire('@playwright/test')
const browserName = process.env.PDF_TOOLS_OCR_BROWSER ?? 'chromium'
if (browserName !== 'chromium' && browserName !== 'webkit') {
  throw RangeError('PDF_TOOLS_OCR_BROWSER must be chromium or webkit')
}
const profiles = browserName === 'webkit'
  ? [['desktop-webkit', devices['Desktop Safari']], ['iphone-emulated', devices['iPhone 13']]]
  : [['desktop', devices['Desktop Chrome']], ['pixel-emulated', devices['Pixel 7']]]
const prefix = '/pdf-tools/ocr-proof/'
const models = ['eng', 'deu']
const assetSources = new Map([
  ['tesseract.js', 'node_modules/tesseract.js/dist/tesseract.min.js'],
  ['worker.js', 'node_modules/tesseract.js/dist/worker.min.js'],
  ...['', 'simd-', 'relaxedsimd-'].flatMap(flavor => ['wasm.js', 'wasm'].map(ext => {
    const name = `tesseract-core-${flavor}lstm.${ext}`
    return [`core/${name}`, `node_modules/tesseract.js-core/${name}`]
  })),
  ...models.map(lang => [`lang/${lang}.traineddata.gz`,
    `node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`]),
])
const bytes = new Map()
const requests = []
const faults = []
const server = createServer(async (req, res) => {
  const sub = req.url?.startsWith(prefix) ? req.url.slice(prefix.length) : null
  if (req.method !== 'GET' || req.headers['content-length'] || sub === null || (sub !== '' && !assetSources.has(sub))) {
    faults.push([req.method, req.url])
    res.writeHead(404).end()
    return
  }
  if (sub === '') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Synthetic OCR assets</title>')
    return
  }
  try {
    if (!bytes.has(sub)) bytes.set(sub, await readFile(new URL(assetSources.get(sub), import.meta.url)))
    const asset = bytes.get(sub)
    requests.push({ path: sub, bytes: asset.length })
    const type = sub.endsWith('.js') ? 'text/javascript' : sub.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(asset)
  } catch {
    faults.push(['asset unavailable', sub])
    res.writeHead(500).end()
  }
})
await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
let browser
try {
  const origin = 'http://127.0.0.1:' + server.address().port
  const root = origin + prefix
  browser = browserName === 'webkit'
    ? await webkit.launch()
    : await chromium.launch({ executablePath: process.env.PDF_TOOLS_CHROMIUM_PATH })
  const common = { serviceWorkers: 'block' }
  for (const [view, opts] of profiles) {
    for (const lang of models) {
      const session = await browser.newContext({ ...opts, ...common })
      try {
        const denied = []
        const start = requests.length
        await session.route('**/*', route => {
          const req = route.request()
          if (req.method() === 'GET' && req.url().startsWith(root) && req.postData() === null) return route.continue()
          denied.push(req.url())
          return route.abort()
        })
        const page = await session.newPage()
        await page.goto(root)
        assert.equal(requests.length, start, 'no pre-action engine or model downloads')
        await page.addScriptTag({ url: root + 'tesseract.js' })
        assert.deepEqual(requests.slice(start).map(x => x.path), ['tesseract.js'], 'a controller must not preload a model')
        const expected = lang === 'eng' ? 'Synthetic invoice total 123' : 'Grüße aus Köln und München'
        const result = await page.evaluate(async ({ root, lang, expected }) => {
          function makeCanvas(w, h) {
            if (![w, h].every(v => Number.isSafeInteger(v) && v > 0) || w > 1600 || h > 1600 || w * h > 1_250_000) {
              throw RangeError('synthetic page exceeds OCR pixel limit')
            }
            const c = document.createElement('canvas')
            c.width = w; c.height = h
            return c
          }
          let rejected = 0
          for (const [w, h] of [[1600, 900], [1601, 200], [0, 400]]) {
            try { makeCanvas(w, h) } catch (error) { if (error instanceof RangeError) rejected++ }
          }
          const side = makeCanvas(220, 1000)
          const art = side.getContext('2d')
          art.translate(220, 0)
          art.rotate(Math.PI / 2)
          art.fillStyle = '#ffffff'
          art.fillRect(0, 0, 1000, 220)
          art.fillStyle = '#194327'
          art.font = '44px sans-serif'
          art.fillText(expected, 48, 110)
          const corrected = makeCanvas(side.height, side.width)
          const cx = corrected.getContext('2d', { willReadFrequently: true })
          cx.translate(0, corrected.height)
          cx.rotate(-Math.PI / 2)
          cx.drawImage(side, 0, 0)
          side.width = side.height = 1
          const rgba = cx.getImageData(0, 0, corrected.width, corrected.height)
          for (let i = 0; i < rgba.data.length; i += 4) {
            const gray = Math.round(rgba.data[i] * 0.299 + rgba.data[i+1] * 0.587 + rgba.data[i+2] * 0.114)
            rgba.data[i] = rgba.data[i+1] = rgba.data[i+2] = gray
          }
          cx.putImageData(rgba, 0, 0)
          const pixels = corrected.width * corrected.height
          const worker = await window.Tesseract.createWorker(lang, 1, {
            workerPath: root + 'worker.js', corePath: root + 'core/', langPath: root + 'lang/',
            workerBlobURL: false, cacheMethod: 'none',
          })
          try {
            await worker.setParameters({ tessedit_pageseg_mode: window.Tesseract.PSM.SINGLE_LINE })
            const { data } = await worker.recognize(corrected)
            return { text: data.text.normalize('NFC').trim(), rejected, pixels }
          } finally {
            await worker.terminate()
            corrected.width = corrected.height = 1
          }
        }, { root, lang, expected })
        assert.deepEqual(result, { text: expected, rejected: 3, pixels: 220_000 })
        const assets = requests.slice(start)
        assert.deepEqual(assets.filter(s => s.path.startsWith('lang/')).map(s => s.path), [`lang/${lang}.traineddata.gz`])
        assert.equal(assets.filter(s => s.path === 'worker.js').length, 1)
        assert.ok(assets.some(s => s.path.startsWith('core/')))
        assert.deepEqual(denied, [])
        assert.deepEqual(faults, [])
        assert.deepEqual(await page.evaluate(async () => ({
          models: await indexedDB.databases(), caches: await caches.keys(),
        })), { models: [], caches: [] })
        console.log(JSON.stringify({ view, browser: browser.version(), lang, ...result, assets }))
      } finally { await session.close() }
    }
  }
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
}
