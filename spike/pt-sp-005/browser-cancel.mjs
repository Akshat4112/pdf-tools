// Opt-in real-engine OCR lifecycle regression. Serves only loopback fixtures.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'

const appRequire = createRequire(new URL('../../app/package.json', import.meta.url))
const { chromium, devices, webkit } = appRequire('@playwright/test')
const browserName = process.env.PDF_TOOLS_OCR_BROWSER ?? 'chromium'
assert.ok(['chromium', 'webkit'].includes(browserName), 'choose chromium or webkit')
const isWebKit = browserName === 'webkit'
const profiles = isWebKit
  ? [['desktop WebKit', devices['Desktop Safari']], ['iPhone emulated', devices['iPhone 13']]]
  : [['desktop Chromium', devices['Desktop Chrome']], ['Pixel emulated', devices['Pixel 7']]]
const samples = { eng: 'Synthetic invoice total 123', deu: 'Grüße aus Köln und München' }
const prefix = '/pdf-tools/ocr-proof/'
const sources = new Map([
  ['tesseract.js', 'node_modules/tesseract.js/dist/tesseract.min.js'],
  ['worker.js', 'node_modules/tesseract.js/dist/worker.min.js'],
  ['browser-cancel-worker.js', 'browser-cancel-worker.js'],
  ['worker-job.mjs', 'worker-job.mjs'],
  ...['', 'simd-', 'relaxedsimd-'].flatMap(flavor => ['wasm.js', 'wasm'].map(ext => {
    const name = `tesseract-core-${flavor}lstm.${ext}`
    return [`core/${name}`, `node_modules/tesseract.js-core/${name}`]
  })),
  ...Object.keys(samples).map(lang => [`lang/${lang}.traineddata.gz`,
    `node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`]),
])
const assets = new Map(await Promise.all([...sources].map(async ([name, path]) =>
  [name, await readFile(new URL(path, import.meta.url))])))
function within(promise, ms, label) {
  let timer
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label)), ms)
  })]).finally(() => clearTimeout(timer))
}

const browser = await (isWebKit ? webkit.launch() :
  chromium.launch({ executablePath: process.env.PDF_TOOLS_CHROMIUM_PATH }))
try {
  for (const [profile, options] of profiles) for (const [lang, expected] of Object.entries(samples)) {
    for (const deadline of [false, true]) {
      const languageAsset = `lang/${lang}.traineddata.gz`
      const requests = [], rejected = [], offOrigin = []
      let arrive, close, held = false
      const arrived = new Promise(resolve => { arrive = resolve })
      const closed = new Promise(resolve => { close = resolve })
      const server = createServer((req, res) => {
        const name = req.url?.startsWith(prefix) ? req.url.slice(prefix.length) : null
        if (req.method !== 'GET' || req.headers['content-length'] || (name !== '' && !assets.has(name))) {
          rejected.push([req.method, req.url])
          return res.writeHead(404).end()
        }
        if (name === '') return res.writeHead(200, { 'Content-Type': 'text/html' })
          .end('<!doctype html><title>Synthetic OCR cancel regression</title>')
        requests.push(name)
        if (!held && name === languageAsset) {
          held = true
          res.once('close', close)
          arrive()
          return
        }
        const type = /\.m?js$/.test(name) ? 'text/javascript'
          : name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(assets.get(name))
      })
      let context
      try {
        server.listen(0, '127.0.0.1')
        await once(server, 'listening')
        const root = `http://127.0.0.1:${server.address().port}${prefix}`
        context = await browser.newContext({ ...options, serviceWorkers: 'block' })
        await context.route('**/*', route => {
          const req = route.request()
          if (req.method() === 'GET' && req.url().startsWith(root) && req.postData() === null) return route.continue()
          offOrigin.push(req.url())
          return route.abort()
        })
        const page = await context.newPage()
        await page.goto(root)
        assert.deepEqual(requests, [], 'no engine or model downloads before starting OCR')
        await page.evaluate(async ({ lang, expected, deadline }) => {
          const { createWorkerJobOwner } = await import('./worker-job.mjs')
          const owner = createWorkerJobOwner(deadline ? 4500 : 20_000)
          const canvas = document.createElement('canvas')
          canvas.width = 1000
          canvas.height = 220
          const ctx = canvas.getContext('2d')
          ctx.fillStyle = 'white'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          ctx.fillStyle = 'black'
          ctx.font = '44px sans-serif'
          ctx.fillText(expected, 48, 110)
          const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
          if (!png) throw new Error('Could not generate fixture')
          const fixture = await png.arrayBuffer()
          let disposed = 0
          const published = []
          function allocate() {
            const worker = new Worker('./browser-cancel-worker.js')
            const ready = new Promise((resolve, reject) => {
              worker.onmessage = ({ data }) => 'error' in data ? reject(new Error(data.error)) : resolve({ text: data.text, confidence: data.confidence })
              worker.onerror = event => reject(new Error(event.message))
            })
            try {
              const image = fixture.slice(0)
              worker.postMessage({ lang, image }, [image])
            } catch (error) {
              worker.terminate()
              throw error
            }
            return { ready, terminate() { disposed++; worker.terminate() } }
          }
          const run = () => owner.run(allocate, result => result, result => published.push(result))
          const first = run().then(() => 'unexpected success', error => error.name)
          window.finishRegression = async () => {
            if (!deadline) owner.cancel()
            const outcome = await first
            const recognized = await run()
            return { outcome, recognized, disposed, published, models: await indexedDB.databases(), caches: await caches.keys() }
          }
        }, { lang, expected, deadline })
        await within(arrived, 10_000, 'First language model request did not reach loopback')
        const [result] = await Promise.all([
          page.evaluate(() => window.finishRegression()),
          within(closed, deadline ? 6500 : 1500, 'Held model connection did not close'),
        ])
        const confidence = result.recognized.confidence
        assert.ok(Number.isFinite(confidence) && confidence >= 0 && confidence <= 100)
        const recognized = { text: expected, confidence }
        assert.deepEqual(result, {
          outcome: deadline ? 'TimeoutError' : 'AbortError',
          recognized, disposed: 2, published: [recognized], models: [], caches: [],
        })
        assert.deepEqual(requests.filter(path => path.startsWith('lang/')), [languageAsset, languageAsset])
        assert.deepEqual(rejected, [])
        assert.deepEqual(offOrigin, [])
        console.log(JSON.stringify({ profile, browser: browser.version(), lang, outcome: result.outcome, confidence, retry: 'exact' }))
      } finally {
        await context?.close()
        server.closeAllConnections()
        await new Promise(resolve => server.close(resolve))
      }
    }
  }
} finally {
  await browser.close()
}
