/**
 * PT-QA-002: synthetic-only browser compatibility smoke.
 * Five Playwright projects cover Chromium, Firefox, Linux WebKit, and
 * Android/iPhone viewport emulation. They do NOT stand in for physical devices.
 * No screenshots, traces, downloads or uploaded files are retained by CI.
 */
import { test, expect, type Page } from '@playwright/test'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, StandardFonts } from 'pdf-lib'
import { makeLayerFixture } from './helpers/layerFixtures'
import { unzipSync } from 'fflate'
import { readImageMetadata } from '../src/engines/imageMetadata'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

async function fixture() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  doc.addPage([288, 432]).drawText('PT-QA-002 synthetic only', { x: 20, y: 380, size: 12, font })
  return Buffer.from(await doc.save())
}

async function pick(page: Page, files: Array<{ name: string; mimeType: string; buffer: Buffer }>) {
  await page.locator('input[type=file]').setInputFiles(files)
  await expect(page.locator('.file-row')).toHaveCount(files.length)
}

test('PT-QA-002: keyboard search, locale switch, zoom and responsive controls', async ({ page }) => {
  await page.goto('./')
  await expect(page.getByRole('heading', { level: 1, name: 'PDF tools that work in your browser.' })).toBeVisible()
  const search = page.getByRole('searchbox', { name: 'Search tools' })
  await page.keyboard.press('/')
  await expect(search).toBeFocused()
  await search.fill('merge')
  await expect(page.getByRole('link', { name: 'Open Merge PDF', exact: true })).toBeVisible()

  const select = page.locator('.folio-language select')
  await select.focus()
  await expect(select).toBeFocused()
  await select.selectOption('de')
  await expect(page).toHaveURL(/\/pdf-tools\/de\/$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(page.getByRole('heading', { level: 1, name: 'PDF-Tools direkt im Browser verwenden' })).toBeVisible()
  // Catalog, Merge, Split, Rotate, Delete, Extract and Organize have authored German URLs; other aliases remain absent.
  await select.selectOption('en')
  await expect(page).toHaveURL(/\/pdf-tools\/$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')

  // Browser zoom is simulated with CSS zoom; real 200% browser zoom must still
  // be checked manually in PT-QA-002's device matrix.
  await page.setViewportSize({ width: 640, height: 900 })
  await page.evaluate(() => { document.documentElement.style.zoom = '2' })
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('searchbox', { name: 'Search tools' })).toBeVisible()
  const dimensions = await select.evaluate(el => {
    const r = el.getBoundingClientRect()
    return { width: r.width, height: r.height }
  })
  expect(dimensions.width).toBeGreaterThanOrEqual(44)
  expect(dimensions.height).toBeGreaterThanOrEqual(44)
})

test('PT-QA-002: merge gives verified download and reset in each engine', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('merge/')
  const buffer = await fixture()
  await pick(page, [
    { name: 'synthetic-a.pdf', mimeType: 'application/pdf', buffer },
    { name: 'synthetic-b.pdf', mimeType: 'application/pdf', buffer },
  ])
  const run = page.getByRole('button', { name: 'Merge PDFs', exact: true })
  await expect(run).toBeEnabled()
  await run.click()
  const result = page.getByRole('region', { name: 'Results', exact: true })
  await expect(result).toBeVisible()
  const button = result.getByRole('button', { name: /^Download / })
  const pending = page.waitForEvent('download')
  await button.click()
  const download = await pending
  const bytes = await readFile((await download.path())!)
  const merged = await PDFDocument.load(bytes)
  expect(merged.getPageCount()).toBe(2)
  await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await expect(page.locator('.file-row')).toHaveCount(0)
  await expect(result).toHaveCount(0)
  await expect(run).toBeDisabled()
})

test('PT-QA-002: selection quota and two-tab isolation', async ({ page, context }) => {
  test.setTimeout(90_000)
  await page.goto('merge/')
  // Playwright rejects in-memory uploads >50 MB. Use an ephemeral disk-backed
  // synthetic file and remove it even if the browser assertion fails.
  const directory = await mkdtemp(join(tmpdir(), 'pdf-tools-quota-'))
  const oversizedPath = join(directory, 'synthetic-oversize.pdf')
  try {
    const tooLarge = Buffer.alloc(50 * 1024 * 1024 + 1)
    tooLarge.set(Buffer.from('%PDF-'))
    await writeFile(oversizedPath, tooLarge)
    await page.locator('input[type=file]').setInputFiles(oversizedPath)
    await expect(page.getByRole('alert').first()).toContainText('exceeds 50 MiB')
    // Rejected files remain visible for recovery; explicitly clear the list.
    await page.getByRole('button', { name: 'Clear files' }).click()
    await expect(page.locator('.file-row')).toHaveCount(0)
  } finally {
    await page.locator('input[type=file]').setInputFiles([])
    await rm(directory, { recursive: true, force: true })
  }

  const other = await context.newPage()
  try {
    await other.goto('merge/')
    await expect(other.locator('.file-row')).toHaveCount(0)
    const buffer = await fixture()
    await page.locator('input[type=file]').setInputFiles({
      name: 'synthetic-private-name.pdf', mimeType: 'application/pdf', buffer,
    })
    await expect(page.locator('.file-row')).toHaveCount(1)
    await expect(other.locator('.file-row')).toHaveCount(0)
    await page.reload()
    await expect(page.locator('.file-row')).toHaveCount(0)
    expect(await page.evaluate(() => ({
      local: Object.keys(localStorage), session: Object.keys(sessionStorage),
    }))).toEqual({ local: [], session: [] })
  } finally {
    await other.close()
  }
})

test('PT-QA-002: cancel a 300-page merge without disrupting a second tab', async ({ page, context }) => {
  test.setTimeout(90_000)
  const syntheticPdf = async (pages: number, width: number) => {
    const pdf = await PDFDocument.create()
    for (let i = 0; i < pages; i++) pdf.addPage([width, 432])
    return Buffer.from(await pdf.save())
  }
  // Exercise the published page budget independently of the 50 MiB size check.
  // Distinct widths let us verify the second tab did not consume the first tab's files.
  const [longA, longB, shortA, shortB] = await Promise.all([
    syntheticPdf(150, 288), syntheticPdf(150, 300),
    syntheticPdf(1, 312), syntheticPdf(1, 324),
  ])
  const failures: string[] = []
  const other = await context.newPage()
  const results = (target: Page) => target.getByRole('region', { name: 'Results', exact: true })
  const merge = (target: Page) => target.getByRole('button', { name: 'Merge PDFs', exact: true })
  const cancelled = page.getByRole('status', { name: 'Cancelled', exact: true })
  for (const [label, target] of [['first', page], ['second', other]] as const) {
    target.on('crash', () => failures.push(label + ' tab crashed'))
    target.on('pageerror', error => failures.push(label + ': ' + error.message))
  }
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let blocked = 0
  const pauseWorker = async (route: import('@playwright/test').Route) => {
    blocked++
    await gate
    await route.continue()
  }
  try {
    await Promise.all([page.goto('merge/'), other.goto('merge/')])
    await pick(page, [
      { name: 'synthetic-long-a.pdf', mimeType: 'application/pdf', buffer: longA },
      { name: 'synthetic-long-b.pdf', mimeType: 'application/pdf', buffer: longB },
    ])
    await pick(other, [
      { name: 'synthetic-short-a.pdf', mimeType: 'application/pdf', buffer: shortA },
      { name: 'synthetic-short-b.pdf', mimeType: 'application/pdf', buffer: shortB },
    ])

    // Delay only this tab's real PDF worker. The other tab completes while that
    // request is held, without racing a timer or making an external request.
    await page.route('**/assets/pdf.worker.min.mjs', pauseWorker)
    await merge(page).click()
    await expect.poll(() => blocked).toBeGreaterThan(0)
    await expect(page.getByRole('region', { name: 'Processing', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(cancelled).toBeVisible()

    await merge(other).click()
    await expect(results(other)).toBeVisible()
    const readMerged = async (target: Page) => {
      const pending = target.waitForEvent('download')
      await results(target).getByRole('button', { name: /^Download / }).click()
      return PDFDocument.load(await readFile((await (await pending).path())!))
    }
    const independent = await readMerged(other)
    expect(independent.getPages().map(p => p.getWidth())).toEqual([312, 324])
    await expect(results(page)).toHaveCount(0)

    release()
    await page.unrouteAll({ behavior: 'wait' })
    await expect(cancelled).toBeVisible()
    await expect(results(page)).toHaveCount(0)
    await page.getByRole('button', { name: 'Adjust settings', exact: true }).click()
    await expect(page.locator('.file-row')).toHaveCount(2)
    await merge(page).click()
    await expect(results(page)).toBeVisible({ timeout: 30_000 })
    const retried = await readMerged(page)
    expect(retried.getPageCount()).toBe(300)
    expect([retried.getPage(0).getWidth(), retried.getPage(149).getWidth(),
      retried.getPage(150).getWidth(), retried.getPage(299).getWidth()]).toEqual([288, 288, 300, 300])
    await expect(results(other)).toBeVisible()
    expect(failures).toEqual([])
  } finally {
    release()
    if (!page.isClosed()) await page.unroute('**/assets/pdf.worker.min.mjs', pauseWorker)
    if (!other.isClosed()) await other.close()
  }
})

test('PT-IMP-007: Unicode archive names and same-name inputs roundtrip', async ({ page }) => {
  test.setTimeout(90_000)
  const doc = await PDFDocument.create()
  doc.addPage([288, 432])
  doc.addPage([300, 432])
  const buffer = Buffer.from(await doc.save())
  await page.goto('split/')
  await pick(page, [{ name: 'Re\u0301sume\u0301.報告📄.pdf', mimeType: 'application/pdf', buffer }])
  await page.getByRole('textbox', { name: 'Ranges (comma separated)' }).fill('1, 2')
  await page.getByRole('button', { name: 'Split PDF', exact: true }).click()
  const result = page.getByRole('region', { name: 'Results', exact: true })
  await expect(result).toBeVisible()
  const pending = page.waitForEvent('download')
  await result.getByRole('button', { name: /^Download / }).first().click()
  const download = await pending
  expect(download.suggestedFilename()).toBe('Résumé.報告📄-split.zip')
  const entries = unzipSync(await readFile((await download.path())!))
  expect(Object.keys(entries).sort()).toEqual(['Résumé.報告📄-1.pdf', 'Résumé.報告📄-2.pdf'])
  for (const [index, name] of ['Résumé.報告📄-1.pdf', 'Résumé.報告📄-2.pdf'].entries()) {
    const output = await PDFDocument.load(entries[name])
    expect(output.getPageCount()).toBe(1)
    expect(output.getPage(0).getWidth()).toBe(index === 0 ? 288 : 300)
  }
  await page.goto('merge/')
  const other = await PDFDocument.create()
  other.addPage([320, 432])
  await pick(page, [
    { name: 'Re\u0301sume\u0301.報告📄.pdf', mimeType: 'application/pdf', buffer },
    { name: 'Re\u0301sume\u0301.報告📄.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await other.save()) },
  ])
  await page.getByRole('button', { name: 'Merge PDFs', exact: true }).click()
  await expect(result).toBeVisible()
  const merging = page.waitForEvent('download')
  await result.getByRole('button', { name: /^Download / }).click()
  const mergeDownload = await merging
  expect(mergeDownload.suggestedFilename()).toBe('Résumé.報告📄-merged.pdf')
  const merged = await PDFDocument.load(await readFile((await mergeDownload.path())!))
  expect(merged.getPages().map(p => p.getWidth())).toEqual([288, 300, 320])
})

test('PT-IMP-007: RTL controls and multibyte archive filename corpus', async ({ page }) => {
  test.setTimeout(90_000)
  const doc = await PDFDocument.create()
  doc.addPage([288, 432])
  doc.addPage([300, 432])
  const buffer = Buffer.from(await doc.save())
  for (const [raw, stem] of [
    ['report\u202e.2026\u2069.pdf', 'report.2026'],
    ['नमस्ते.2026.pdf', 'नमस्ते.2026'],
  ]) {
    await page.goto('split/')
    await pick(page, [{ name: raw, mimeType: 'application/pdf', buffer }])
    await page.getByRole('textbox', { name: 'Ranges (comma separated)' }).fill('1, 2')
    await page.getByRole('button', { name: 'Split PDF', exact: true }).click()
    const result = page.getByRole('region', { name: 'Results', exact: true })
    await expect(result).toBeVisible()
    const pending = page.waitForEvent('download')
    await result.getByRole('button', { name: /^Download / }).first().click()
    const download = await pending
    expect(download.suggestedFilename()).toBe(stem + '-split.zip')
    const entries = unzipSync(await readFile((await download.path())!))
    expect(Object.keys(entries).sort()).toEqual([stem + '-1.pdf', stem + '-2.pdf'])
    for (const [index, suffix] of ['-1.pdf', '-2.pdf'].entries()) {
      const output = await PDFDocument.load(entries[stem + suffix])
      expect(output.getPageCount()).toBe(1)
      expect(output.getPage(0).getWidth()).toBe(index === 0 ? 288 : 300)
    }
  }
})

test('PT-IMP-004: localized raster downloads work without the native share API', async ({ context, page, baseURL }, info) => {
  test.skip(!info.project.use.hasTouch, 'Phone emulation only; not a physical device signoff')
  test.setTimeout(90_000)

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined })
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined })
  })
  const origin = new URL(baseURL!).origin
  const escaped: string[] = []
  const filename = 'pt-imp-004-synthetic-phone.pdf'
  const pagePaths = ['pdf-to-png/', 'de/pdf-to-jpg/'].map(path => new URL(path, baseURL).pathname)
  const assets = new URL('assets/', baseURL).pathname
  const brand = new URL('brand/', baseURL).pathname
  const icon = new URL('favicon.svg', baseURL).pathname
  await context.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (['blob:', 'data:'].includes(url.protocol)) return route.continue()
    const staticPath = pagePaths.includes(url.pathname) || url.pathname.startsWith(assets)
      || url.pathname.startsWith(brand) || url.pathname === icon
    if (url.origin === origin && request.method() === 'GET' && request.postDataBuffer() === null
      && !url.search && staticPath && !url.href.includes(filename)) return route.continue()
    escaped.push(`${request.method()} ${url.origin}`)
    return route.abort()
  })

  const pdf = await PDFDocument.create()
  pdf.addPage([72, 36]).drawRectangle({ x: 10, y: 10, width: 30, height: 12 })
  const buffer = Buffer.from(await pdf.save())
  for (const flow of [
    { route: 'pdf-to-png/', kind: 'png', extension: 'png', create: 'Create images', results: 'Results', zip: 'Download all as ZIP', individual: 'Download image', hint: /browser’s downloads or Files app/ },
    { route: 'de/pdf-to-jpg/', kind: 'jpeg', extension: 'jpg', create: 'JPG-Bilder erstellen', results: 'Ergebnisse', zip: 'Alle als ZIP herunterladen', individual: 'Bild herunterladen', hint: /Downloads deines Browsers oder die Dateien-App/ },
  ] as const) {
    await page.goto(flow.route)
    await pick(page, [{ name: filename, mimeType: 'application/pdf', buffer }])
    await page.getByRole('button', { name: flow.create, exact: true }).tap()
    const result = page.getByRole('region', { name: flow.results, exact: true })
    await expect(result.getByText(flow.hint)).toBeVisible()

    const pendingZip = page.waitForEvent('download')
    await result.getByRole('button', { name: flow.zip, exact: true }).tap()
    const archive = await pendingZip
    const entries = unzipSync(await readFile((await archive.path())!))
    const entryName = `pt-imp-004-synthetic-phone-page-1.${flow.extension}`
    expect(Object.keys(entries)).toEqual([entryName])
    expect(readImageMetadata(entries[entryName]).kind).toBe(flow.kind)

    const individualName = `${flow.individual} — ${entryName}`
    const individual = result.getByRole('button', { name: individualName, exact: true })
    await expect(individual).toHaveText(flow.individual)
    await expect(individual).toHaveAccessibleName(individualName)
    const pendingImage = page.waitForEvent('download')
    await individual.tap()
    const image = await pendingImage
    expect(image.suggestedFilename()).toBe(entryName)
    expect(await readFile((await image.path())!)).toEqual(Buffer.from(entries[entryName]))
  }
  expect(escaped).toEqual([])
})

test('PT-QA-002: rotate preserves readable text without stream async iteration', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(ReadableStream.prototype, Symbol.asyncIterator, { value: undefined, configurable: true })
  })
  await page.goto('de/rotate/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetic-stream-reader.pdf', mimeType: 'application/pdf', buffer: await fixture(),
  })
  await page.locator('.page-pick').first().click()
  await page.getByRole('button', { name: 'Ausgewählte nach rechts drehen', exact: true }).press('Enter')
  await page.getByRole('button', { name: 'Gedrehte Kopie erstellen', exact: true }).press('Enter')
  const result = page.getByRole('region', { name: 'Ergebnisse', exact: true })
  await expect(result).toBeVisible()
  const pending = page.waitForEvent('download')
  await result.getByRole('button', { name: /^Herunterladen / }).press('Enter')
  const output = await PDFDocument.load(await readFile((await (await pending).path())!))
  expect(output.getPageCount()).toBe(1)
  expect(output.getPage(0).getRotation().angle).toBe(90)
  expect(output.getPage(0).node.Contents()).toBeDefined()
})


test('PT-QA-002: PDF layer preview toggles real pixels and saves only default visibility', async ({ page }) => {
  const requests: string[] = []
  page.on('pageerror', failure => { throw failure })
  page.on('request', request => requests.push(new URL(request.url()).pathname))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.hostname !== '127.0.0.1' && !['blob:', 'data:', 'about:'].includes(url.protocol)) throw new Error(`External request: ${url.origin}`)
    return route.continue()
  })
  await page.goto('reader/')
  const sourceBytes = Buffer.from(await makeLayerFixture())
  await pick(page, [{ name: 'synthetic-layers.pdf', mimeType: 'application/pdf', buffer: sourceBytes }])
  const opener = page.getByRole('button', { name: 'PDF layers', exact: true })
  await expect(opener).toBeVisible()
  expect(requests.some(url => url.includes('ReaderLayersPanel'))).toBe(false)
  await opener.click()
  const panel = page.getByRole('region', { name: 'PDF layer visibility' })
  await expect(panel.getByText('Hiding a layer does not remove its content and is not redaction.')).toBeVisible()
  const red = panel.getByRole('checkbox', { name: /Red plan/ }), blue = panel.getByRole('checkbox', { name: /Blauer Entwurf/ })
  const previewStatus = panel.getByRole('status', { name: 'Layer preview status' })
  const previewColors = () => panel.locator('canvas').evaluate(canvas => {
    const c = canvas as HTMLCanvasElement, ctx = c.getContext('2d')!
    if (!c.width || !c.height) return []
    return [.25, .75].map(x => Array.from(ctx.getImageData(Math.floor(c.width * x), Math.floor(c.height * .4), 1, 1).data))
  })
  await expect(red).toBeChecked(); await expect(blue).not.toBeChecked()
  await expect(previewStatus).toHaveText('Preview ready.')
  await expect.poll(previewColors).toEqual([[255,0,0,255],[255,255,255,255]])
  expect(requests.filter(url => url.includes('ReaderLayersPanel') && url.endsWith('.js'))).toHaveLength(1)
  const prepare = panel.getByRole('button', { name: 'Prepare layer visibility copy' })
  await expect(prepare).toBeDisabled()
  await red.uncheck(); await blue.check()
  await expect(previewStatus).toHaveText('Preview ready.')
  await expect.poll(previewColors).toEqual([[255,255,255,255],[0,0,255,255]])
  await expect(prepare).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await prepare.click()
  await expect(panel.getByRole('status', { name: 'Layer check status' })).toContainText('Verified copy ready')
  const waiting = page.waitForEvent('download')
  await panel.getByRole('button', { name: 'Download synthetic-layers-layer-visibility.pdf' }).click()
  const download = await waiting
  const bytes = await readFile((await download.path())!)
  expect(download.suggestedFilename()).toBe('synthetic-layers-layer-visibility.pdf')
  const original = await PDFDocument.load(sourceBytes,{updateMetadata:false}), saved = await PDFDocument.load(bytes,{updateMetadata:false})
  const properties = saved.catalog.lookup(PDFName.of('OCProperties'),PDFDict), refs = properties.lookup(PDFName.of('OCGs'),PDFArray).asArray(), defaults = properties.lookup(PDFName.of('D'),PDFDict)
  expect(defaults.lookup(PDFName.of('ON'),PDFArray).asArray()).toEqual([refs[1]])
  expect(defaults.lookup(PDFName.of('OFF'),PDFArray).asArray()).toEqual([refs[0]])
  for (let i=0;i<2;i++) expect(saved.getPage(i).node.lookup(PDFName.of('Contents'),PDFStream).getContents()).toEqual(original.getPage(i).node.lookup(PDFName.of('Contents'),PDFStream).getContents())
  // Closing a layer draft restores original settings; re-opening the real saved
  // PDF through the reader independently verifies its new default visibility.
  await opener.click(); await expect(panel).toHaveCount(0)
  await opener.click(); await expect(red).toBeChecked(); await expect(blue).not.toBeChecked()
  await page.locator('input[type=file]').setInputFiles({name:'saved-layers.pdf',mimeType:'application/pdf',buffer:bytes})
  await expect(panel).toHaveCount(0)
  await opener.click(); await expect(red).not.toBeChecked(); await expect(blue).toBeChecked()
  await expect(previewStatus).toHaveText('Preview ready.')
  await expect.poll(previewColors).toEqual([[255,255,255,255],[0,0,255,255]])
  // The hidden original content can still be revealed. That is not redaction.
  await red.check(); await expect(previewStatus).toHaveText('Preview ready.')
  await expect.poll(previewColors).toEqual([[255,0,0,255],[0,0,255,255]])
})

test('PT-QA-002: unsupported and ordinary PDF layer inspection keeps reader available', async ({ page }) => {
  await page.goto('reader/')
  await pick(page, [{name:'unsupported-layers.pdf',mimeType:'application/pdf',buffer:Buffer.from(await makeLayerFixture('nested-order'))}])
  const opener = page.getByRole('button', { name: 'PDF layers', exact: true })
  await opener.click()
  const panel = page.getByRole('region', { name: 'PDF layer visibility' })
  await expect(panel.getByRole('alert')).toContainText('Layer editing is unavailable')
  await expect(panel.getByRole('checkbox')).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Prepare layer visibility copy' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await expect(page.getByLabel('Page', { exact: true })).toHaveValue('2')
  await pick(page, [{name:'ordinary.pdf',mimeType:'application/pdf',buffer:await fixture()}])
  await opener.click()
  await expect(panel.getByRole('status', { name: 'Layer check status' })).toContainText('No supported optional-content layers')
  await expect(panel.getByRole('alert')).toHaveCount(0)
})
