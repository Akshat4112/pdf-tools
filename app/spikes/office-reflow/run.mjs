import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium, firefox, webkit } from '@playwright/test'
import { createServer } from 'vite'

const exec = promisify(execFile)
const app = fileURLToPath(new URL('../..', import.meta.url))
const fixtures = fileURLToPath(new URL('../../../fixtures/office/', import.meta.url))
const geometryCheck = fileURLToPath(new URL('reflow_fixture.py', import.meta.url))
const names = ['O-01-basic.docx', 'O-02-table-columns.docx', 'O-03-wrapped-paragraphs.docx']
const inputs = await Promise.all(names.map(name => readFile(path.join(fixtures, name))))
const hashes = inputs.map(bytes => createHash('sha256').update(bytes).digest('hex'))
const engines = { chromium, firefox, webkit }
const requested = process.argv[2]
assert.ok(process.argv.length <= 3 && (!requested || Object.hasOwn(engines, requested)),
  'Usage: node run.mjs [chromium|firefox|webkit]')
const output = await mkdtemp(path.join(os.tmpdir(), 'office-probe-'))
const server = await createServer({ root: app, configFile: false,
  server: { host: '127.0.0.1', port: 0, hmr: false } })
try {
  await server.listen()
  const addr = server.httpServer.address()
  const origin = 'http://127.0.0.1:' + addr.port
  for (const [name, engine] of Object.entries(engines)) {
    if (requested && requested !== name) continue
    const executablePath = name === 'chromium' ? process.env.PDF_TOOLS_CHROMIUM_PATH : undefined
    const browser = await engine.launch({ executablePath })
    try {
      const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' })
      const page = await context.newPage()
      const denied = []
      const duringConversion = []
      let converting = false
      await page.route('**/*', route => {
        const { origin: requestedOrigin } = new URL(route.request().url())
        if (requestedOrigin === origin && route.request().method() === 'GET' && !converting) return route.continue()
        denied.push(route.request().method() + ' ' + requestedOrigin)
        return route.abort()
      })
      page.on('request', request => { if (converting) duringConversion.push(request.method()) })
      await page.goto(origin + '/spikes/office-reflow/probe.html')
      await page.evaluate(async () => { window.fixtureProbe = (await import('/spikes/office-reflow/reflow.mjs')).makeFixturePdf })
      converting = true
      const result = await page.evaluate(async ({ second, third }) => {
        const failure = async candidate => {
          try { await window.fixtureProbe(new Uint8Array(candidate)); return null }
          catch (error) { return error.message }
        }
        const changed = third.slice()
        changed[changed.length - 1] ^= 1
        return [await failure(second), await failure(changed), await failure(new Array(4097).fill(0))]
      }, { second: [...inputs[1]], third: [...inputs[2]] })
      assert.deepEqual(result, ['unsupported layout', 'fixture refused', 'fixture refused'])
      const runs = []
      for (const [fixture, index] of [['basic', 0], ['wrapped', 2]]) {
        await page.evaluate(async input => {
          const pdf = await window.fixtureProbe(new Uint8Array(input))
          const link = document.querySelector('#result')
          link.href = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }))
          link.download = 'synthetic-reflow.pdf'
          link.hidden = false
        }, [...inputs[index]])
        const downloaded = page.waitForEvent('download')
        await page.getByRole('link', { name: 'Download synthetic result' }).click()
        const file = path.join(output, name + '-' + fixture + '.pdf')
        await (await downloaded).saveAs(file)
        await page.evaluate(() => {
          const link = document.querySelector('#result')
          URL.revokeObjectURL(link.href)
          link.removeAttribute('href')
          link.hidden = true
        })
        await exec('qpdf', ['--check', file], { timeout: 15_000 })
        assert.equal((await exec('qpdf', ['--show-npages', file], { timeout: 15_000 })).stdout.trim(), '1')
        if (fixture === 'basic') {
          const { stdout } = await exec('pdftotext', ['-enc', 'UTF-8', file, '-'], { timeout: 15_000 })
          assert.equal(stdout.trim(), 'Synthetic Grüße 2026 — office probe')
          runs.push({ fixture, pages: 1 })
        } else {
          const { stdout } = await exec('python3', [geometryCheck, '--verify', file], { timeout: 20_000 })
          runs.push({ fixture, pages: 1, ...JSON.parse(stdout) })
        }
      }
      assert.deepEqual(denied, [])
      assert.deepEqual(duringConversion, [])
      console.log(JSON.stringify({ engine: name, browser: browser.version(), runs, refusals: result.length, observedRequestsDuringConversion: 0,
        fixtures: Object.fromEntries(names.map((name, i) => [name, hashes[i]])) }))
    } finally { await browser.close() }
  }
  console.log('Synthetic PDFs passed qpdf and Poppler:', output)
} finally { await server.close() }
