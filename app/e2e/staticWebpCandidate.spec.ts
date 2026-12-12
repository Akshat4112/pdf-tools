import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import ts from 'typescript'

const root = process.env.PDF_TOOLS_WEBP_CANDIDATE_DIR
test.skip(!root || process.env.PDF_TOOLS_PRODUCTION_SMOKE === '1', 'Local WebP candidate only')
const input = async (name: string) => (await readFile(path.join(root!, name))).toString('base64')
const testEntry = '/pdf-tools/__test-static-webp-candidate.js'
const origin = 'http://127.0.0.1:4186'

async function localRoute(page: Page) {
  const unexpected: string[] = []
  const candidate = ts.transpileModule(
    await readFile(new URL('../src/engines/staticWebpCandidate.ts', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } },
  ).outputText
  // The actual built product never includes the candidate. Inject the exact
  // test-transpiled module at an explicitly local endpoint only.
  await page.context().route('**/*', route => {
    const req = route.request(), url = new URL(req.url())
    if (url.protocol === 'blob:' || url.protocol === 'data:') return route.continue()
    const privateText = /opaque|lossy|alpha|oriented|animated|generated-image/i.test(url.pathname)
    if (url.origin !== origin || !url.pathname.startsWith('/pdf-tools/') || url.search ||
        req.method() !== 'GET' || req.postData() || privateText) {
      unexpected.push(req.method() + ' ' + url.pathname)
      return route.abort()
    }
    if (url.pathname === testEntry) return route.fulfill({ contentType: 'text/javascript', body: candidate })
    return route.continue()
  })
  await page.goto('images-to-pdf/')
  return { unexpected }
}

test('normalizes four static profiles and downloads their actual PDF through the established PNG workflow', async ({ page }, testInfo) => {
  const { unexpected } = await localRoute(page)
  const names = ['opaque.webp', 'alpha.webp', 'lossy.webp', 'lossy-alpha.webp']
  const payloads = await Promise.all(names.map(input))
  const normalized = await page.evaluate(async ({ testEntry, payloads }) => {
    const { normalizeStaticWebpBatch } = await import(testEntry)
    const source = payloads.map(x => new Blob([Uint8Array.from(atob(x), c => c.charCodeAt(0))], { type:'image/webp' }))
    const files: Blob[] = await normalizeStaticWebpBatch(source)
    return Promise.all(files.map(async file => Array.from(new Uint8Array(await file.arrayBuffer()))))
  }, { testEntry, payloads })
  expect(normalized).toHaveLength(names.length)
  expect(normalized.every(file => file.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10')).toBe(true)
  await page.locator('input[type=file]').setInputFiles(normalized.map((bytes, index) => ({
    name: 'generated-image-' + index + '.png', mimeType:'image/png', buffer:Buffer.from(bytes),
  })))
  await page.getByRole('combobox', { name:'Page size', exact:true }).selectOption('original')
  await page.getByRole('combobox', { name:'Original size DPI', exact:true }).selectOption('96')
  await page.getByLabel('Margins (points)').fill('0')
  await page.getByRole('button', { name:'Create PDF', exact:true }).click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name:/^Download / }).click()
  await (await pending).saveAs(testInfo.outputPath('static-webp-candidate.pdf'))
  expect(unexpected).toEqual([])
})

test('refuses animation and EXIF before native decode and discards a late result on cancel', async ({ page }) => {
  const { unexpected } = await localRoute(page)
  const payloads = await Promise.all(['opaque.webp','animated.webp','oriented.webp'].map(input))
  const result = await page.evaluate(async ({ testEntry, payloads }) => {
    const { normalizeStaticWebpBatch } = await import(testEntry)
    const blobs = payloads.map(x => new Blob([Uint8Array.from(atob(x), c => c.charCodeAt(0))]))
    const original = window.createImageBitmap.bind(window)
    let decodes = 0, closed = 0
    const controller = new AbortController()
    let started: (() => void) | undefined, finish: (() => void) | undefined
    const inside = new Promise<void>(resolve => { started = resolve })
    const held = new Promise<void>(resolve => { finish = resolve })
    window.createImageBitmap = (async (input: Blob) => {
      decodes++
      started!()
      await held
      const bitmap = await original(input)
      const close = bitmap.close.bind(bitmap)
      bitmap.close = () => { closed++; close() }
      return bitmap
    }) as typeof createImageBitmap
    async function rejection(files: Blob[], signal?: AbortSignal) {
      try { await normalizeStaticWebpBatch(files, signal); return 'unexpected-result' }
      catch (error) { return (error as { reason: string }).reason }
    }
    const predecode = await Promise.all([rejection([blobs[0],blobs[1]]),rejection([blobs[0],blobs[2]])])
    const pending = rejection([blobs[0],blobs[0]], controller.signal)
    await inside
    controller.abort()
    finish!()
    return { predecode, cancelled: await pending, decodes, closed }
  }, { testEntry,payloads })
  expect(result).toEqual({predecode:['animation','profile'],cancelled:'cancelled',decodes:1,closed:1})
  await expect(page.getByRole('button', { name:/^Download / })).toHaveCount(0)
  expect(unexpected).toEqual([])
})
