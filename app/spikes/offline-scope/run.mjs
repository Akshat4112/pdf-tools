import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { chromium } from '@playwright/test'

// The worker and every file below exist only on this disposable loopback origin.
const scope = '/pdf-tools/'
const script = scope + 'test-worker.js'
const shell = scope + 'assets/probe-shell.js'
const wasm = scope + 'assets/probe-engine.wasm'
const example = scope + 'examples/synthetic.pdf'
const sibling = '/portfolio/'
const cacheName = 'pdf-tools:scope-probe:v1'
const siblingCache = 'portfolio:control'
const shellText = '/* public shell fixture */'
const bytes = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])
const requested = []
const html = '<!doctype html><meta charset="utf-8"><title>Scope probe</title>'
const worker = `
const NAME = ${JSON.stringify(cacheName)};
const ALLOWED = new Set(${JSON.stringify([shell, wasm])}.map(path => new URL(path, self.location.origin).href));
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(NAME);
    for (const url of ALLOWED) {
      const request = new Request(url, {redirect:'error', credentials:'omit', cache:'reload'});
      const response = await fetch(request);
      if (!response.ok || response.url !== url) throw new Error('fixture not available');
      await cache.put(request, response);
    }
  })());
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !ALLOWED.has(event.request.url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(NAME);
    return (await cache.match(event.request)) || fetch(event.request);
  })());
});
`
const server = createServer((req, res) => {
  requested.push([req.method, req.url])
  res.setHeader('Cache-Control', 'no-store')
  switch (req.url) {
    case scope:
    case sibling: return res.writeHead(200, { 'Content-Type': 'text/html' }).end(html)
    case script: return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(worker)
    case shell: return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(shellText)
    case wasm: return res.writeHead(200, { 'Content-Type': 'application/wasm' }).end(bytes)
    case example: return res.writeHead(200, { 'Content-Type': 'application/pdf' }).end('%PDF-synthetic')
    default: return res.writeHead(404).end('not found')
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const origin = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.PDF_TOOLS_CHROMIUM_PATH })
  try {
    const context = await browser.newContext()
    const portfolio = await context.newPage()
    await portfolio.goto(origin + sibling)
    await portfolio.evaluate(async name => {
      const cache = await caches.open(name)
      await cache.put(location.href, new Response('portfolio cache sentinel'))
    }, siblingCache)
    const app = await context.newPage()
    await app.goto(origin + scope)
    const registration = await app.evaluate(async ({ script, scope }) => {
      await navigator.serviceWorker.register(script, { scope })
      return (await navigator.serviceWorker.ready).scope
    }, { script, scope })
    assert.equal(registration, origin + scope)
    await app.reload()
    assert.equal(await app.evaluate(() => navigator.serviceWorker.controller?.scriptURL), origin + script)
    await portfolio.reload()
    assert.equal(await portfolio.evaluate(() => navigator.serviceWorker.controller), null)
    const online = await app.evaluate(async ({ example, sibling, shell }) =>
      Promise.all([fetch(example), fetch(sibling), fetch(shell + '?uncached=1'),
        fetch(shell, { method: 'POST' })].map(async task => (await task).status)), { example, sibling, shell })
    assert.deepEqual(online, [200, 200, 404, 200])
    assert.ok(requested.some(([method, url]) => method === 'POST' && url === shell))
    await context.setOffline(true)
    const offline = await app.evaluate(async ({ shell, wasm, example, sibling, cacheName, siblingCache }) => {
      const own = await caches.open(cacheName)
      const other = await caches.open(siblingCache)
      const items = (await own.keys()).map(item => item.url).sort()
      const unavailable = async (url, init) => {
        try { await fetch(url, init); return false } catch { return true }
      }
      return {
        shellText: await (await fetch(shell)).text(),
        wasmBytes: Array.from(new Uint8Array(await (await fetch(wasm)).arrayBuffer())),
        refused: await Promise.all([unavailable(example), unavailable(sibling),
          unavailable(shell + '?uncached=1'), unavailable(shell, { method: 'POST' })]),
        keys: items,
        siblingSentinel: await (await other.match(sibling)).text(),
      }
    }, { shell, wasm, example, sibling, cacheName, siblingCache })
    assert.equal(offline.shellText, shellText)
    assert.deepEqual(offline.wasmBytes, Array.from(bytes))
    assert.deepEqual(offline.refused, [true, true, true, true])
    assert.deepEqual(offline.keys, [origin + wasm, origin + shell].sort())
    assert.equal(offline.siblingSentinel, 'portfolio cache sentinel')
    console.log(JSON.stringify({ browser: browser.version(), scope, cachedAssets: 2,
      excludedRequestVariants: 4, siblingUncontrolled: true, siblingCacheUnchanged: true }))
    await context.close()
  } finally { await browser.close() }
} finally { await new Promise(resolve => server.close(resolve)) }
