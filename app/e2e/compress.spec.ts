import { test, expect, type Page } from '@playwright/test'
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, degrees, rgb } from 'pdf-lib'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { rewriteSafetyFixture } from '../src/__tests__/sharedRewriteGateFixtures'

async function source(form = false) {
  const d = await PDFDocument.create()
  const font = await d.embedFont(StandardFonts.Helvetica)
  d.setTitle('Synthetic Compression QA fixture')
  for (let i = 0; i < 2; i++) {
    const p = d.addPage([300, 400])
    p.drawText(`CMP-TEST-PAGE-${i + 1}`, { font, size: 18, x: 45, y: 250 })
    p.drawRectangle({ x: 50, y: 110, width: 140, height: 85, color: i === 0 ? rgb(0.9,0.2,0.2) : rgb(0.2,0.2,0.9) })
    const data = new TextEncoder().encode('q Q\n'.repeat(30_000))
    p.node.addContentStream(d.context.register(PDFRawStream.of(d.context.obj({ Length: data.length }), data)))
    if (i === 1) { p.setRotation(degrees(90)); p.setCropBox(17, 18, 245, 330) }
  }
  if (form) {
    const field = d.getForm().createTextField('test-field')
    field.addToPage(d.getPage(0), { x: 32, y: 24, width: 150, height: 24 })
    field.setText('Preserve field value')
  }
  return Buffer.from(await d.save({ useObjectStreams: false }))
}

async function pick(page: Page, bytes: Buffer) {
  await page.locator('input[type=file]').setInputFiles({ name: 'SYNTHETIC-COMP.pdf', mimeType: 'application/pdf', buffer: bytes })
}

async function download(page: Page, name: string) {
  const dir = await mkdtemp(join(tmpdir(), 'compress-pdf-output-'))
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name, exact: true }).click()
  const receipt = await pending
  const path = join(dir, receipt.suggestedFilename())
  await receipt.saveAs(path)
  return { dir, path }
}

function screenshotIndependent(before: string, after: string, raster: boolean) {
  execFileSync('qpdf', ['--check', after], { stdio: 'pipe' })
  execFileSync('python3', ['-c', `
import pymupdf, sys
a, b = [pymupdf.open(x) for x in sys.argv[1:3]]
assert not b.is_repaired
assert len(a) == len(b) == 2
assert [tuple(p.rect) for p in a] == [tuple(p.rect) for p in b]
assert [p.rotation for p in a] == [0,90]
raster = sys.argv[3] == 'yes'
if not raster:
    assert [p.rotation for p in b] == [0,90]
    assert [tuple(p.cropbox) for p in a] == [tuple(p.cropbox) for p in b]
    assert a.metadata['title'] == b.metadata['title'] == 'Synthetic Compression QA fixture'
    assert b[0].first_widget.field_name == 'test-field'
    assert b[0].first_widget.field_value == 'Preserve field value'
else:
    assert [p.rotation for p in b] == [0,0]
    assert not any(p.get_text().strip() for p in b)
    assert all(len(p.get_images(full=True)) == 1 for p in b)
    assert b[0].first_widget is None
for i, (orig, result) in enumerate(zip(a,b)):
    before, after = [p.get_pixmap(annots=False) for p in (orig, result)]
    assert (before.width,before.height) == (after.width,after.height)
    assert len(before.samples) == len(after.samples)
    error = sum(abs(x-y) for x,y in zip(before.samples,after.samples)) / len(before.samples)
    assert error <= (5 if raster else 0), (i,error)
    if not raster:
        assert orig.get_text() == result.get_text()
        assert 'CMP-TEST-PAGE-' + str(i+1) in result.get_text()
`, before, after, raster ? 'yes' : 'no'], { stdio: 'pipe' })
}

test('compress PDF losslessly, previews and verifies the actual downloaded file; repeated run keeps original bytes', async ({ page }) => {
  const input = await source(true)
  await page.goto('compress/')
  await pick(page, input)
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Your smaller PDF is ready' })).toBeVisible()
  await expect(page.getByTestId('compress-original-size')).toContainText(input.length.toLocaleString('en-US') + ' bytes')
  await page.getByRole('button', { name: 'Compare first-page quality' }).click()
  await expect(page.getByRole('img', { name: 'Original: page 1' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Output: page 1' })).toBeVisible()
  const { dir, path } = await download(page, 'Download PDF')
  try {
    const before = join(dir, 'before.pdf')
    await writeFile(before, input)
    screenshotIndependent(before, path, false)
    const output = await readFile(path)
    expect(output.length).toBeLessThan(input.length / 2)
    await expect(page.getByTestId('compress-output-size')).toContainText(output.length.toLocaleString('en-US') + ' bytes')
    await page.getByRole('button', { name: 'Start over', exact: true }).press('Enter')
    await expect(page.getByRole('button', { name: 'Choose files', exact: true })).toBeFocused()
    await pick(page, output)
    await page.getByRole('button', { name: 'Compress PDF', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'No size reduction. Original kept.' })).toBeVisible()
    const original = await download(page, 'Download unchanged original')
    try { expect(await readFile(original.path)).toEqual(output) }
    finally { await rm(original.dir, { recursive: true, force: true }) }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('image-only mode requires agreement, then compares sizes and exports upright image-only pages locally', async ({ page }) => {
  const externallySent: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (request.method() !== 'GET' || request.postData() || !['127.0.0.1', 'localhost'].includes(url.hostname))
      externallySent.push(request.url())
  })
  const input = await source()
  await page.goto('compress/')
  await pick(page, input)
  await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('raster')
  const go = page.getByRole('button', { name: 'Compress PDF', exact: true })
  await expect(go).toBeDisabled()
  await expect(page.getByText('Selectable text, vectors', { exact: false })).toBeVisible()
  await page.getByRole('combobox', { name: 'Resolution', exact: true }).selectOption('150')
  await page.getByRole('combobox', { name: 'JPEG quality', exact: true }).selectOption('0.45')
  await page.getByRole('checkbox', { name: 'I accept an image-only PDF copy' }).check()
  await go.click()
  await expect(page.getByRole('heading', { name: 'Your smaller PDF is ready' })).toBeVisible()
  const { dir, path } = await download(page, 'Download PDF')
  try {
    const before = join(dir, 'before.pdf')
    await writeFile(before, input)
    screenshotIndependent(before, path, true)
    const output = await readFile(path)
    expect(output.length).toBeLessThan(input.length)
    await expect(page.getByTestId('compress-output-size')).toContainText(output.length.toLocaleString('en-US') + ' bytes')
    await page.getByRole('button', { name: 'Adjust settings', exact: true }).press('Enter')
    await expect(page.getByRole('combobox', { name: 'Mode', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('combobox', { name: 'Resolution', exact: true })).toBeFocused()
    await expect(page.getByRole('combobox', { name: 'JPEG quality', exact: true })).toHaveValue('0.45')
    await page.getByRole('button', { name: 'Clear files', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Download PDF', exact: true })).toHaveCount(0)
    expect(externallySent).toEqual([])
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

for (const mode of ['preserve', 'raster'] as const) test(`refuses a structural signature indicator in ${mode} mode`, async ({ page }) => {
  const doc = await PDFDocument.load(await source())
  const signature = doc.context.register(doc.context.obj({ Type: 'Sig', ByteRange: [0, 100, 200, 300] }))
  // Synthetic structural indicator, not a certificate or a valid signature.
  doc.catalog.set(PDFName.of('Perms'), doc.context.obj({ DocMDP: signature }))
  await page.goto('compress/')
  await pick(page, Buffer.from(await doc.save()))
  if (mode === 'raster') {
    await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('raster')
    await page.getByRole('checkbox', { name: 'I accept an image-only PDF copy' }).check()
  }
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText(/signed|signature/)
  await expect(page.getByRole('button', { name: 'Download PDF', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Review settings', exact: true }).press('Enter')
  const modeControl = page.getByRole('combobox', { name: 'Mode', exact: true })
  await expect(modeControl).toBeFocused()
  await expect(modeControl).toHaveValue(mode)
  await expect(page.getByRole('button', { name: 'Download PDF', exact: true })).toHaveCount(0)
})

for (const mode of ['preserve', 'raster'] as const) test(`refuses an unsafe stream boundary and indirect signature field in ${mode} mode`, async ({ page }) => {
  for (const kind of ['visual', 'sigref'] as const) {
    await page.goto('compress/')
    await pick(page, Buffer.from(rewriteSafetyFixture(kind)))
    if (mode === 'raster') {
      await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('raster')
      await page.getByRole('checkbox', { name: 'I accept an image-only PDF copy' }).check()
    }
    await page.getByRole('button', { name: 'Compress PDF', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText(kind === 'visual' ? 'cannot be safely repacked' : 'digital signature indicator')
    await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
  }
})

test('image-only comparison shows input and output after changing quality settings', async ({ page }) => {
  const input = await source()
  await page.goto('compress/')
  await pick(page, input)
  await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('raster')
  await page.getByRole('checkbox', { name: 'I accept an image-only PDF copy' }).check()
  for (const [resolution, quality] of [['96', '0.45'], ['150', '0.85']]) {
    await page.getByRole('combobox', { name: 'Resolution', exact: true }).selectOption(resolution)
    await page.getByRole('combobox', { name: 'JPEG quality', exact: true }).selectOption(quality)
    await page.getByRole('button', { name: 'Compress PDF', exact: true }).click()
    await page.getByRole('button', { name: 'Compare first-page quality' }).click()
    for (const label of ['Original', 'Output']) {
      const preview = page.getByRole('img', { name: label + ': page 1' })
      await expect(preview).toBeVisible()
      // The fixture's first page contains a large red rectangle. A canvas
      // can be visible and report ready even when the page pixels are blank.
      const snapshot = await preview.screenshot()
      const count = Number(execFileSync('python3', ['-c', `
import pymupdf, sys
doc = pymupdf.open(stream=sys.stdin.buffer.read(), filetype='png')
color = doc[0].get_pixmap(colorspace=pymupdf.csRGB, alpha=False).samples
print(sum(r > 165 and g < 95 and b < 95 for r,g,b in zip(color[::3],color[1::3],color[2::3])))
`], { input: snapshot, encoding: 'utf8' }).trim())
      expect.soft(count, `${label} has rendered content at ${resolution} DPI`).toBeGreaterThan(300)
    }
    // Pair each screenshot with the exact bytes downloaded from that same result.
    const { dir, path } = await download(page, 'Download PDF')
    try {
      const before = join(dir, 'before.pdf')
      await writeFile(before, input)
      screenshotIndependent(before, path, true)
      const output = await readFile(path)
      expect(output.length).toBeLessThan(input.length)
      await expect(page.getByTestId('compress-output-size')).toContainText(output.length.toLocaleString('en-US') + ' bytes')
      execFileSync('python3', ['-c', `
import pymupdf, math, sys
doc = pymupdf.open(sys.argv[1])
dpi = int(sys.argv[2])
for page in doc:
    image = page.get_images(full=True)[0]
    assert abs(image[2] - math.ceil(page.rect.width * dpi / 72)) <= 1
    assert abs(image[3] - math.ceil(page.rect.height * dpi / 72)) <= 1
`, path, resolution], { stdio: 'pipe' })
    } finally { await rm(dir, { recursive: true, force: true }) }
    await page.getByRole('button', { name: 'Adjust settings', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Download PDF', exact: true })).toHaveCount(0)
  }
})
