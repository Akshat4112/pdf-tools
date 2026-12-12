import { test, expect } from '@playwright/test'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { readImageMetadata } from '../src/engines/imageMetadata'
import { SITE_URL } from '../src/lib/pageMetadata'

test('PT-SEO-010: German PDF to JPG static route, SEO and no-JS guidance', async ({ request, browser }) => {
  const response = await request.get('de/pdf-to-jpg/')
  expect(response.status()).toBe(200)
  const html = await response.text()
  expect(html).toContain('<html lang="de">')
  expect(html).toContain(`rel="canonical" href="${SITE_URL}de/pdf-to-jpg/"`)
  expect(html).toContain(`hreflang="en" href="${SITE_URL}pdf-to-jpg/"`)
  for (const word of ['JPG', '50 MiB', '8192', 'JavaScript', 'Reihenfolge']) expect(html).toContain(word)
  const context = await browser.newContext({ javaScriptEnabled: false })
  try {
    const page = await context.newPage()
    await page.goto('de/pdf-to-jpg/')
    await expect(page.getByRole('heading', { level: 1, name: 'PDF-Seiten als JPG exportieren' })).toBeVisible()
  } finally { await context.close() }
})

test('PT-SEO-010: German JPG conversion preserves selected page order, local-only export and reset', async ({ page }) => {
  test.setTimeout(120_000)
  const pdf = await PDFDocument.create()
  for (const width of [72, 144, 216]) pdf.addPage([width, 36])
  const network: string[] = []
  page.on('request', r => { if (new URL(r.url()).origin !== 'http://127.0.0.1:4178') network.push(r.url()) })
  await page.goto('de/pdf-to-jpg/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await page.locator('input[type=file]').setInputFiles({ name: 'PRIVATE-GERMAN-JPG-SYNTHETIC.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) })
  await page.getByRole('textbox', { name: 'Umzuwandelnde Seiten' }).fill('3, 1')
  await page.getByRole('combobox', { name: 'Auflösung' }).selectOption('96')
  await page.getByLabel('JPG-Qualität (%)').fill('90')
  await expect(page.getByText('Ausgabereihenfolge: 3, 1')).toBeVisible()
  await page.getByRole('button', { name: 'JPG-Bilder erstellen' }).click()
  await expect(page.getByRole('region', { name: 'Ergebnisse' })).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Alle als ZIP herunterladen' }).click()
  const file = await download
  const zip = new Uint8Array(await readFile((await file.path())!))
  const archive = new ZipReader(new Uint8ArrayReader(zip))
  try {
    const entries = await archive.getEntries()
    expect(entries.map(x => x.filename)).toEqual(['PRIVATE-GERMAN-JPG-SYNTHETIC-page-3.jpg', 'PRIVATE-GERMAN-JPG-SYNTHETIC-page-1.jpg'])
    const sizes = []
    for (const entry of entries) {
      if (!('getData' in entry) || !entry.getData) throw new Error(`Expected ZIP file entry: ${entry.filename}`)
      const bytes = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true })
      const image = readImageMetadata(bytes)
      expect(image.kind).toBe('jpeg')
      sizes.push([image.width, image.height])
    }
    expect(sizes).toEqual([[288, 48], [96, 48]])
  } finally { await archive.close() }
  expect(network).toEqual([])
  expect(await page.locator('head').innerHTML()).not.toContain('PRIVATE-GERMAN-JPG-SYNTHETIC')
  await page.getByRole('button', { name: 'Neu beginnen' }).click()
  await expect(page.locator('.file-row')).toHaveCount(0)
  expect(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)])).toEqual([[], []])
})

test('PT-IMP-003: standard font request failure preserves a usable JPG conversion', async ({ page }) => {
  test.setTimeout(120_000)
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Symbol)
  pdf.addPage([216, 72]).drawText('\u0391\u0392\u0393', { font, size: 24, x: 12, y: 24 })
  const buffer = Buffer.from(await pdf.save())
  let failed = 0
  let requests = 0
  await page.route('**/assets/standard_fonts/**', async route => {
    requests++
    if (failed === 0) {
      failed++
      await route.abort('failed')
    } else await route.continue()
  })
  try {
    await page.goto('de/pdf-to-jpg/')
    const timeOrigin = await page.evaluate(() => performance.timeOrigin)
    await page.locator('input[type=file]').setInputFiles({ name: 'font-fault.pdf', mimeType: 'application/pdf', buffer })
    await page.getByRole('textbox', { name: 'Umzuwandelnde Seiten' }).fill('1')
    await page.getByRole('combobox', { name: 'Auflösung' }).selectOption('96')
    await page.getByLabel('JPG-Qualität (%)').fill('90')
    await page.getByRole('button', { name: 'JPG-Bilder erstellen' }).click()
    await expect(page.getByRole('region', { name: 'Ergebnisse' })).toBeVisible()
    expect(failed).toBe(1)
    expect(requests).toBeLessThanOrEqual(4)
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin)
    const receiving = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Alle als ZIP herunterladen' }).click()
    const download = await receiving
    const zip = new Uint8Array(await readFile((await download.path())!))
    const archive = new ZipReader(new Uint8ArrayReader(zip))
    const bytes = await (async () => {
      try {
        const entries = await archive.getEntries()
        expect(entries.map(entry => entry.filename)).toEqual(['font-fault-page-1.jpg'])
        const entry = entries[0]
        if (!('getData' in entry) || !entry.getData) throw new Error('Expected JPG entry')
        return await entry.getData(new Uint8ArrayWriter(), { checkSignature: true })
      } finally { await archive.close() }
    })()
    const metadata = readImageMetadata(bytes)
    expect(metadata.kind).toBe('jpeg')
    expect([metadata.width, metadata.height]).toEqual([288, 96])
    // Decode the actual output, not just its metadata: a blank page is not recovery.
    const ink = await page.evaluate(async encoded => {
      const image = new Image()
      image.src = 'data:image/jpeg;base64,' + encoded
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, 0)
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      let count = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] < 100 && pixels[i + 1] < 100 && pixels[i + 2] < 100) count++
      }
      return count
    }, Buffer.from(bytes).toString('base64'))
    expect(ink).toBeGreaterThan(20)
  } finally {
    await page.unrouteAll({ behavior: 'wait' })
  }
})

test('German PNG mode uses PNG guidance and exports keyboard-selected transparent images', async ({ page }) => {
  const pdf = await PDFDocument.create()
  for (const width of [72, 144, 216]) pdf.addPage([width, 36]).drawRectangle({ x: 8, y: 8, width: 20, height: 12 })
  // Hold verification so the processing heading can be checked. Reject resized
  // result previews independently to exercise their localized fallback.
  await page.addInitScript(() => {
    const decode = window.createImageBitmap.bind(window)
    const pending: (() => void)[] = []
    let holding = true
    Object.assign(window, {
      pendingGermanRasterDecodes: pending,
      releaseFirstGermanRasterDecode: () => pending.shift()?.(),
      releaseGermanRasterDecode: () => { holding = false; pending.splice(0).forEach(resolve => resolve()) },
    })
    window.createImageBitmap = ((...args: Parameters<typeof createImageBitmap>) => {
      const resize = args[1] as ImageBitmapOptions | undefined
      if (resize?.resizeWidth !== undefined) return Promise.reject(new Error('Synthetic preview decode failure'))
      return holding ? new Promise<ImageBitmap>((resolve, reject) => pending.push(() => { decode(...args).then(resolve, reject) })) : decode(...args)
    }) as typeof createImageBitmap
  })
  await page.goto('de/pdf-to-jpg/')
  await page.locator('input[type=file]').setInputFiles({ name: 'german-raster.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) })
  await page.getByRole('combobox', { name: 'Bildformat' }).selectOption('png')
  await expect(page.getByRole('heading', { name: 'Seiten und PNG-Einstellungen auswählen' })).toBeVisible()
  await page.getByRole('combobox', { name: 'PNG-Hintergrund' }).selectOption('transparent')
  await page.getByRole('combobox', { name: 'Auflösung' }).selectOption('96')
  const second = page.getByRole('button', { name: 'Seite 2', exact: true })
  await expect(second).toHaveAttribute('aria-pressed', 'true')
  await expect(second).toContainText('Ausgewählt')
  await second.focus()
  await second.press('Space')
  await expect(second).toHaveAttribute('aria-pressed', 'false')
  await expect(second).toContainText('Auswählen')
  await expect(page.getByRole('textbox', { name: 'Umzuwandelnde Seiten' })).toHaveValue('1, 3')
  await expect(page.getByText('2 PNG-Bilder und eine ZIP-Datei werden erstellt.')).toBeVisible()
  await expect(page.getByText(/PNG kann unbemalte Bereiche transparent lassen/)).toHaveCount(2)
  await expect(page.getByText(/JPG-Komprimierung kann Details verändern/)).toHaveCount(0)
  await page.getByRole('button', { name: 'PNG-Bilder erstellen' }).click()
  const progress = page.getByRole('progressbar', { name: 'PNG-Bilder werden erstellt' })
  await expect(progress).toBeVisible()
  await expect(progress).toHaveAttribute('aria-valuetext', /Seite \d+ von 2 wird geprüft/)
  await expect.poll(() => page.evaluate(() => (window as unknown as { pendingGermanRasterDecodes: unknown[] }).pendingGermanRasterDecodes.length)).toBeGreaterThan(0)
  await page.evaluate(() => (window as unknown as { releaseFirstGermanRasterDecode: () => void }).releaseFirstGermanRasterDecode())
  await expect(progress).toHaveAttribute('aria-valuetext', /Seite 1 von 2 wurde gerendert und geprüft/)
  const live = page.locator('.pdf-to-images-tool > .visually-hidden[role="status"]')
  await expect(live).toHaveText('Konvertierung: 25 % abgeschlossen.')
  await page.evaluate(() => (window as unknown as { releaseGermanRasterDecode: () => void }).releaseGermanRasterDecode())
  await expect(page.getByRole('region', { name: 'Ergebnisse' })).toBeVisible()
  await expect(page.getByText('Vorschau nicht verfügbar – der Download ist weiterhin möglich')).toHaveCount(2)

  const save = async (label: string) => {
    const downloading = page.waitForEvent('download')
    await page.getByRole('button', { name: label, exact: true }).click()
    return new Uint8Array(await readFile((await (await downloading).path())!))
  }
  const zip = new ZipReader(new Uint8ArrayReader(await save('Alle als ZIP herunterladen')))
  try {
    const entries = await zip.getEntries()
    expect(entries.map(entry => entry.filename)).toEqual(['german-raster-page-1.png', 'german-raster-page-3.png'])
    for (const [index, entry] of entries.entries()) {
      if (!('getData' in entry) || !entry.getData) throw new Error('Expected PNG file entry')
      const bytes = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true })
      const image = readImageMetadata(bytes)
      expect(image).toMatchObject({ kind: 'png', width: index === 0 ? 96 : 288, height: 48 })
      expect(await save('Bild herunterladen — ' + entry.filename)).toEqual(bytes)
      const alpha = await page.evaluate(async encoded => {
        const image = new Image()
        image.src = 'data:image/png;base64,' + encoded
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const context = canvas.getContext('2d')!
        context.drawImage(image, 0, 0)
        return [context.getImageData(0, 0, 1, 1).data[3], context.getImageData(15, 25, 1, 1).data[3]]
      }, Buffer.from(bytes).toString('base64'))
      expect(alpha).toEqual([0, 255])
    }
  } finally { await zip.close() }
  await expect(live).toHaveText('')
  await page.getByRole('button', { name: 'Einstellungen anpassen', exact: true }).press('Enter')
  await expect(page.getByRole('combobox', { name: 'Bildformat', exact: true })).toBeFocused()
  await expect(page.getByRole('combobox', { name: 'Bildformat', exact: true })).toHaveValue('png')
  await expect(page.getByRole('textbox', { name: 'Umzuwandelnde Seiten' })).toHaveValue('1, 3')
})

test('German JPG range and quality errors describe only their own field', async ({ page }) => {
  const pdf = await PDFDocument.create()
  for (let n = 0; n < 3; n++) pdf.addPage([72, 36])
  await page.goto('de/pdf-to-jpg/')
  await page.locator('input[type=file]').setInputFiles({ name: 'german-fields.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) })
  const range = page.getByRole('textbox', { name: 'Umzuwandelnde Seiten' })
  const quality = page.getByRole('spinbutton', { name: 'JPG-Qualität (%)' })
  const create = page.getByRole('button', { name: 'JPG-Bilder erstellen' })
  const rangeError = /für ein Dokument mit 3 Seiten ungültig/
  const qualityError = /Wert zwischen 0 und 100 %/
  await expect(create).toBeEnabled()
  await range.fill('4')
  await expect(range).toHaveAttribute('aria-invalid', 'true')
  await expect(range).toHaveAccessibleDescription(rangeError)
  await expect(quality).toHaveAttribute('aria-invalid', 'false')
  await expect(quality).not.toHaveAccessibleDescription(rangeError)
  await expect(create).toBeDisabled()

  await quality.fill('101')
  await expect(quality).toHaveAttribute('aria-invalid', 'true')
  await expect(quality).toHaveAccessibleDescription(qualityError)
  await expect(quality).not.toHaveAccessibleDescription(rangeError)
  await expect(range).toHaveAccessibleDescription(rangeError)
  await expect(range).not.toHaveAccessibleDescription(qualityError)
  await range.fill('2')
  await expect(range).toHaveAttribute('aria-invalid', 'false')
  await expect(range).not.toHaveAccessibleDescription(qualityError)
  await expect(quality).toHaveAccessibleDescription(qualityError)
  await expect(create).toBeDisabled()

  await quality.fill('80')
  await expect(quality).toHaveAttribute('aria-invalid', 'false')
  await expect(quality).not.toHaveAccessibleDescription(qualityError)
  await expect(create).toBeEnabled()
})

test('German raster limit and encoder failures explain recovery without exposing a broken download', async ({ page }) => {
  const pdf = await PDFDocument.create()
  pdf.addPage([3200, 50])
  pdf.addPage([72, 36]).drawRectangle({ x: 8, y: 8, width: 20, height: 12 })
  // Simulate one wrong encoder MIME type without replacing the PDF renderer.
  await page.addInitScript(() => {
    const original = OffscreenCanvas.prototype.convertToBlob
    let simulated = false
    OffscreenCanvas.prototype.convertToBlob = function (options) {
      if (!simulated && options?.type === 'image/jpeg') {
        simulated = true
        document.documentElement.dataset.syntheticEncoderMismatch = '1'
        return Promise.resolve(new Blob(['synthetic'], { type: 'image/png' }))
      }
      return original.call(this, options)
    }
  })
  await page.goto('de/pdf-to-jpg/')
  await page.locator('input[type=file]').setInputFiles({ name: 'recovery.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) })
  const dpi = page.getByRole('combobox', { name: 'Auflösung' })
  const range = page.getByRole('textbox', { name: 'Umzuwandelnde Seiten' })
  const create = page.getByRole('button', { name: 'JPG-Bilder erstellen' })
  await expect(range).toHaveValue('1-2')
  await dpi.selectOption('200')
  const limit = page.getByRole('alert').getByText('Diese Seite überschreitet die Bildgrößengrenze. Verringere die Auflösung oder wähle eine kleinere Seite.', { exact: true })
  await expect(limit).toBeVisible()
  await expect(create).toBeDisabled()
  await expect(page.getByText('This page exceeds the image size limit. Reduce DPI or select a smaller page.', { exact: true })).toHaveCount(0)

  await range.fill('2')
  await dpi.selectOption('96')
  await expect(create).toBeEnabled()
  await create.click()
  const failure = page.getByRole('alert', { name: 'Etwas ist schiefgelaufen' })
  await expect(page.locator('html')).toHaveAttribute('data-synthetic-encoder-mismatch', '1')
  await expect(failure.getByRole('heading', { name: 'Das hat nicht funktioniert' })).toBeFocused()
  await expect(failure.getByText('Der Bildexport hat kein Bild im gewählten Format erzeugt.', { exact: true })).toBeVisible()
  await expect(failure.getByText(/Für diesen Versuch ist kein Download verfügbar/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Alle als ZIP herunterladen|^Bild herunterladen/ })).toHaveCount(0)
  await failure.getByRole('button', { name: 'Einstellungen überprüfen' }).press('Enter')
  await expect(page.getByRole('combobox', { name: 'Bildformat' })).toBeFocused()
  await expect(range).toHaveValue('2')
  await expect(dpi).toHaveValue('96')
  await expect(create).toBeEnabled()
  await create.click()
  await expect(page.getByRole('region', { name: 'Ergebnisse' })).toBeVisible()
  const receiving = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Bild herunterladen — recovery-page-2.jpg' }).click()
  const download = await receiving
  expect(download.suggestedFilename()).toBe('recovery-page-2.jpg')
  const bytes = new Uint8Array(await readFile((await download.path())!))
  expect(readImageMetadata(bytes)).toMatchObject({ kind: 'jpeg', width: 96, height: 48 })
})
