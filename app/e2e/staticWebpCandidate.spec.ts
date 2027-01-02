import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { SITE_BASE, siteHref } from '../src/lib/siteConfig'

const root = process.env.PDF_TOOLS_WEBP_CANDIDATE_DIR
test.skip(!root || process.env.PDF_TOOLS_PRODUCTION_SMOKE === '1', 'Local WebP candidate only')
const input = async (name: string) => (await readFile(path.join(root!, name))).toString('base64')
const testEntry = siteHref('__test-static-webp-candidate.js')
const origin = 'http://127.0.0.1:4186'

async function localRoute(page: Page) {
  const unexpected: string[] = []
  function staticAssets(directory: URL, prefix: string): string[] {
    return readdirSync(directory,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()
      ? staticAssets(new URL(entry.name+'/',directory),prefix+entry.name+'/') : [prefix+entry.name])
  }
  const allowed=new Set([testEntry,SITE_BASE,siteHref('images-to-pdf/'),siteHref('favicon.svg'),
    ...staticAssets(new URL('../dist/assets/',import.meta.url),siteHref('assets/')),
    ...staticAssets(new URL('../dist/brand/',import.meta.url),siteHref('brand/'))])
  const candidate = ts.transpileModule(
    await readFile(new URL('../src/engines/staticWebpCandidate.ts', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } },
  ).outputText
  // Historical isolated candidate probe. Inject the exact test-transpiled
  // module only at a local endpoint; the ordinary picker remains JPG/PNG.
  await page.context().route('**/*', route => {
    const req = route.request(), url = new URL(req.url())
    if (url.protocol === 'blob:' || url.protocol === 'data:') return route.continue()
    const privateText = /opaque|lossy|alpha|oriented|animated|generated-image/i.test(url.pathname)
    if (url.origin !== origin || !allowed.has(url.pathname) || url.search ||
        req.method() !== 'GET' || req.postData() || privateText) {
      unexpected.push(req.method() + ' ' + url.pathname)
      return route.abort()
    }
    if (url.pathname === testEntry) return route.fulfill({ contentType: 'text/javascript', body: candidate })
    return route.continue()
  })
  await page.goto('images-to-pdf/')
  const snapshot = () => page.evaluate(() => ({local:{...localStorage},session:{...sessionStorage}}))
  const baseline=await snapshot(), cookies=await page.context().cookies()
  const assertPrivate=async()=>{expect(await snapshot()).toEqual(baseline);expect(await page.context().cookies()).toEqual(cookies);expect(unexpected).toEqual([])}
  return { unexpected, assertPrivate }
}

test('normalizes four static profiles and downloads their actual PDF through the established PNG workflow', async ({ page }, testInfo) => {
  const { assertPrivate } = await localRoute(page)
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
  await assertPrivate()
})

test('refuses animation and EXIF before native decode and discards a late result on cancel', async ({ page }) => {
  const { assertPrivate } = await localRoute(page)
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
  await assertPrivate()
})

test('mixed JPG, PNG and static WebP preserve input order after refusing an animated batch', async ({ page }, testInfo) => {
  const { assertPrivate } = await localRoute(page)
  const payloads = await Promise.all(['control.jpg', 'alpha.webp', 'control.png', 'animated.webp'].map(input))
  const result = await page.evaluate(async ({ testEntry, payloads }) => {
    const { normalizeStaticWebpBatch } = await import(testEntry)
    const inputs = payloads.map((data, i) => new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))],
      { type: ['image/jpeg', 'image/webp', 'image/png', 'image/webp'][i] }))
    // Test-only handoff. The ordinary picker still accepts exactly JPEG/PNG. Keep
    // original inputs in place and pass nothing to the picker if WebP fails.
    async function prepare(selection: Blob[]) {
      const converted: Blob[] = await normalizeStaticWebpBatch(selection.filter(file => file.type === 'image/webp'))
      let index = 0
      return Promise.all(selection.map(async file => {
        const ready = file.type === 'image/webp' ? converted[index++] : file
        return { type: ready.type, bytes: Array.from(new Uint8Array(await ready.arrayBuffer())) }
      }))
    }
    const original = window.createImageBitmap
    let decoded = 0
    window.createImageBitmap = (async (input: Blob) => {
      decoded++
      return Reflect.apply(original, window, [input]) as Promise<ImageBitmap>
    }) as typeof createImageBitmap
    try {
      // The earlier static item must not be decoded if a later one is animated.
      let refused: { reason?: string; message?: string } = {}
      try { await prepare(inputs) } catch (error) {
        const { reason, message } = error as { reason?: string; message?: string }
        refused = { reason, message }
      }
      const badBatchDecodes = decoded
      const assets = await prepare(inputs.slice(0, 3))
      return { refused, badBatchDecodes, assets, totalDecodes: decoded }
    } finally { window.createImageBitmap = original }
  }, { testEntry, payloads })

  expect(result.refused).toEqual({ reason: 'animation', message: 'Animated WebP is not supported. Export a still frame to PNG first.' })
  expect(result.badBatchDecodes).toBe(0)
  expect(result.totalDecodes).toBe(1)
  expect(result.assets.map(file => file.type)).toEqual(['image/jpeg', 'image/png', 'image/png'])
  expect(Buffer.from(result.assets[0].bytes)).toEqual(Buffer.from(payloads[0], 'base64'))
  expect(Buffer.from(result.assets[2].bytes)).toEqual(Buffer.from(payloads[2], 'base64'))

  const create = page.getByRole('button', { name: 'Create PDF', exact: true })
  const download = page.getByRole('button', { name: /^Download / })
  await expect(create).toBeDisabled()
  await expect(download).toHaveCount(0)
  await page.locator('input[type=file]').setInputFiles(result.assets.map((file, i) => ({
    name: ['first.jpg', 'second.png', 'third.png'][i], mimeType: file.type, buffer: Buffer.from(file.bytes),
  })))
  await page.getByRole('combobox', { name: 'Page size', exact: true }).selectOption('original')
  await page.getByRole('combobox', { name: 'Original size DPI', exact: true }).selectOption('96')
  await page.getByLabel('Margins (points)').fill('0')
  await create.click()
  const pending = page.waitForEvent('download')
  await download.click()
  await (await pending).saveAs(testInfo.outputPath('mixed-webp-candidate.pdf'))
  await assertPrivate()
})

test('malformed RIFF lengths and truncated frames are refused before native decode; direct WebP picker remains gated',async({page})=>{
  const {assertPrivate}=await localRoute(page)
  const payload=await input('opaque.webp')
  const result=await page.evaluate(async({testEntry,payload})=>{
    const {normalizeStaticWebpBatch}=await import(testEntry)
    const good=Uint8Array.from(atob(payload),c=>c.charCodeAt(0))
    const forged=good.slice();new DataView(forged.buffer).setUint32(16,0xffff_ffff,true)
    const badRiff=good.slice();new DataView(badRiff.buffer).setUint32(4,badRiff.length-7,true)
    const truncated=good.subarray(0,good.length-1)
    const original=window.createImageBitmap
    let decodes=0
    window.createImageBitmap=(async(...args:Parameters<typeof createImageBitmap>)=>{
      decodes++;return Reflect.apply(original,window,args)
    }) as typeof createImageBitmap
    try{
      const reasons=[]
      for(const bad of [forged,badRiff,truncated]){
        try{await normalizeStaticWebpBatch([new Blob([good]),new Blob([bad])]);reasons.push('unexpected-success')}
        catch(error){reasons.push((error as {reason:string}).reason)}
      }
      return {reasons,decodes}
    }finally{window.createImageBitmap=original}
  },{testEntry,payload})
  expect(result).toEqual({reasons:['container','container','container'],decodes:0})
  await page.locator('input[type=file]').setInputFiles({name:'static-image.webp',mimeType:'image/webp',buffer:Buffer.from(payload,'base64')})
  await expect(page.getByRole('button',{name:'Create PDF',exact:true})).toBeDisabled()
  await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
  await assertPrivate()
})
