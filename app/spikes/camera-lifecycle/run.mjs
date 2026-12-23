import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const app = fileURLToPath(new URL('../..', import.meta.url))
const server = await createServer({ root: app, configFile: false,
  server: { host: '127.0.0.1', port: 0, hmr: false } })
try {
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const browser = await chromium.launch({ executablePath: process.env.PDF_TOOLS_CHROMIUM_PATH,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const page = await context.newPage()
    let testing = false
    const attempted = []
    await page.route('**/*', route => {
      const req = route.request()
      if (!testing && new URL(req.url()).origin === origin && req.method() === 'GET') return route.continue()
      attempted.push(req.method())
      return route.abort()
    })
    await page.addInitScript(() => {
      const log = { mode: 'direct', calls: [], streams: [], releases: [] }
      window.mediaLog = log
      window.openTestCamera = async constraints => {
        log.calls.push({ audio: constraints.audio, video: Boolean(constraints.video),
          activeGesture: navigator.userActivation.isActive })
        if (log.mode === 'deny') throw new DOMException('Synthetic denial', 'NotAllowedError')
        const mode = log.mode
        const stream = await navigator.mediaDevices.getUserMedia(constraints)
        log.streams.push(stream)
        if (mode === 'defer') await new Promise(resolve => log.releases.push(resolve))
        return stream
      }
    })
    await page.goto(origin + '/spikes/camera-lifecycle/probe.html')
    await page.waitForFunction(() => window.probeReady)
    testing = true
    const start = () => page.getByRole('button', { name: 'Start camera' }).click()
    const stop = () => page.getByRole('button', { name: 'Exit camera' }).click()
    const state = expected => page.waitForFunction(expected => document.querySelector('#state').textContent === expected, expected)
    const snapshot = () => page.evaluate(() => ({
      calls: window.mediaLog.calls,
      tracks: window.mediaLog.streams.map(s => s.getTracks().map(t => [t.kind, t.readyState])),
      connected: Boolean(document.querySelector('video').srcObject),
    }))
    assert.deepEqual(await snapshot(), { calls: [], tracks: [], connected: false })

    await start()
    await state('preview')
    await page.waitForFunction(() => document.querySelector('video').videoWidth > 0)
    const frame = await page.evaluate(() => {
      const video = document.querySelector('video')
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      canvas.getContext('2d').drawImage(video, 0, 0)
      return { w: canvas.width, h: canvas.height, png: canvas.toDataURL('image/png').startsWith('data:image/png;base64,') }
    })
    assert.ok(frame.w > 0 && frame.h > 0 && frame.png)
    await start() // ignored while already active
    assert.deepEqual((await snapshot()).calls, [{ audio: false, video: true, activeGesture: true }])
    assert.deepEqual((await snapshot()).tracks, [[['video', 'live']]])
    await stop()
    assert.deepEqual((await snapshot()).tracks, [[['video', 'ended']]])
    assert.equal((await snapshot()).connected, false)

    await page.evaluate(() => { window.mediaLog.mode = 'defer' })
    await start()
    await state('requesting')
    await page.waitForFunction(() => window.mediaLog.releases.length === 1)
    await stop()
    await state('idle')
    await page.evaluate(() => { window.mediaLog.mode = 'direct' })
    await start()
    await state('preview')
    await page.evaluate(() => window.mediaLog.releases.shift()())
    await page.waitForFunction(() => window.mediaLog.streams[1].getTracks()[0].readyState === 'ended')
    await state('preview')
    assert.deepEqual((await snapshot()).tracks.slice(1), [[['video', 'ended']], [['video', 'live']]])
    assert.ok(await page.evaluate(() => document.querySelector('video').srcObject === window.mediaLog.streams[2]))
    await stop()
    await state('idle')

    await page.evaluate(() => { window.mediaLog.mode = 'deny' })
    await start()
    await state('unavailable')
    assert.equal((await snapshot()).connected, false)

    await page.evaluate(() => { window.mediaLog.mode = 'direct' })
    await start()
    await state('preview')
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide')))
    await state('idle')
    const last = await snapshot()
    assert.equal(last.connected, false)
    assert.deepEqual(last.tracks, Array.from({ length: 4 }, () => [['video', 'ended']]))
    assert.deepEqual(last.calls, Array.from({ length: 5 }, () => ({ audio: false, video: true, activeGesture: true })))
    assert.deepEqual(attempted, [])
    console.log(JSON.stringify({ browser: browser.version(), frame, requests: last.calls.length,
      endedStreams: last.tracks.length, physicalCamera: false, observedNetworkRequests: attempted.length }))
    await context.close()
  } finally { await browser.close() }
} finally { await server.close() }
