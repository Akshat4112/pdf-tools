import { expect, test } from '@playwright/test'
import { PDFDict, PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { installPrivacyAudit } from './helpers/privacyAudit'

async function pdfFixture(signed = false) {
  const doc = await PDFDocument.create()
  for (const [i, angle] of [0, 90, 180, 270, 0].entries()) {
    const page = doc.addPage([270, 340])
    page.setCropBox(20, 30, 200, 270)
    page.setRotation(degrees(angle))
    if (i === 2 || i === 3) page.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
    page.drawText(`ORIGINAL-${i + 1}`, { x: 90, y: 170, size: 12 })
  }
  if (signed) {
    doc.getForm().acroForm.dict.set(PDFName.of('SigFlags'), PDFNumber.of(3))
    doc.catalog.set(PDFName.of('Perms'), PDFDict.withContext(doc.context))
  }
  return Buffer.from(await doc.save())
}

const assertStamp = String.raw`
import fitz, sys
source = fitz.open(sys.argv[1])
result = fitz.open(sys.argv[2])
assert len(result) == len(source) == 5
for i in range(5):
    original, modified = source[i], result[i]
    assert original.rect == modified.rect and original.rotation == modified.rotation
    assert original.get_text() == modified.get_text()
    before = original.get_pixmap()
    after = modified.get_pixmap()
    if i == 4:
        assert before.samples == after.samples
        continue
    w, h = after.width, after.height
    image_w = min((w-36)*0.30,(h-36)*0.30*1.5)
    image_h = image_w/1.5
    x, y = w-18-image_w, 18
    xl, xr, ym = round(x+image_w*0.25),round(x+image_w*0.75),round(y+image_h*0.5)
    red, blue = after.pixel(xl, ym), after.pixel(xr, ym)
    assert red[0] > 232 and all(100 < c < 170 for c in red[1:]), [i,red,blue,modified.rect]
    assert blue[2] > 232 and all(100 < c < 170 for c in blue[:2]), [i,red,blue,modified.rect]
    assert before.pixel(xl, ym) == before.pixel(xr, ym) == (255,255,255)
    transparent_x = round(x+image_w*0.5)
    assert after.pixel(transparent_x, ym) == before.pixel(transparent_x, ym) == (255,255,255)
    assert after.pixel(round(x)-2, ym) == (255,255,255)
    assert after.pixel(round(x+image_w)+2, ym) == (255,255,255)
print('Independent viewport layout, opacity, source text, and unchanged page passed')
`

function shouldVerifyCanvasPixels(browserName: string) {
  if (browserName !== 'webkit' || process.env.PDF_TOOLS_WEBKIT_IMAGE_STAMP_PREVIEW_PROBE === '1') return true
  test.info().annotations.push({ type: 'coverage-gap', description: 'WebKit image-stamp canvas pixels remain an opt-in probe; downloaded PDF still verified.' })
  return false
}

test('image watermark uses the same local verified copy for preview and download', async ({ page, context, browserName }) => {
  const audit = await installPrivacyAudit(page, context, 'watermark')
  await page.goto('watermark/')
  await expect(page.getByRole('heading', { name: 'Text watermark', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Use image watermark', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Image watermark', exact: true })).toBeVisible()
  await expect(page.getByText('The image covers content; it does not redact it.', { exact: false })).toBeVisible()
  const b64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 120; canvas.height = 80
    const c = canvas.getContext('2d')!
    c.fillStyle = '#ff0000'; c.fillRect(0,0,60,80)
    c.fillStyle = '#0000ff'; c.fillRect(60,0,60,80)
    c.clearRect(54,0,12,80)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  const before = await audit.snapshot()
  const source = await pdfFixture()
  await page.locator('input[aria-label="Choose PDF"]').setInputFiles({ name: 'synthetic.pdf', mimeType: 'application/pdf', buffer: source })
  await page.locator('input[aria-label="Choose JPG or PNG"]').setInputFiles({ name: 'synthetic-logo.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') })
  await expect(page.getByLabel('Pages to stamp')).toHaveValue('1-5')
  const prepare = page.getByRole('button', { name: 'Prepare stamped preview' })
  await page.getByLabel('Pages to stamp').fill('6')
  await expect(prepare).toBeDisabled()
  await page.getByLabel('Pages to stamp').fill('4, 1-3, 3')
  await page.getByLabel('Position').selectOption('top-right')
  await page.getByLabel('Size (%)').fill('30')
  await page.getByLabel('Opacity (%)').fill('50')
  await prepare.click()
  await expect(page.getByText('Preview ready')).toBeVisible()
  await expect(page.getByText('Stamped 4 of 5 pages. This page is stamped.')).toBeVisible()
  if (shouldVerifyCanvasPixels(browserName)) {
    // The headless engines need not make their canvas pixels observable in the
    // same tick as the UI status. Wait for the expected rendered color, not a sleep.
    await expect.poll(async () => {
      const color = await page.getByRole('img', { name: 'Modified PDF page preview' }).evaluate(node => {
        const canvas = node as HTMLCanvasElement
        const width = Math.min((200 - 36) * 0.30, (270 - 36) * 0.30 * 1.5)
        const x = Math.round((200 - 18 - width * 0.75) * canvas.width / 200)
        const y = Math.round((18 + width / 3) * canvas.height / 270)
        return Array.from(canvas.getContext('2d')!.getImageData(x, y, 1, 1).data)
      })
      return color[0] > 232 && color[1] > 100 && color[1] < 170
    }, { message: 'preview shows the red stripe at 50% opacity' }).toBe(true)
  }
  await page.getByLabel('Preview page').selectOption('5')
  await expect(page.getByText('Stamped 4 of 5 pages. This page is not stamped.')).toBeVisible()
  await expect(page.getByText('Preview ready')).toBeVisible()
  if (shouldVerifyCanvasPixels(browserName)) {
    // The preview should still paint source text on a page without a stamp.
    await expect.poll(async () => page.getByRole('img', { name: 'Modified PDF page preview' }).evaluate(node => {
      const c = node as HTMLCanvasElement
      const x = Math.floor(67 * c.width / 200), y = Math.floor(116 * c.height / 270)
      const w = Math.ceil(80 * c.width / 200), h = Math.ceil(17 * c.height / 270)
      const data = c.getContext('2d')!.getImageData(x, y, w, h).data
      let ink = 0
      for (let j = 0; j < data.length; j += 4) {
        if (data[j] < 150 && data[j + 1] < 150 && data[j + 2] < 150 && data[j + 3] !== 0) ink++
      }
      return ink
    }), { message: 'unselected preview still paints original text' }).toBeGreaterThan(50)
  }
  const downloadNote = 'This watermark does not redact the content underneath. The image may contain metadata.'
  const result = page.getByRole('region', { name: 'Results', exact: true })
  const downloadButton = result.getByRole('button', { name: /^Download / })
  await expect(result.getByText(downloadNote, { exact: true })).toBeVisible()
  await expect(downloadButton).toHaveAccessibleDescription(downloadNote)
  const waiting = page.waitForEvent('download')
  await downloadButton.click()
  const download = await waiting
  expect(download.suggestedFilename()).toBe('synthetic-image-watermark.pdf')
  const dir = await mkdtemp(join(tmpdir(), 'image-stamp-proof-'))
  try {
    const a=join(dir,'a.pdf'), b=join(dir,'b.pdf')
    await writeFile(a,source)
    await download.saveAs(b)
    expect(execFileSync('python3',['-c',assertStamp,a,b],{encoding:'utf8'})).toContain('Independent viewport layout')
  } finally { await rm(dir,{recursive:true,force:true}) }
  await audit.assertPrivate(before)
  await page.getByRole('button', { name: 'Use text watermark' }).click()
  await expect(page.getByRole('heading', { name: 'Text watermark', exact: true })).toBeVisible()
  await audit.assertClean()
})

test('the image watermark mode refuses PDFs with digital signature indicators', async ({ page }) => {
  await page.goto('watermark/')
  await page.getByRole('button', { name: 'Use image watermark' }).click()
  const source = await pdfFixture(true)
  await page.locator('input[aria-label="Choose PDF"]').setInputFiles({ name: 'signature-indicator.pdf', mimeType: 'application/pdf', buffer: source })
  await expect(page.getByRole('alert')).toContainText('digital signature')
  await expect(page.getByRole('button', { name: 'Prepare stamped preview' })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
})

test('a JPG with EXIF orientation is upright in the downloaded PDF', async ({ page, browserName }) => {
  await page.goto('watermark/')
  await page.getByRole('button', { name: 'Use image watermark' }).click()
  const raw = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 120; canvas.height = 80
    const c = canvas.getContext('2d')!
    c.fillStyle = '#ff0000'; c.fillRect(0,0,60,80)
    c.fillStyle = '#0000ff'; c.fillRect(60,0,60,80)
    return canvas.toDataURL('image/jpeg', 0.98).split(',')[1]
  }), 'base64')
  // Add a standards-compliant big-endian EXIF orientation 6 tag to a synthetic logo.
  const exif = Buffer.from('ffe100224578696600004d4d002a00000008000101120003000000010006000000000000', 'hex')
  const jpeg = Buffer.concat([raw.subarray(0,2), exif, raw.subarray(2)])
  await page.locator('input[aria-label="Choose PDF"]').setInputFiles({ name: 'synthetic.pdf', mimeType: 'application/pdf', buffer: await pdfFixture() })
  await page.locator('input[aria-label="Choose JPG or PNG"]').setInputFiles({ name: 'rotated-logo.jpg', mimeType: 'image/jpeg', buffer: jpeg })
  await expect(page.getByLabel('Pages to stamp')).toHaveValue('1-5')
  await page.getByLabel('Pages to stamp').fill('1')
  await page.getByLabel('Opacity (%)').fill('100')
  await page.getByRole('button', { name: 'Prepare stamped preview' }).click()
  await expect(page.getByText('Preview ready')).toBeVisible()
  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download / }).click()
  const download = await waiting
  expect(download.suggestedFilename()).toBe('synthetic-image-watermark.pdf')
  const dir = await mkdtemp(join(tmpdir(), 'exif-stamp-proof-'))
  try {
    const file = join(dir, 'stamped.pdf')
    await download.saveAs(file)
    execFileSync('python3', ['-c', `
import pymupdf, sys
doc = pymupdf.open(sys.argv[1])
pix = doc[0].get_pixmap()
assert (pix.width, pix.height) == (200, 270)
red, blue = [pix.pixel(100, y) for y in (120, 150)]
assert red[0] > 220 and red[2] < 35, red
assert blue[2] > 220 and blue[0] < 35, blue
`, file], { stdio: 'pipe' })
  } finally { await rm(dir, { recursive: true, force: true }) }
  if (!shouldVerifyCanvasPixels(browserName)) return
  // Orientation 6 turns the two side-by-side colors into two stacked colors.
  await expect.poll(async () => {
    const [red, blue] = await page.getByRole('img', { name: 'Modified PDF page preview' }).evaluate(node => {
      const c = node as HTMLCanvasElement
      const center = c.height / 2
      const offset = (270 - 36) * 0.25 * c.height / 270 / 4
      return [center - offset, center + offset].map(y => Array.from(c.getContext('2d')!.getImageData(Math.round(c.width / 2), Math.round(y), 1, 1).data))
    })
    return red[0] > 220 && red[2] < 35 && blue[2] > 220 && blue[0] < 35
  }, { message: 'EXIF orientation 6 displays red over blue in the preview' }).toBe(true)
})
