import { test, expect, type Page } from '@playwright/test'
import { PDFArray, PDFDocument, PDFName, PDFNumber, degrees, rgb } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function pdfFixture(annotated = false) {
  const pdf = await PDFDocument.create()
  const rotated = pdf.addPage([300, 220])
  rotated.setMediaBox(-10, -5, 300, 220)
  rotated.setCropBox(20, 30, 200, 100)
  rotated.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
  rotated.setRotation(degrees(90))
  rotated.drawRectangle({ x: 30, y: 40, width: 60, height: 30, color: rgb(0, 0.6, 0) })
  rotated.drawRectangle({ x: 150, y: 90, width: 40, height: 30, color: rgb(0, 0.3, 0.9) })
  rotated.drawRectangle({ x: 1, y: 36, width: 18, height: 50, color: rgb(1, 0, 0) })
  if (annotated) {
    const annotation = pdf.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [45, 50, 60, 65] })
    const array = pdf.context.obj([pdf.context.register(annotation)]) as PDFArray
    rotated.node.set(PDFName.of('Annots'), array)
  }
  const other = pdf.addPage([120, 160])
  other.drawRectangle({ x: 40, y: 35, width: 25, height: 30, color: rgb(0, 0, 0) })
  return Buffer.from(await pdf.save())
}

async function setup(page: Page, source: Buffer) {
  await page.goto('resize-pages/')
  await page.locator('input[type=file]').setInputFiles({ name: 'source.pdf', mimeType: 'application/pdf', buffer: source })
  await expect(page.getByRole('region', { name: 'Page layout settings' })).toBeVisible()
}

async function download(page: Page, source: Buffer, code: string) {
  const dir = await mkdtemp(join(tmpdir(), 'pdf-resize-'))
  try {
    await page.getByRole('button', { name: 'Create PDF', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Results', exact: true })).toBeVisible()
    const promise = page.waitForEvent('download')
    await page.getByRole('button', { name: /^Download / }).click()
    const result = await promise
    expect(result.suggestedFilename()).toBe('source-pages.pdf')
    await writeFile(join(dir, 'source.pdf'), source)
    await result.saveAs(join(dir, 'result.pdf'))
    execFileSync('python3', ['-c', `import pymupdf as fitz, sys
source = fitz.open(sys.argv[1])
result = fitz.open(sys.argv[2])
${code}`, join(dir, 'source.pdf'), join(dir, 'result.pdf')], { stdio: 'pipe' })
  } finally { await rm(dir, { recursive: true, force: true }) }
}

test('margins keep selected rotated content the same physical size without revealing hidden edges', async ({ page }) => {
  const source = await pdfFixture()
  await setup(page, source)
  await page.getByLabel('Operation').selectOption('margins')
  await page.getByLabel('Pages to change').selectOption('selected')
  await page.getByLabel('Page ranges').fill('1')
  for (const [edge, value] of [['Top', '30'], ['Right', '40'], ['Bottom', '20'], ['Left', '10']]) {
    await page.getByLabel(`${edge} margin (pt)`).fill(value)
  }
  await expect(page.getByText('250 × 450 pt · 100% content scale')).toBeVisible()
  await expect(page.getByText('Preview ready', { exact: true })).toBeVisible()
  await download(page, source, `
a, b = source[0].get_pixmap(), result[0].get_pixmap()
assert (a.width, a.height) == (200, 400)
assert (b.width, b.height) == (250, 450), (b.width, b.height)
assert result[0].mediabox == fitz.Rect(0, 0, 250, 450)
assert result[0].rotation == 0
assert result[1].get_pixmap().samples == source[1].get_pixmap().samples
checks = 0
for y in range(3, a.height - 3, 7):
  for x in range(3, a.width - 3, 5):
    assert a.pixel(x,y) == b.pixel(x+10,y+30), (x,y,a.pixel(x,y),b.pixel(x+10,y+30))
    if a.pixel(x,y) != (255,255,255): checks += 1
assert checks > 100
for x,y in [(5,120),(221,120),(45,20),(90,439)]:
  assert b.pixel(x,y) == (255,255,255), (x,y,b.pixel(x,y))
`)
})

test('resize keeps size explicitly or fits the same visible area proportionally', async ({ page }) => {
  const source = await pdfFixture()
  await setup(page, source)
  await page.getByLabel('Pages to change').selectOption('selected')
  await page.getByLabel('Page ranges').fill('1')
  await page.getByLabel('Width (pt)').fill('100')
  await page.getByLabel('Height (pt)').fill('220')
  await page.getByLabel('Content scaling').selectOption('keep')
  await expect(page.getByText(/cannot fit at its current size/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create PDF', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
  await page.getByLabel('Content scaling').selectOption('fit')
  await expect(page.getByText('100 × 220 pt · 50% content scale')).toBeVisible()
  await expect(page.getByText('Preview ready', { exact: true })).toBeVisible()
  await download(page, source, `
a = source[0].get_pixmap(matrix=fitz.Matrix(.5,.5))
b = result[0].get_pixmap()
assert (b.width,b.height) == (100,220)
assert result[0].cropbox == fitz.Rect(0,0,100,220)
assert result[1].get_pixmap().samples == source[1].get_pixmap().samples
for y in range(3,a.height-3,7):
  for x in range(3,a.width-3,5):
    assert a.pixel(x,y) == b.pixel(x,y+10), (x,y,a.pixel(x,y),b.pixel(x,y+10))
`)
})

test('inserts a blank page exactly where previewed and preserves the other pages', async ({ page }) => {
  const source = await pdfFixture()
  await setup(page, source)
  await page.getByLabel('Operation').selectOption('blank')
  await page.getByLabel('Insert position').selectOption('1')
  await page.getByLabel('Width (pt)').fill('110')
  await page.getByLabel('Height (pt)').fill('140')
  await expect(page.getByText('110 × 140 pt · blank')).toBeVisible()
  await expect(page.getByRole('img', { name: 'Planned blank page' })).toBeVisible()
  await download(page, source, `
assert len(result) == 3
assert (result[1].rect.width,result[1].rect.height) == (110,140)
assert result[1].get_contents() == []
assert result[0].get_pixmap().samples == source[0].get_pixmap().samples
assert result[2].get_pixmap().samples == source[1].get_pixmap().samples
`)
})

test('refuses to resize page annotations rather than moving the page underneath them', async ({ page }) => {
  await setup(page, await pdfFixture(true))
  await page.getByRole('button', { name: 'Create PDF', exact: true }).click()
  await expect(page.getByText(/contains annotations, links or form fields/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
})

test('rejects a signature-marked document even when only inserting a blank page', async ({ page }) => {
  const document = await PDFDocument.load(await pdfFixture())
  document.catalog.set(PDFName.of('AcroForm'), document.context.obj({ Fields: [], SigFlags: 1 }))
  await page.goto('resize-pages/')
  await page.locator('input[type=file]').setInputFiles({ name: 'signed.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) })
  await expect(page.getByRole('alert')).toContainText('digital signature indicator')
  await expect(page.getByRole('button', { name: 'Create PDF', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
})
