import { test, expect } from '@playwright/test'
import { PDFDocument, drawObject, popGraphicsState, pushGraphicsState, scale, translate } from 'pdf-lib'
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
