import { test, expect } from '@playwright/test'
import { PDFDocument, drawObject, popGraphicsState, pushGraphicsState, scale, translate } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { installPrivacyAudit } from './helpers/privacyAudit'
import { readFile, writeFile } from 'node:fs/promises'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'

// Tiny, asymmetric sample matrices distinguish an embedded object from any
// full-page render. None of these fixtures uses real documents or images.
async function imageScopeFixture(withJpeg: boolean) {
  const pdf = await PDFDocument.create()
  const a = pdf.addPage([180, 90])
  const b = pdf.addPage([180, 90])
  function flate(color: 'DeviceRGB' | 'DeviceGray' | 'DeviceCMYK', samples: number[], mask = false) {
    const softMask = mask
      ? pdf.context.register(pdf.context.flateStream(Uint8Array.from([0, 85, 170, 255]), {
        Type: 'XObject', Subtype: 'Image', ColorSpace: 'DeviceGray', Width: 2, Height: 2, BitsPerComponent: 8,
      })) : undefined
    return pdf.context.register(pdf.context.flateStream(Uint8Array.from(samples), {
      Type: 'XObject', Subtype: 'Image', ColorSpace: color, Width: 2, Height: 2, BitsPerComponent: 8,
      ...(softMask ? { SMask: softMask } : {}),
    }))
  }
  const rgb = [244, 4, 33, 5, 230, 41, 12, 52, 251, 243, 206, 11]
  const gray = [0, 47, 143, 251]
  const cmyk = [0, 255, 255, 0, 255, 0, 255, 0, 255, 255, 0, 0, 0, 0, 0, 127]
  function paint(page: typeof a, label: string, ref: ReturnType<typeof flate>, x: number) {
    const key = page.node.newXObject(label, ref)
    page.pushOperators(pushGraphicsState(), translate(x, 12), scale(18, 30), drawObject(key), popGraphicsState())
  }
  const rgbRef = flate('DeviceRGB', rgb)
  paint(a, 'RGB', rgbRef, 10)
  paint(b, 'RGBRepeat', rgbRef, 10)
  paint(a, 'Gray', flate('DeviceGray', gray), 40)
  paint(a, 'Masked', flate('DeviceRGB', rgb, true), 70)
  paint(a, 'CMYK', flate('DeviceCMYK', cmyk), 100)
  const jpegBytes = await readFile('e2e/images-engine/corners.jpg')
  if (withJpeg) {
    const shared = await pdf.embedJpg(jpegBytes)
    const separate = await pdf.embedJpg(jpegBytes)
    a.drawImage(shared, { x: 130, y: 12, width: 18, height: 30 })
    a.drawImage(shared, { x: 130, y: 50, width: 18, height: 30 })
    b.drawImage(shared, { x: 40, y: 12, width: 18, height: 30 })
    b.drawImage(separate, { x: 70, y: 12, width: 18, height: 30 })
  }
  return { jpegBytes, file: { name: 'scope.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) } }
}

test('mixed embedded objects keep JPEG identity and explain all out-of-scope images', async ({ page }, testInfo) => {
  const { file, jpegBytes } = await imageScopeFixture(true)
  await writeFile(testInfo.outputPath('mixed.pdf'), file.buffer)
  const requests: string[] = []
  page.on('request', request => requests.push(new URL(request.url()).pathname))
  await page.goto('extract-images/')
  await expect(page.getByText('Only unmasked 8-bit RGB and grayscale JPEG image objects are supported. This does not render page appearance.')).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(file)
  await page.getByRole('button', { name: 'Extract images', exact: true }).click()
  const summary = page.getByRole('status', { name: 'Extraction summary' })
  await expect(summary).toContainText('2 original JPEGs available')
  await expect(summary).toContainText('4 image objects skipped')
  await expect(summary).toContainText('Unsupported PDF image filter: 2')
  await expect(summary).toContainText('Unsupported color space: 1')
  await expect(summary).toContainText(/mask[^:]*: 1/i)
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download scope-original-images\.zip / }).click()
  const download = await dl
  expect(download.suggestedFilename()).toBe('scope-original-images.zip')
  await download.saveAs(testInfo.outputPath('scope-original-images.zip'))
  const zip = new ZipReader(new Uint8ArrayReader(await readFile(testInfo.outputPath('scope-original-images.zip'))))
  try {
    const entries = await zip.getEntries()
    expect(entries.map(entry => entry.filename)).toEqual(['scope-005.jpg', 'scope-006.jpg'])
    for (const entry of entries) {
      if (entry.directory) throw new Error('Expected only image files')
      const bytes = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true, useWebWorkers: false })
      expect(Buffer.from(bytes)).toEqual(jpegBytes)
    }
  } finally { await zip.close() }
  expect(requests.some(url => /mixedEmbeddedImageCandidate|embeddedFlatePng|mixedEmbeddedHarness/.test(url))).toBe(false)
})

test('non-JPEG embedded objects alone never produce a download', async ({ page }, testInfo) => {
  const { file } = await imageScopeFixture(false)
  await writeFile(testInfo.outputPath('non-jpeg.pdf'), file.buffer)
  await page.goto('extract-images/')
  await page.locator('input[type=file]').setInputFiles(file)
  await page.getByRole('button', { name: 'Extract images', exact: true }).click()
  await expect(page.getByText('No supported embedded JPEGs found')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
})


test('explicit mixed mode reviews exact names and independently reopens stored JPEG and decoded PNG files', async ({ page, context }, testInfo) => {
  const { file } = await imageScopeFixture(true)
  const audit = await installPrivacyAudit(page, context, 'extract-images')
  await page.goto('extract-images/')
  const baseline = await audit.snapshot()
  await page.locator('input[type=file]').setInputFiles(file)
  const mode = page.getByRole('checkbox', { name: 'Include decoded PNG image samples (optional)' })
  await expect(mode).not.toBeChecked()
  await mode.check()
  await expect(page.getByText('These are decoded pixels, not original PNG bytes or a page render.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Extract images', exact: true }).click()
  const summary = page.getByRole('status', { name: 'Extraction summary' })
  await expect(summary).toContainText('2 original JPEGs and 2 decoded PNGs available for review')
  await expect(summary).toContainText('2 image objects skipped')
  await expect(summary).toContainText('Unsupported PNG candidate (mask, color space, filter parameters or extra dictionary features): 2')
  const review = page.getByRole('region', { name: 'Mixed image review' })
  await expect(review.locator('li')).toHaveText([/scope-001.png.*Decoded PNG/, /scope-002.png.*Decoded PNG/, /scope-005.jpg.*Original JPEG/, /scope-006.jpg.*Original JPEG/])
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
  const consent = review.getByRole('checkbox')
  await consent.check()
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(5)
  await consent.uncheck()
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
  await consent.check()
  await writeFile(testInfo.outputPath('actual-mixed-source.pdf'), file.buffer)
  const downloads = ['scope-embedded-images.zip','scope-001.png','scope-002.png','scope-005.jpg','scope-006.jpg']
  for (const name of downloads) {
    const pending = page.waitForEvent('download')
    await page.getByRole('button', { name: new RegExp(`^Download ${name.replace('.', '\\.') } `) }).click()
    const download = await pending
    expect(download.suggestedFilename()).toBe(name)
    await download.saveAs(testInfo.outputPath(name))
  }
  execFileSync('python3', ['-B','../scripts/verify-embedded-image-scope.py','--actual-mixed-only',testInfo.outputDir], { stdio: 'pipe', timeout: 10000 })
  const urls = await page.evaluate(() => [...window.privacyAudit.urls])
  expect(urls).toHaveLength(5)
  await consent.uncheck()
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
  expect(await page.evaluate(() => window.privacyAudit.urls.size)).toBe(0)
  // Reconsent does not resurrect any old object URL; the identical verified
  // archive is offered through a fresh connected download anchor.
  await consent.check()
  const retryPending = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download scope-embedded-images\.zip / }).click()
  const retryPath = await (await retryPending).path()
  expect(await readFile(retryPath!)).toEqual(await readFile(testInfo.outputPath('scope-embedded-images.zip')))
  const fresh = await page.evaluate(() => [...window.privacyAudit.urls])
  expect(fresh).toHaveLength(1)
  expect(urls).not.toContain(fresh[0])
  await audit.assertPrivate(baseline)
  await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await audit.assertClean()
  await audit.assertPrivate(baseline)
  await expect(mode).not.toBeChecked()
})

for (const lifecycle of ['Cancel', 'pagehide', 'pageshow'] as const) test(`mixed mode ${lifecycle} releases the active PNG reader and cannot offer stale output`, async ({ page, context }) => {
  const { file } = await imageScopeFixture(false)
  await page.addInitScript(() => {
    const real = DecompressionStream
    Object.assign(window, { restoreMixedDecoder: () => { window.DecompressionStream = real } })
    window.DecompressionStream = class extends real {
      constructor(format: CompressionFormat) {
        super(format)
        const reader = this.readable.getReader()
        let cancelled = false
        Object.defineProperty(this, 'readable', { value: new ReadableStream({
          async pull() {
            await new Promise<void>(resolve => Object.assign(window, { releaseMixedRead: resolve }))
            if (!cancelled) await reader.read()
          },
          async cancel() {
            cancelled = true
            await reader.cancel()
            reader.releaseLock()
            Object.assign(window, { mixedReaderCancelled: true })
          },
        }) })
      }
    }
  })
  const audit = await installPrivacyAudit(page, context, 'extract-images')
  await page.goto('extract-images/')
  const baseline = await audit.snapshot()
  await page.locator('input[type=file]').setInputFiles(file)
  await page.getByRole('checkbox', { name: 'Include decoded PNG image samples (optional)' }).check()
  await page.getByRole('button', { name: 'Extract images', exact: true }).click()
  await page.waitForFunction(() => 'releaseMixedRead' in window)
  if (lifecycle === 'Cancel') {
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Cancelled' })).toBeVisible()
  } else {
    const immediate = await dispatchMixedLifecycle(page, lifecycle)
    expect(immediate).toEqual({ urls: 0, checked: 0, files: 0, picked: 0, downloads: 0, processing: 0 })
  }
  await page.waitForFunction(() => 'mixedReaderCancelled' in window)
  await page.evaluate(() => (window as unknown as {releaseMixedRead(): void}).releaseMixedRead())
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
  if (lifecycle === 'Cancel') await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await audit.assertClean()
  await audit.assertPrivate(baseline)
  const mode = page.getByRole('checkbox', { name: 'Include decoded PNG image samples (optional)' })
  await expect(mode).not.toBeChecked()
  await page.evaluate(() => (window as unknown as {restoreMixedDecoder(): void}).restoreMixedDecoder())
  await page.locator('input[type=file]').setInputFiles(file)
  await mode.check()
  await page.getByRole('button', { name: 'Extract images', exact: true }).click()
  await expect(page.getByRole('status', { name: 'Extraction summary' })).toContainText('0 original JPEGs and 2 decoded PNGs available for review')
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
  await page.getByRole('region', { name: 'Mixed image review' }).getByRole('checkbox').check()
  const retry = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download scope-embedded-images\.zip / }).click()
  expect((await retry).suggestedFilename()).toBe('scope-embedded-images.zip')
  await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await audit.assertClean()
  await audit.assertPrivate(baseline)
})


test('mixed candidate limit refuses all outputs then JPEG-only retries on the same input', async ({ page }) => {
  const pdf = await PDFDocument.create(), sheet = pdf.addPage()
  const jpeg = await pdf.embedJpg(await readFile('e2e/images-engine/corners.jpg'))
  sheet.drawImage(jpeg, { width: 10, height: 10 })
  for (let i = 0; i < 64; i++) {
    sheet.node.newXObject('Sample', pdf.context.register(pdf.context.flateStream(Uint8Array.from([0,47,143,251]), {
      Type: 'XObject', Subtype: 'Image', ColorSpace: 'DeviceGray', Width: 2, Height: 2, BitsPerComponent: 8,
    })))
  }
  await page.goto('extract-images/')
  const mode = page.getByRole('checkbox', { name: 'Include decoded PNG image samples (optional)' })
  await mode.check()
  await page.locator('input[type=file]').setInputFiles({ name: 'bounded.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) })
  await expect(mode).toBeChecked()
  await page.getByRole('button', { name: 'Extract images', exact: true }).click()
  await expect(page.getByText('The mixed image extraction exceeds its limits. Try a smaller PDF or JPEG-only mode.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
  await page.getByRole('button', { name: 'Review settings', exact: true }).click()
  await mode.uncheck()
  await page.getByRole('button', { name: 'Extract images', exact: true }).click()
  await expect(page.getByRole('status', { name: 'Extraction summary' })).toContainText('1 original JPEGs available for download. 64 image objects skipped.')
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(2)
})


// Synthetic lifecycle events exercise exact event-handler behavior without a
// physical browser's back/forward-cache admission claim.
async function dispatchMixedLifecycle(page: import('@playwright/test').Page, event: 'pagehide' | 'pageshow') {
  return page.evaluate(kind => {
    window.dispatchEvent(new PageTransitionEvent(kind, { persisted: true }))
    const workspace = document.querySelector('.tool-screen')!
    const pickers = [...workspace.querySelectorAll<HTMLInputElement>('input[type=file]')]
    return { urls: window.privacyAudit.urls.size, checked: workspace.querySelectorAll('input[type=checkbox]:checked').length,
      files: workspace.querySelectorAll('.file-row').length, picked: pickers.reduce((count, picker) => count + (picker.files?.length ?? 0), 0),
      downloads: workspace.querySelectorAll('button[aria-label^="Download "]').length,
      processing: workspace.querySelectorAll('[role=progressbar]').length }
  }, event)
}

for (const lifecycle of ['pagehide', 'pageshow'] as const) test(`mixed ready ${lifecycle} clears reviewed output and URLs synchronously, then allows a fresh review`, async ({ page, context }) => {
  const { file } = await imageScopeFixture(true)
  const audit = await installPrivacyAudit(page, context, 'extract-images')
  await page.goto('extract-images/')
  const baseline = await audit.snapshot()
  const mode = page.getByRole('checkbox', { name: 'Include decoded PNG image samples (optional)' })
  const run = async () => {
    await page.locator('input[type=file]').setInputFiles(file)
    await mode.check()
    await page.getByRole('button', { name: 'Extract images', exact: true }).click()
    const review = page.getByRole('region', { name: 'Mixed image review' })
    await expect(review).toBeVisible()
    await expect(review.getByRole('checkbox')).not.toBeChecked()
    await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
    await review.getByRole('checkbox').check()
    const pending = page.waitForEvent('download')
    await page.getByRole('button', { name: /^Download scope-embedded-images\.zip / }).click()
    return await readFile((await (await pending).path())!)
  }
  const first = await run()
  const before = await page.evaluate(() => [...window.privacyAudit.urls])
  expect(before).toHaveLength(1)
  const immediate = await dispatchMixedLifecycle(page, lifecycle)
  expect(immediate).toEqual({ urls: 0, checked: 0, files: 0, picked: 0, downloads: 0, processing: 0 })
  await audit.assertClean()
  await audit.assertPrivate(baseline)
  await expect(mode).not.toBeChecked()
  expect(await run()).toEqual(first)
  const after = await page.evaluate(() => [...window.privacyAudit.urls])
  expect(after).toHaveLength(1)
  expect(before).not.toContain(after[0])
  await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await audit.assertClean()
  await audit.assertPrivate(baseline)
})
