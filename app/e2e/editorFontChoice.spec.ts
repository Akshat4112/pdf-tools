import { test, expect, type Locator } from '@playwright/test'
import { PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installPrivacyAudit } from './helpers/privacyAudit'

async function place(items: Locator, x: number, y: number, width: number, height: number) {
  for (const [label, value] of [['Left (pt)', x], ['Top (pt)', y], ['Width (pt)', width], ['Height (pt)', height]] as const) {
    await items.getByLabel(label, { exact: true }).fill(String(value))
  }
}

test('PT-EDIT-002: both bounded embedded font faces and images round-trip at intended positions', async ({ page, context }) => {
  test.setTimeout(60_000)
  const audit = await installPrivacyAudit(page, context, 'edit-pdf')
  const original = await PDFDocument.create()
  original.addPage([300, 400]).drawText('Original anchor', { x: 30, y: 375, size: 10 })
  const rotated = original.addPage([270, 320])
  rotated.setCropBox(30, 50, 180, 240); rotated.setRotation(degrees(90))
  rotated.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
  rotated.drawText('Untouched control', { x: 45, y: 145, size: 12 })
  const bytes = Buffer.from(await original.save())
  await page.goto('edit-pdf/')
  const baseline = await audit.snapshot()
  await page.setViewportSize({ width: 320, height: 844 })
  await page.locator('input[accept*="application/pdf"]').setInputFiles({ name: 'font-synthetic.pdf', mimeType: 'application/pdf', buffer: bytes })
  await expect(page.getByText('Page preview ready.', { exact: true })).toBeVisible()
  const content = page.getByRole('group', { name: 'Add content', exact: true })
  await expect(content).toContainText('uploaded fonts are not supported')
  const items = page.getByRole('region', { name: 'Edit items', exact: true })
  const font = items.getByRole('combobox', { name: 'Font', exact: true })
  const submit = items.getByRole('button', { name: 'Apply item settings' })
  await content.getByLabel('Add text', { exact: true }).fill('Regular café — Straße')
  await content.getByRole('button', { name: 'Add text box' }).press('Enter')
  await expect(font).toHaveValue('regular')
  await expect(font.locator('option')).toHaveText(['PDF Tools Sans Regular', 'PDF Tools Sans Bold'])
  await place(items, 40, 50, 165, 90)
  await items.getByLabel('Text size (pt)', { exact: true }).fill('17')
  await submit.click()
  await content.getByLabel('Add text', { exact: true }).fill('Bold café — Straße')
  await content.getByRole('button', { name: 'Add text box' }).press('Enter')
  await place(items, 40, 155, 165, 90)
  await items.getByLabel('Text size (pt)', { exact: true }).fill('17')
  await font.selectOption('bold')
  await submit.click()
  await expect(font).toHaveValue('bold')
  expect(await font.evaluate(element => {
    const r = element.getBoundingClientRect()
    return r.left >= 0 && r.right <= innerWidth && r.height >= 44
  })).toBe(true)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await items.getByRole('button', { name: 'Text box 2, page 1' }).click()
  await expect(font).toHaveValue('regular')
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await items.getByRole('button', { name: 'Text box 2, page 1' }).click()
  await expect(font).toHaveValue('bold')
  await content.getByLabel('Add image (JPG/PNG)', { exact: true }).setInputFiles('../fixtures/images/F-013-diagram.png')
  await expect(items.getByRole('button', { name: 'Image 3, page 1' })).toBeVisible()
  await place(items, 45, 260, 150, 100)
  await submit.click()
  expect(audit.requests.some(url => url.includes('editorBoldFont'))).toBe(false)
  const review = page.getByRole('button', { name: 'Review edited PDF', exact: true })
  await review.click()
  const results = page.getByRole('region', { name: 'Results', exact: true })
  await expect(results.getByText('Page preview ready.', { exact: true })).toBeVisible()
  expect(audit.requests.some(url => url.includes('editorBoldFont'))).toBe(true)
  const dir = await mkdtemp(join(tmpdir(), 'editor-font-proof-'))
  try {
    const input = join(dir, 'original.pdf'), output = join(dir, 'edited.pdf')
    await writeFile(input, bytes)
    const [download] = await Promise.all([page.waitForEvent('download'), results.getByRole('button', { name: 'Download edited PDF', exact: true }).click()])
    await download.saveAs(output)
    expect(download.suggestedFilename()).toBe('font-synthetic-edited.pdf')
    if (process.env.PDF_EDITOR_FONT_PROOF_DIR) await download.saveAs(join(process.env.PDF_EDITOR_FONT_PROOF_DIR, 'font-edited.pdf'))
    // An independent PDF reader checks distinct embedded programs and Unicode,
    // exact source page geometry and bounded text/image locations.
    execFileSync('python3', ['-c', `import pymupdf,sys
d,original = map(pymupdf.open,sys.argv[1:])
assert len(d)==len(original)==2
for actual,wanted in zip(d,original,strict=True):
    assert (actual.rect,actual.cropbox,actual.mediabox,actual.rotation)==(wanted.rect,wanted.cropbox,wanted.mediabox,wanted.rotation)
    assert not list(actual.annots() or [])
page=d[0]
assert 'Original anchor' in page.get_text()
spans=[s for b in page.get_text('dict')['blocks'] if b['type']==0 for l in b['lines'] for s in l['spans']]
for tag,bounds in [('Regular',(40,50,205,140)),('Bold',(40,155,205,245))]:
    group=[s for s in spans if 'PDFToolsSans-'+tag in s['font']]
    assert group, (tag,spans)
    assert ' '.join(s['text'] for s in group)=='%s café — Straße'%tag,group
    for s in group:
        assert bounds[0]-1<=s['bbox'][0] and bounds[1]-1<=s['bbox'][1] and s['bbox'][2]<=bounds[2]+1 and s['bbox'][3]<=bounds[3]+1,s
    matching={f[0] for f in page.get_fonts(full=True) if 'PDFToolsSans-'+tag in f[3]}
    assert len(matching)==1,matching
    font=d.extract_font(next(iter(matching)))
    assert len(font[3])>100 and font[1]=='ttf',font[:3]
images=page.get_image_info()
assert len(images)==1,images
x0,y0,x1,y1=images[0]['bbox']
assert 44.9<=x0<x1<=195.1 and 259.9<=y0<y1<=360.1,images
assert d[1].get_pixmap().samples==original[1].get_pixmap().samples
assert d[1].get_text()==original[1].get_text()
`, output, input], { stdio: 'pipe' })
  } finally { await rm(dir, { recursive: true, force: true }) }
  await audit.assertPrivate(baseline)
  await results.getByRole('button', { name: 'Start over', exact: true }).click()
  await audit.assertClean()
})

test('PT-EDIT-002: bold refuses unsupported scripts without changing the existing draft', async ({ page }) => {
  const d = await PDFDocument.create()
  d.addPage([300,400])
  await page.goto('edit-pdf/')
  await page.locator('input[accept*="application/pdf"]').setInputFiles({ name: 'font-synthetic-unsupported.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await d.save()) })
  const content = page.getByRole('group', { name: 'Add content', exact: true })
  await content.getByLabel('Add text', { exact: true }).fill('नमस्ते')
  await content.getByRole('button', { name: 'Add text box' }).click()
  const items = page.getByRole('region', { name: 'Edit items', exact: true })
  await items.getByRole('combobox', { name: 'Font', exact: true }).selectOption('bold')
  await items.getByRole('button', { name: 'Apply item settings' }).click()
  const review = page.getByRole('button', { name: 'Review edited PDF', exact: true })
  await review.click()
  await expect(page.getByRole('alert')).toContainText('Some characters are not supported by this editor’s bundled font.')
  await expect(page.getByRole('button', { name: 'Download edited PDF', exact: true })).toHaveCount(0)
  await expect(items.getByRole('textbox', { name: 'Text content', exact: true })).toHaveValue('नमस्ते')
  await expect(items.getByRole('combobox', { name: 'Font', exact: true })).toHaveValue('bold')
  await items.getByRole('textbox', { name: 'Text content', exact: true }).fill('Gültiger Text')
  await items.getByRole('button', { name: 'Apply item settings' }).click()
  await review.click()
  const results = page.getByRole('region', { name: 'Results', exact: true })
  await expect(results.getByText('Page preview ready.', { exact: true })).toBeVisible()
  await expect(results.getByRole('button', { name: 'Download edited PDF', exact: true })).toBeEnabled()
})
