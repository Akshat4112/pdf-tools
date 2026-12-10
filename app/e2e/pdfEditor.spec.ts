import { test, expect } from '@playwright/test'
import { PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { capturePdfDownloadClick, lastPdfDownloadClick } from './helpers/pdfDownloadClick'
import { installPrivacyAudit } from './helpers/privacyAudit'

async function source(annotated = false) {
  const d = await PDFDocument.create()
  const rotated = d.addPage([270, 320]); d.addPage([270, 320])
  rotated.setCropBox(30, 50, 180, 240); rotated.setRotation(degrees(90))
  rotated.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
  rotated.drawText('Existing original text', { x: 45, y: 145, size: 12 })
  if (annotated) d.getForm().createTextField('existing').addToPage(rotated, { x: 60, y: 120, width: 70, height: 30 })
  return Buffer.from(await d.save())
}

for (const mode of ['native download', 'actual download-click blob'] as const) test(`editor preserves rotated originals and exports genuinely reviewed added text, images and marks (${mode})`, async ({ page, context }) => {
  test.setTimeout(60_000)
  const audit = await installPrivacyAudit(page, context, 'edit-pdf')
  if (mode === 'actual download-click blob') await capturePdfDownloadClick(page)
  await page.goto('edit-pdf/')
  const baseline = await audit.snapshot()
  const original = await source()
  await page.locator('input[accept*="application/pdf"]').setInputFiles({ name: 'local-original.pdf', mimeType: 'application/pdf', buffer: original })
  await expect(page.getByRole('note')).toContainText('not saved as editable annotations')
  const preview = page.getByRole('region', { name: 'Page preview', exact: true })
  await expect(preview.getByText('Page preview ready.', { exact: true })).toBeVisible()
  const content = page.getByRole('group', { name: 'Add content', exact: true })
  await expect(content.getByRole('heading', { name: 'Add content', exact: true })).toBeVisible()
  await content.getByLabel('Add text', { exact: true }).fill('Added heading')
  const addText = content.getByRole('button', { name: 'Add text box', exact: true })
  await addText.focus()
  await page.keyboard.press('Enter')
  const items = page.getByRole('region', { name: 'Edit items', exact: true })
  await expect(items.getByRole('button', {name:'Text box 1, page 1'})).toHaveAttribute('aria-pressed', 'true')
  await items.getByLabel('Left (pt)', { exact: true }).fill('72')
  await items.getByLabel('Top (pt)', { exact: true }).fill('36')
  await items.getByRole('button', {name:'Apply item settings'}).click()
  await page.getByLabel('Preview zoom').selectOption('1.25')
  await expect(preview.getByText('Page preview ready.', { exact: true })).toBeVisible()
  await expect(items.getByLabel('Left (pt)', { exact: true })).toHaveValue('72')
  await page.getByRole('button', {name:'Add rectangle'}).click()
  const rectangle = items.getByRole('button', {name:'Rectangle 2, page 1'})
  await expect(rectangle).toBeVisible()
  await rectangle.focus()
  await page.keyboard.press('Enter')
  await expect(rectangle).toHaveAttribute('aria-pressed', 'true')
  const remove = items.getByRole('button', {name:'Remove selected item'})
  await remove.focus()
  await page.keyboard.press('Enter')
  await expect(rectangle).toHaveCount(0)
  await page.getByRole('button', {name:'Undo', exact:true}).click()
  await expect(rectangle).toBeVisible()
  await page.getByRole('button', {name:'Undo', exact:true}).click()
  await expect(items.getByRole('button', {name:'Rectangle 2, page 1'})).toHaveCount(0)
  await page.getByRole('button', {name:'Redo', exact:true}).click()
  await expect(items.getByRole('button', {name:'Rectangle 2, page 1'})).toBeVisible()
  await page.getByRole('button', {name:'Add arrow'}).click()
  await items.getByRole('button', {name:'Send backward'}).click()
  await content.getByLabel('Add image (JPG/PNG)', { exact:true }).setInputFiles('../fixtures/images/F-013-diagram.png')
  await expect(items.getByRole('button', {name:/^Image \d, page 1$/})).toBeVisible()
  await page.getByRole('combobox', {name:'Preview page',exact:true}).selectOption('2')
  await expect(preview.getByText('Page preview ready.', { exact: true })).toBeVisible()
  await page.getByRole('button', {name:'Add highlight'}).click()
  await expect(items.getByRole('button', {name:/Highlight .*page 2/})).toBeVisible()
  await page.getByRole('button', { name:'Review edited PDF', exact:true }).click()
  const results = page.getByRole('region', { name: 'Results', exact: true })
  await expect(results.getByText('Page preview ready.', { exact: true })).toBeVisible()
  const downloadButton = results.getByRole('button', {name:'Download edited PDF',exact:true})
  const dir = await mkdtemp(join(tmpdir(),'editor-evidence-'))
  try {
    const file = join(dir,'edited.pdf'), originalFile = join(dir, 'original.pdf')
    await writeFile(originalFile, original)
    if (mode === 'native download') {
      const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()])
      await download.saveAs(file)
      expect(download.suggestedFilename()).toBe('local-original-edited.pdf')
    } else {
      await downloadButton.click()
      const clicked = await lastPdfDownloadClick(page)
      expect(clicked.name).toBe('local-original-edited.pdf')
      await writeFile(file, Uint8Array.from(clicked.bytes))
    }
    execFileSync('qpdf',['--check',file],{stdio:'pipe'})
    execFileSync('python3',['-c',`import pymupdf, sys
d, original = [pymupdf.open(x) for x in sys.argv[1:]]
assert len(d) == 2 and d[0].rotation == 90
assert tuple(d[0].rect) == (0,0,480,360)
for a, b in zip(d, original, strict=True):
    assert (a.rect, a.cropbox, a.mediabox, a.rotation) == (b.rect, b.cropbox, b.mediabox, b.rotation)
    assert not list(a.annots() or [])
assert 'Existing original text' in d[0].get_text()
assert 'Added heading' in d[0].get_text()
assert 'Added heading' not in original[0].get_text()
assert d[0].get_images() and len(d[0].get_drawings()) >= 2
assert len(d[1].get_drawings()) >= 1
`,file,originalFile],{stdio:'pipe'})
  } finally { await rm(dir,{recursive:true,force:true}) }
  await audit.assertPrivate(baseline)
  await results.getByRole('button',{name:'Start over',exact:true}).click()
  await expect(page.getByRole('region',{name:'Page preview',exact:true})).toHaveCount(0)
  await audit.assertClean()
})

test('in-app exit warns before losing unsaved artwork', async ({page}) => {
  await page.goto('edit-pdf/')
  await page.locator('input[type=file]').setInputFiles({name:'local-original.pdf',mimeType:'application/pdf',buffer:await source()})
  await page.getByRole('button',{name:'Add rectangle',exact:true}).click()
  let message = ''
  page.once('dialog', async d => { message=d.message();await d.dismiss() })
  await page.getByRole('button',{name:'Back to all tools',exact:true}).click()
  await expect(page.getByRole('region',{name:'Edit items',exact:true})).toBeVisible()
  expect(message).toContain('without downloading')
  page.once('dialog', async d => { await d.accept() })
  await page.getByRole('button',{name:'Back to all tools',exact:true}).click()
  await expect(page.getByRole('region',{name:'Tool catalog',exact:true})).toBeVisible()
})

test('editor refuses existing interactive annotations without an output button', async ({page}) => {
  await page.goto('edit-pdf/')
  await page.locator('input[type=file]').setInputFiles({name:'synthetic-annotations.pdf',mimeType:'application/pdf',buffer:await source(true)})
  await expect(page.getByRole('alert')).toContainText('existing annotations or form controls')
  await expect(page.getByRole('button',{name:'Review edited PDF',exact:true})).toHaveCount(0)
})

test('freehand input accepts mouse or touchscreen and the visible stroke can be undone', async ({page},testInfo) => {
  await page.goto('edit-pdf/')
  await page.locator('input[type=file]').setInputFiles({name:'synthetic-drawing.pdf',mimeType:'application/pdf',buffer:await source()})
  await page.getByRole('button',{name:'Draw freehand',exact:true}).click()
  const overlay = page.locator('.editor-overlay')
  await expect(overlay).toBeVisible()
  await overlay.scrollIntoViewIfNeeded()
  const box = (await overlay.boundingBox())!
  const points = [0,.03,.06,.10,.15].map(n=>({x:box.x+(0.35+n)*box.width,y:box.y+(0.40+n*.8)*box.height}))
  if (testInfo.project.use.hasTouch) {
    const client = await page.context().newCDPSession(page)
    try {
      await client.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[points[0]]})
      for (const point of points.slice(1)) await client.send('Input.dispatchTouchEvent', {type:'touchMove',touchPoints:[point]})
      await client.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]})
    } finally { await client.detach() }
  } else {
    await page.mouse.move(points[0].x,points[0].y)
    await page.mouse.down()
    for (const point of points.slice(1)) await page.mouse.move(point.x,point.y)
    await page.mouse.up()
  }
  const item = page.getByRole('button',{name:'Freehand stroke 1, page 1'})
  await expect(item).toHaveAttribute('aria-pressed','true')
  await page.getByRole('button',{name:'Undo',exact:true}).click()
  await expect(item).toHaveCount(0)
})

test('review waits for a pending image and the downloaded copy contains it', async ({page}) => {
  await capturePdfDownloadClick(page)
  await page.addInitScript(() => {
    const read = File.prototype.arrayBuffer
    const gate: { release?: () => void } = {}
    Object.assign(window, { editorImageGate: gate })
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'F-013-diagram.png') await new Promise<void>(resolve => { gate.release = resolve })
      return read.call(this)
    }
  })
  await page.goto('edit-pdf/')
  await page.locator('input[accept*="application/pdf"]').setInputFiles({
    name:'synthetic-image-read.pdf',mimeType:'application/pdf',buffer:await source(),
  })
  await page.getByRole('button',{name:'Add rectangle',exact:true}).click()
  const review = page.getByRole('button',{name:'Review edited PDF',exact:true})
  await expect(review).toBeEnabled()
  await page.getByLabel('Add image (JPG/PNG)',{exact:true}).setInputFiles('../fixtures/images/F-013-diagram.png')
  await expect.poll(() => page.evaluate(() => Boolean((window as unknown as {editorImageGate: {release?: () => void}}).editorImageGate.release))).toBe(true)
  await expect(review).toBeDisabled({timeout:2000})
  await page.evaluate(() => (window as unknown as {editorImageGate: {release: () => void}}).editorImageGate.release())
  await expect(page.getByRole('button',{name:'Image 2, page 1',exact:true})).toBeVisible()
  await review.click()
  await page.getByRole('button',{name:'Download edited PDF',exact:true}).click()
  const out = await lastPdfDownloadClick(page)
  const dir = await mkdtemp(join(tmpdir(),'editor-waiting-image-'))
  try {
    const file = join(dir,'output.pdf')
    await writeFile(file,Uint8Array.from(out.bytes))
    execFileSync('qpdf',['--check',file],{stdio:'pipe'})
    execFileSync('python3',['-c','import pymupdf,sys; d=pymupdf.open(sys.argv[1]); assert len(d[0].get_image_info()) == 1 and not d[1].get_image_info()',file],{stdio:'pipe'})
  } finally { await rm(dir,{recursive:true,force:true}) }
  await page.getByRole('button',{name:'Back to edits',exact:true}).click()
  await page.getByRole('button',{name:'Back to all tools',exact:true}).click()
  await expect(page.getByRole('region',{name:'Tool catalog',exact:true})).toBeVisible()
})
