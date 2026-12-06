import { test, expect } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
import { chunk, concat, png } from '../src/__tests__/imageFixtures'
import { zlibSync } from 'fflate'
import { SITE_URL } from '../src/lib/pageMetadata'

test('PT-SEO-010 German Images-to-PDF: static, accessible no-JS route and reciprocal metadata', async ({ request, browser }) => {
  const res = await request.get('de/images-to-pdf/')
  expect(res.status()).toBe(200)
  const html = await res.text()
  expect(html).toContain('<html lang="de">')
  expect(html).toContain(`rel="canonical" href="${SITE_URL}de/images-to-pdf/"`)
  expect(html).toContain(`hreflang="en" href="${SITE_URL}images-to-pdf/"`)
  for (const phrase of ['JPG-', 'PNG-', '50 MiB', '25,6 Millionen', 'JavaScript', 'GitHub Pages']) expect(html).toContain(phrase)
  const context = await browser.newContext({ javaScriptEnabled: false })
  try {
    const page = await context.newPage()
    await page.goto('de/images-to-pdf/')
    await expect(page.getByRole('heading', { level: 1, name: 'JPG und PNG in PDF umwandeln' })).toBeVisible()
  } finally { await context.close() }
})

test('PT-SEO-010 German Images-to-PDF: keyboard reordering, verified PDF download and no data egress', async ({ page, baseURL }) => {
  test.setTimeout(120_000)
  const origin = new URL(baseURL!).origin
  const outgoing: string[] = []
  page.on('request', req => {
    if (new URL(req.url()).origin !== origin) outgoing.push(req.url())
  })
  await page.goto('de/images-to-pdf/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await page.locator('input[type=file]').setInputFiles([
    { name: 'PRIVATE-IMAGE-A.png', mimeType: 'image/png', buffer: Buffer.from(png(80, 40)) },
    { name: 'PRIVATE-IMAGE-B.png', mimeType: 'image/png', buffer: Buffer.from(png(96, 48)) },
  ])
  await expect(page.locator('.image-preview-card')).toHaveCount(2)
  await page.getByRole('button', { name: 'Früher platzieren: PRIVATE-IMAGE-B.png' }).press('Enter')
  await expect(page.locator('.file-row').first()).toContainText('PRIVATE-IMAGE-B.png')
  await page.getByRole('combobox', { name: 'Seitengröße' }).selectOption('original')
  await page.getByRole('combobox', { name: 'Originalgröße (DPI)' }).selectOption('96')
  await page.getByLabel('Seitenränder (Punkte)').fill('0')
  await expect(page.getByRole('button', { name: 'PDF erstellen' })).toBeEnabled()
  await page.getByRole('button', { name: 'PDF erstellen' }).click()
  await expect(page.getByRole('region', { name: 'Ergebnisse' })).toBeVisible()
  const next = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Herunterladen / }).click()
  const download = await next
  const pdfBytes = await readFile((await download.path())!)
  const written = await PDFDocument.load(pdfBytes)
  expect(written.getPageCount()).toBe(2)
  expect(written.getPages().map(p => Math.round(p.getWidth()))).toEqual([72, 60])
  expect(written.getPages().map(p => Math.round(p.getHeight()))).toEqual([36, 30])
  // Input filenames must not be embedded in exported PDF metadata or object streams.
  for (const marker of ['PRIVATE-IMAGE-A', 'PRIVATE-IMAGE-B']) {
    expect(pdfBytes.includes(Buffer.from(marker))).toBe(false)
    expect(written.getTitle() ?? '').not.toContain(marker)
    expect(written.getSubject() ?? '').not.toContain(marker)
    expect(written.getKeywords() ?? '').not.toContain(marker)
  }
  expect(outgoing).toEqual([])
  expect(await page.locator('head').innerHTML()).not.toContain('PRIVATE-IMAGE-')
  await page.getByRole('button', { name: 'Neu beginnen' }).click()
  await expect(page.locator('.image-preview-card')).toHaveCount(0)
  expect(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)])).toEqual([[], []])
})

/** Valid static, 1-bit PNG: large declared pixel dimensions with small compressed bytes. */
function monochromePng(width: number, height: number) {
  const header = new Uint8Array(13), view = new DataView(header.buffer)
  view.setUint32(0, width); view.setUint32(4, height)
  header[8] = 1
  return concat(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', header),
    chunk('IDAT', zlibSync(new Uint8Array((1 + Math.ceil(width / 8)) * height))),
    chunk('IEND', new Uint8Array()))
}

test('PT-IMP-001: German and English file, margin and pixel-limit feedback preserve selected images', async ({ page }) => {
  test.setTimeout(90_000)
  const goodName = 'SYNTHETIC-Bild-EN.png'
  const brokenName = 'SYNTHETIC-Orientation.png'
  const oversizedName = 'SYNTHETIC-Oversized.png'
  const good = Buffer.from(png(80, 40))
  const broken = Buffer.from(png(80, 40, 9))
  const oversized = Buffer.from(monochromePng(4100, 4000))
  const totalBudgetImage = Buffer.from(monochromePng(4000, 3300))
  const image = (name: string, buffer: Buffer) => ({ name, mimeType: 'image/png', buffer })
  for (const c of [
    {
      path: 'de/images-to-pdf/', lang: 'de', create: 'PDF erstellen', remove: 'Dieses Bild entfernen',
      broken: 'Dieses Bild oder seine Ausrichtungsmetadaten sind beschädigt. Wähle eine andere Datei.',
      input: 'Diese Datei kann nicht als PDF oder Bild gelesen werden.',
      oversized: 'Ein Bild überschreitet 16 Millionen Pixel. Verkleinere es und versuche es erneut.',
      blank: 'Gib einen Seitenrand von mindestens 0 Punkten ein.',
      invalid: 'Prüfe Seitengröße, Bildanpassung, DPI und Seitenränder.',
      total: 'Die Auswahl überschreitet insgesamt 25,6 Millionen Pixel. Entferne oder verkleinere Bilder.',
    },
    {
      path: 'images-to-pdf/', lang: 'en', create: 'Create PDF', remove: 'Remove this file',
      broken: 'This image or its orientation metadata is damaged.',
      input: 'This file could not be read as a PDF or image.',
      oversized: 'An image exceeds 16 million pixels. Resize it and try again.',
      blank: 'Enter a margin of zero or more points.',
      invalid: 'Choose valid page sizing, fit, DPI and margins.',
      total: 'The selection exceeds 25.6 million pixels. Remove images or resize them.',
    },
  ]) {
    await page.goto(c.path)
    await expect(page.locator('html')).toHaveAttribute('lang', c.lang)
    const picker = page.locator('input[type=file]')
    const filename = page.locator('.file-row .file-name')
    const doCreate = page.getByRole('button', { name: c.create, exact: true })
    await picker.setInputFiles([image(goodName, good), image(brokenName, broken), image(oversizedName, oversized),
      { name: 'SYNTHETIC-Invalid.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') }])
    await expect(filename).toHaveText([goodName, brokenName, oversizedName, 'SYNTHETIC-Invalid.txt'])
    for (const message of [c.broken, c.oversized, c.input]) await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible()
    await expect(doCreate).toBeEnabled()
    const margin = page.locator('#image-margin')
    await margin.fill('')
    await expect(margin).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('#image-layout-status')).toHaveText(c.blank)
    await expect(doCreate).toBeDisabled()
    await margin.fill('-1')
    await expect(page.locator('#image-layout-status')).toHaveText(c.invalid)
    await margin.fill('0')
    await expect(doCreate).toBeEnabled()
    await picker.setInputFiles([image('SYNTHETIC-Large-A.png', totalBudgetImage), image('SYNTHETIC-Large-B.png', totalBudgetImage)])
    await expect(page.locator('#image-layout-status')).toHaveText(c.total)
    await expect(doCreate).toBeDisabled()
    await page.getByRole('button', { name: `${c.remove}: SYNTHETIC-Large-A.png`, exact: true }).click()
    await page.getByRole('button', { name: `${c.remove}: SYNTHETIC-Large-B.png`, exact: true }).click()
    await expect(filename).toHaveText([goodName, brokenName, oversizedName, 'SYNTHETIC-Invalid.txt'])
    await expect(doCreate).toBeEnabled()
  }
})

test('PT-IMP-001: German export error and recovery preserve inputs and produce the same verified PDF', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin
  const outgoing: string[] = []
  await page.addInitScript(() => {
    const native = window.createImageBitmap.bind(window)
    window.createImageBitmap = ((source: ImageBitmapSource, options?: ImageBitmapOptions) => {
      // Simulate one native decoder failure during export, not the layout preview.
      if (options === undefined) {
        window.createImageBitmap = native
        return Promise.reject(new DOMException('Synthetic decoder failure', 'InvalidStateError'))
      }
      return native(source, options)
    }) as typeof window.createImageBitmap
  })
  const marker = 'SYNTHETIC-PRESERVE'
  page.on('request', req => {
    if (new URL(req.url()).origin !== origin || req.method() !== 'GET' || req.url().includes(marker)) outgoing.push(req.url())
  })
  await page.goto('de/images-to-pdf/')
  const source = `${marker}.png`
  await page.locator('input[type=file]').setInputFiles({ name: source, mimeType: 'image/png', buffer: Buffer.from(png(80, 40)) })
  await expect(page.locator('.image-preview-card')).toHaveCount(1)
  await page.getByRole('combobox', { name: 'Seitengröße' }).selectOption('original')
  await page.getByRole('combobox', { name: 'Originalgröße (DPI)' }).selectOption('96')
  await page.getByLabel('Seitenränder (Punkte)').fill('0')
  const create = page.getByRole('button', { name: 'PDF erstellen', exact: true })
  await create.click()
  const alert = page.getByRole('alert', { name: 'Etwas ist schiefgelaufen' })
  await expect(alert).toContainText('Bild 1 konnte nicht gelesen werden.')
  await expect(alert).toContainText('Wähle eine andere Datei oder eine neue Kopie.')
  await expect(alert).toContainText('Für diesen Versuch ist kein Download verfügbar.')
  await expect(page.getByRole('button', { name: /^Herunterladen / })).toHaveCount(0)
  await alert.getByRole('button', { name: 'Einstellungen überprüfen' }).click()
  await expect(page.locator('.file-row .file-name')).toHaveText(source)
  await expect(page.getByLabel('Seitenränder (Punkte)')).toHaveValue('0')
  await create.click()
  const next = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Herunterladen / }).click()
  const saved = await next
  expect(saved.suggestedFilename()).toBe('SYNTHETIC-PRESERVE-images.pdf')
  const bytes = await readFile((await saved.path())!)
  const pdf = await PDFDocument.load(bytes)
  expect(pdf.getPageCount()).toBe(1)
  expect(pdf.getPage(0).getSize()).toEqual({ width: 60, height: 30 })
  expect(bytes.includes(Buffer.from(marker))).toBe(false)
  for (const value of [pdf.getTitle(), pdf.getSubject(), pdf.getKeywords()]) expect(value ?? '').not.toContain(marker)
  expect(outgoing).toEqual([])
  expect(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)])).toEqual([[], []])
})
