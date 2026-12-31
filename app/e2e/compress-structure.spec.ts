import { test, expect, type Page } from '@playwright/test'
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, rgb } from 'pdf-lib'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { addSquareMarkup } from './helpers/annotationFixtures'

/** One deliberately compressible, fully synthetic unsigned fixture. */
async function annotatedSource() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const pages = [doc.addPage([300, 400]), doc.addPage([300, 400])]
  for (const [index, page] of pages.entries()) {
    page.drawText('SYNTHETIC PAGE ' + (index + 1), { font, size: 15, x: 30, y: 310 })
    page.drawRectangle({ x: 30, y: 220, width: 120, height: 55, color: rgb(0.8, 0.1, 0.1) })
    const stream = new TextEncoder().encode('q Q\n'.repeat(30_000))
    page.node.addContentStream(doc.context.register(PDFRawStream.of(doc.context.obj({ Length: stream.length }), stream)))
  }
  const link = doc.context.register(doc.context.obj({
    Type: 'Annot', Subtype: 'Link', P: pages[0].ref,
    Rect: [30, 300, 165, 330], Border: [0, 0, 0],
    Dest: [pages[1].ref, PDFName.of('XYZ'), 0, 400, 0],
  }))
  pages[0].node.addAnnot(link)
  addSquareMarkup(doc, 0)
  const widget = doc.getForm().createTextField('synthetic-field')
  widget.addToPage(pages[0], { x: 30, y: 30, width: 140, height: 24 })
  widget.setText('SYNTHETIC VALUE')
  return Buffer.from(await doc.save({ useObjectStreams: false }))
}

async function download(page: Page, directory: string, label: string) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
  const receipt = await pending
  const path = join(directory, label + '.pdf')
  await receipt.saveAs(path)
  return path
}

function independentReadback(source: string, preserve: string, raster: string) {
  for (const path of [preserve, raster]) execFileSync('qpdf', ['--check', path], { stdio: 'pipe' })
  execFileSync('python3', ['-c', `
import pymupdf, sys
a, b, c = [pymupdf.open(path) for path in sys.argv[1:]]
assert not any(doc.is_repaired for doc in (a, b, c))
assert len(a) == len(b) == len(c) == 2
assert [tuple(p.rect) for p in a] == [tuple(p.rect) for p in b] == [tuple(p.rect) for p in c]
def navigation(doc):
    return [(x['kind'], x['page'], tuple(x['from']), tuple(x['to']), x['zoom']) for x in doc[0].get_links()]
def markup(doc):
    return [(x.type[1], tuple(x.rect)) for x in doc[0].annots()]
# First verify that the source fixture actually has the structures under test.
assert len(navigation(a)) == 1 and navigation(a)[0][:2] == (pymupdf.LINK_GOTO, 1)
assert len(markup(a)) == 1 and markup(a)[0][0] == 'Square'
assert a[0].first_widget.field_name == 'synthetic-field'
assert a[0].first_widget.field_value == 'SYNTHETIC VALUE'
assert navigation(b) == navigation(a)
assert markup(b) == markup(a)
assert b[0].first_widget.field_name == 'synthetic-field'
assert b[0].first_widget.field_value == 'SYNTHETIC VALUE'
assert not any(p.get_links() or list(p.annots() or []) or p.first_widget for p in c)
for index, (original, retained, flattened) in enumerate(zip(a,b,c)):
    assert original.get_text() == retained.get_text()
    assert 'SYNTHETIC PAGE ' + str(index+1) in retained.get_text()
    assert original.get_drawings()
    assert retained.get_drawings()
    # Check all pixels, including annotation appearances, in preserve mode.
    assert original.get_pixmap(annots=True).samples == retained.get_pixmap(annots=True).samples
    assert not flattened.get_text().strip() and not flattened.get_drawings()
    assert len(flattened.get_images(full=True)) == 1
    # Lossy mode does not promise that interactive appearances will survive.
    # Check visible source page ink separately from all annotation objects.
    pixels = flattened.get_pixmap(colorspace=pymupdf.csRGB, alpha=False).samples
    assert sum(r > 140 and g < 80 and b < 80 for r,g,b in zip(pixels[::3],pixels[1::3],pixels[2::3])) > 300
`, source, preserve, raster], { stdio: 'pipe' })
}

test('compression preserves navigation and markup objects, or explicitly loses them in the image-only copy', async ({ page }) => {
  const source = await annotatedSource()
  const directory = await mkdtemp(join(tmpdir(), 'compress-structure-output-'))
  const externalRequests: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (request.method() !== 'GET' || request.postData() || !['127.0.0.1', 'localhost'].includes(url.hostname))
      externalRequests.push(request.url())
  })
  try {
    const original = join(directory, 'original.pdf')
    await writeFile(original, source)
    await page.goto('compress/')
    await page.locator('input[type=file]').setInputFiles({ name: 'SYNTHETIC-STRUCTURE.pdf', mimeType: 'application/pdf', buffer: source })
    const go = page.getByRole('button', { name: 'Compress PDF', exact: true })
    await go.click()
    await expect(page.getByRole('heading', { name: 'Your smaller PDF is ready' })).toBeVisible()
    const preserve = await download(page, directory, 'preserve')
    await expect(page.getByTestId('compress-original-size')).toContainText(source.length.toLocaleString('en-US') + ' bytes')
    await expect(page.getByTestId('compress-output-size')).toContainText((await readFile(preserve)).length.toLocaleString('en-US') + ' bytes')
    expect((await readFile(preserve)).length).toBeLessThan(source.length)
    await page.getByRole('button', { name: 'Adjust settings', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Download PDF', exact: true })).toHaveCount(0)
    await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('raster')
    await expect(go).toBeDisabled()
    const warning = page.locator('#compress-raster-loss')
    for (const phrase of ['Selectable text', 'vectors', 'editable forms', 'links', 'bookmarks', 'annotations as objects', 'document metadata', 'digital signatures', 'may not be visible'])
      await expect(warning).toContainText(phrase)
    await page.getByRole('combobox', { name: 'Resolution', exact: true }).selectOption('150')
    await page.getByRole('combobox', { name: 'JPEG quality', exact: true }).selectOption('0.45')
    await page.getByRole('checkbox', { name: 'I accept an image-only PDF copy' }).check()
    await go.click()
    await expect(page.getByRole('heading', { name: 'Your smaller PDF is ready' })).toBeVisible()
    const raster = await download(page, directory, 'raster')
    await expect(page.getByTestId('compress-original-size')).toContainText(source.length.toLocaleString('en-US') + ' bytes')
    const rasterSize = (await readFile(raster)).length
    await expect(page.getByTestId('compress-output-size')).toContainText(rasterSize.toLocaleString('en-US') + ' bytes')
    expect(rasterSize).toBeLessThan(source.length)
    independentReadback(original, preserve, raster)
    expect(await readFile(original)).toEqual(source)
    expect(externalRequests).toEqual([])
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
  } finally { await rm(directory, { recursive: true, force: true }) }
})
