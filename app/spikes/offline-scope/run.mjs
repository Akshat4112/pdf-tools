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
const newCacheName = 'pdf-tools:scope-probe:v2'
const siblingCache = 'portfolio:control'
const shellText = '/* public shell fixture v1 */'
const updatedShellText = '/* public shell fixture v2 */'
let revision = 'v1'
let breakWasm = false
const bytes = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])
const requested = []
const html = '<!doctype html><meta charset="utf-8"><title>Scope probe</title>'
const worker = revision => `
const NAME = ${JSON.stringify(revision === 'v1' ? cacheName : newCacheName)};
const OWNED = ${JSON.stringify([cacheName, newCacheName])};
const ALLOWED = new Set(${JSON.stringify([shell, wasm])}.map(path => new URL(path, self.location.origin).href));
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(NAME);
    try {
      for (const url of ALLOWED) {
        const request = new Request(url, {redirect:'error', credentials:'omit', cache:'reload'});
        const response = await fetch(request);
        if (!response.ok || response.url !== url) throw new Error('fixture not available');
        await cache.put(request, response);
      }
    } catch (error) {
      await caches.delete(NAME);
      throw error;
    }
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil(Promise.all(OWNED.filter(name => name !== NAME).map(name => caches.delete(name))));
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
    case script: return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(worker(revision))
    case shell: return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(revision === 'v1' ? shellText : updatedShellText)
    case wasm:
      if (breakWasm) return res.writeHead(503).end('fixture unavailable')
      return res.writeHead(200, { 'Content-Type': 'application/wasm' }).end(bytes)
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
      await navigator.serviceWorker.register(script, { scope, updateViaCache: 'none' })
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
    // A bad new revision must leave the active tab and the old cache alone.
    await context.setOffline(false)
    revision = 'v2'
    breakWasm = true
    const update = () => app.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready
      const changed = new Promise(resolve => registration.addEventListener('updatefound', () => {
        const candidate = registration.installing
        const seen = () => {
          if (candidate.state === 'installed' || candidate.state === 'redundant') resolve(candidate.state)
        }
        candidate.addEventListener('statechange', seen)
        seen()
      }, { once: true }))
      // A missed lifecycle event is a test failure, not an unbounded Node hang.
      let timeout
      try {
        return await Promise.race([
          registration.update().then(() => changed),
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error('worker update state did not settle')), 10_000)
          }),
        ])
      } finally { clearTimeout(timeout) }
    })
    const beforeUpdate = requested.length
    assert.equal(await update(), 'redundant')
    assert.deepEqual(requested.slice(beforeUpdate).filter(([, path]) => [shell, wasm].includes(path)),
      [['GET', shell], ['GET', wasm]])
    const keys = () => portfolio.evaluate(async () => (await caches.keys()).sort())
    assert.deepEqual(await keys(), [cacheName, siblingCache].sort())
    const readShell = page => page.evaluate(async path => (await fetch(path)).text(), shell)
    assert.equal(await readShell(app), shellText)

    // Same update can succeed after recovery but must wait for the old tab.
    breakWasm = false
    assert.equal(await update(), 'installed')
    assert.equal(await app.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting), true)
    assert.equal(await readShell(app), shellText)
    assert.deepEqual(await keys(), [cacheName, newCacheName, siblingCache].sort())
    await app.close()
    await portfolio.waitForFunction(async ({ scope, cacheName, newCacheName }) => {
      const reg = await navigator.serviceWorker.getRegistration(scope)
      const names = await caches.keys()
      return reg?.active?.state === 'activated' && names.includes(newCacheName) && !names.includes(cacheName)
    }, { scope, cacheName, newCacheName }, { timeout: 10_000 })

    const updated = await context.newPage()
    await updated.goto(origin + scope)
    assert.equal(await updated.evaluate(() => navigator.serviceWorker.controller?.scriptURL), origin + script)
    await context.setOffline(true)
    assert.equal(await readShell(updated), updatedShellText)
    const postUpdate = await updated.evaluate(async ({ wasm, example, newCacheName }) => {
      const cache = await caches.open(newCacheName)
      const items = (await cache.keys()).map(item => item.url).sort()
      const wasmBytes = Array.from(new Uint8Array(await (await fetch(wasm)).arrayBuffer()))
      try { await fetch(example); return { items, wasmBytes, documentRefused: false } }
      catch { return { items, wasmBytes, documentRefused: true } }
    }, { wasm, example, newCacheName })
    assert.deepEqual(postUpdate.items, [origin + wasm, origin + shell].sort())
    assert.deepEqual(postUpdate.wasmBytes, Array.from(bytes))
    assert.equal(postUpdate.documentRefused, true)
    assert.deepEqual(await keys(), [newCacheName, siblingCache].sort())
    assert.equal(await portfolio.evaluate(() => navigator.serviceWorker.controller), null)
    assert.equal(await portfolio.evaluate(async name =>
      (await (await caches.open(name)).match(location.href)).text(), siblingCache), 'portfolio cache sentinel')
    console.log(JSON.stringify({ browser: browser.version(), scope, cachedAssets: 2,
      excludedRequestVariants: 4, siblingUncontrolled: true, siblingCacheUnchanged: true,
      failedUpdateDiscarded: true, oldTabStayedOnV1: true, recoveredRevisionServedOffline: true }))
    await context.close()
  } finally { await browser.close() }
} finally { await new Promise(resolve => server.close(resolve)) }
