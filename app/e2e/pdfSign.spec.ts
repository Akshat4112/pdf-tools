import { test, expect } from '@playwright/test'
import { PDFDict, PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { capturePdfDownloadClick, lastPdfDownloadClick } from './helpers/pdfDownloadClick'
import { installPrivacyAudit } from './helpers/privacyAudit'

test('creates typed and uploaded visual marks, reviews both pages, verifies the offered download and clears the session', async ({ context, page }) => {
  test.setTimeout(60_000)
  const audit = await installPrivacyAudit(page, context, 'sign-pdf')
  await capturePdfDownloadClick(page)
  await page.goto('sign-pdf/')
  const baseline = await audit.snapshot()
  const original = await PDFDocument.create()
  original.setTitle('Synthetic signing source'); original.setAuthor('Fixture author')
  for (let i=0; i<2; i++) original.addPage([300,400]).drawText('Original page ' + (i+1), { x: 25, y: 170 })
  original.getPage(1).setCropBox(15, 20, 270, 350)
  original.getPage(1).setRotation(degrees(90))
  const originalBytes = await original.save()
  const file = page.locator('input[accept*="application/pdf"]')
  await file.setInputFiles({ name: 'test-unsigned.pdf', mimeType:'application/pdf', buffer: Buffer.from(originalBytes) })
  const add = page.getByRole('button', { name:'Add visual signature', exact:true })
  const preview = page.getByRole('button', { name:'Create preview', exact:true })
  const use = page.getByRole('button', { name:'Use visual signature', exact:true })
  await add.click()
  await page.getByRole('textbox', { name:'Signature text', exact:true }).fill('Test Signer One')
  await page.getByLabel('Initials (optional)',{exact:true}).fill('TS')
  await page.getByLabel('Date (optional)',{exact:true}).fill('2026-12-07')
  await preview.click()
  await expect(page.getByRole('img', {name:'Preview of your visual signature'})).toBeVisible()
  await use.click()
  await expect(add).toBeFocused()
  await expect(page.getByRole('button',{name:'Visual signature 1, page 1',exact:true})).toBeVisible()
  await page.getByRole('combobox',{name:'Preview page',exact:true}).selectOption('2')
  await add.click()
  await page.getByRole('radio',{name:'Upload image'}).check()
  await page.getByLabel('Signature image',{exact:true}).setInputFiles('../fixtures/images/F-013-diagram.png')
  await preview.click(); await use.click()
  await expect(page.getByRole('button',{name:'Visual signature 2, page 2',exact:true})).toBeVisible()
  await page.getByLabel('Left (pt)',{exact:true}).fill('75')
  await page.getByRole('button',{name:'Apply item settings',exact:true}).click()
  await page.getByRole('button',{name:'Review signed copy',exact:true}).click()
  const download = page.getByRole('button',{name:'Download visually signed PDF',exact:true})
  await expect(download).toBeEnabled()
  await page.getByRole('combobox',{name:'Review page',exact:true}).selectOption('1')
  await expect(download).toBeEnabled()
  await download.click()
  const result = await lastPdfDownloadClick(page)
  expect(result.name).toBe('test-unsigned-visually-signed.pdf')
  const dir = await mkdtemp(join(tmpdir(),'visual-sign-evidence-'))
  try {
    const source = join(dir,'source.pdf'), output = join(dir,'result.pdf')
    await writeFile(source, originalBytes); await writeFile(output, Uint8Array.from(result.bytes))
    execFileSync('qpdf',['--check',output],{stdio:'pipe'})
    execFileSync('python3',['-c',`import pymupdf, sys
source, out = [pymupdf.open(f) for f in sys.argv[1:]]
assert len(source) == len(out) == 2
assert out.metadata['title'] == source.metadata['title']
assert out.metadata['author'] == source.metadata['author']
assert not out.is_form_pdf
for i in range(2):
    a, b = source[i], out[i]
    assert a.cropbox == b.cropbox and a.rotation == b.rotation
    assert a.get_text() == b.get_text() and "Original page " + str(i+1) in b.get_text()
    assert len(a.get_image_info()) == 0
    assert len(b.get_image_info()) == 1
    assert not list(b.annots() or [])
    assert a.get_pixmap().samples != b.get_pixmap().samples
`,source,output],{stdio:'pipe'})
  } finally { await rm(dir,{recursive:true,force:true}) }
  await audit.assertPrivate(baseline)
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await audit.assertClean()
  await expect(page.locator('body')).not.toContainText('test-unsigned.pdf')
  await file.setInputFiles({ name:'test-unsigned.pdf', mimeType:'application/pdf', buffer:Buffer.from(originalBytes) })
  await add.click()
  await expect(page.getByRole('textbox',{name:'Signature text',exact:true})).toHaveValue('')
  await audit.assertPrivate(baseline)
})

test('declines a structural digital signature indicator before placing a mark', async ({ page }) => {
  const d = await PDFDocument.create()
  d.addPage([300,400])
  const form = d.getForm()
  form.createTextField('structural-fixture')
  const dict = d.catalog.lookup(PDFName.of('AcroForm'),PDFDict)
  dict.set(PDFName.of('SigFlags'),PDFNumber.of(3))
  await page.goto('sign-pdf/')
  await page.locator('input[type=file]').setInputFiles({name:'structural-only.pdf',mimeType:'application/pdf',buffer:Buffer.from(await d.save())})
  await expect(page.getByRole('alert')).toContainText('rewriting could invalidate its digital signature')
  await expect(page.getByRole('button',{name:'Add visual signature',exact:true})).toHaveCount(0)
})

test('can draw, undo, cancel and download a local visual mark without retaining a canceled draft', async ({ page }, testInfo) => {
  test.setTimeout(60_000)
  const d = await PDFDocument.create()
  d.addPage([300,400]).drawText('Untouched control page', {x: 25, y: 170})
  const target = d.addPage([300,400])
  target.drawText('Selected rotated page', {x: 25, y: 170})
  target.setCropBox(15, 20, 270, 350)
  target.setRotation(degrees(90))
  const sourceBytes = await d.save()
  await page.goto('sign-pdf/')
  await page.locator('input[type=file]').setInputFiles({name:'draw-fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from(sourceBytes)})
  await page.getByRole('combobox',{name:'Preview page',exact:true}).selectOption('2')
  const add = page.getByRole('button',{name:'Add visual signature',exact:true})
  const method = page.getByRole('radio',{name:'Draw',exact:true})
  const preview = page.getByRole('button',{name:'Create preview',exact:true})
  await add.click()
  await method.check()
  const pad = page.getByRole('img',{name:'Signature drawing pad',exact:true})
  const drawStroke = async () => {
    await pad.scrollIntoViewIfNeeded()
    const box = (await pad.boundingBox())!
    const start = {x: box.x + box.width*.3, y: box.y + box.height*.45}
    const end = {x: box.x + box.width*.55, y: box.y + box.height*.6}
    if (testInfo.project.use.hasTouch) {
      const session = await page.context().newCDPSession(page)
      try {
        await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]})
        await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[end]})
        await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      } finally { await session.detach() }
    } else {
      await page.mouse.move(start.x,start.y); await page.mouse.down()
      await page.mouse.move(end.x,end.y,{steps:4}); await page.mouse.up()
    }
  }
  await drawStroke()
  const undo = page.getByRole('button',{name:'Undo stroke',exact:true})
  await expect(undo).toBeEnabled()
  await undo.click()
  await expect(undo).toBeDisabled()
  await drawStroke()
  await preview.click()
  await expect(page.getByRole('img',{name:'Preview of your visual signature'})).toBeVisible()
  await page.getByRole('region',{name:'Create a visual signature'}).getByRole('button',{name:'Cancel',exact:true}).click()
  await expect(add).toBeFocused()
  await add.click()
  await method.check()
  await expect(undo).toBeDisabled()
  await expect(page.getByRole('img',{name:'Preview of your visual signature'})).toHaveCount(0)
  await expect(page.getByText('A visible mark only. It does not create a digital certificate or verify identity.',{exact:false})).toBeVisible()
  await drawStroke()
  await preview.click()
  await page.getByRole('button',{name:'Use visual signature',exact:true}).click()
  await expect(page.getByRole('button',{name:'Visual signature 1, page 2',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Review signed copy',exact:true}).click()
  const downloadButton = page.getByRole('button',{name:'Download visually signed PDF',exact:true})
  await expect(downloadButton).toBeEnabled()
  const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()])
  expect(download.suggestedFilename()).toBe('draw-fixture-visually-signed.pdf')
  const dir = await mkdtemp(join(tmpdir(),'drawn-sign-download-'))
  try {
    const source = join(dir,'source.pdf'), output = join(dir,'result.pdf')
    await writeFile(source, sourceBytes)
    await download.saveAs(output)
    execFileSync('python3',['-c',`import pymupdf as p, sys
with p.open(sys.argv[1]) as source, p.open(sys.argv[2]) as output:
    assert not output.is_repaired
    assert len(source) == len(output) == 2 and not output.is_form_pdf
    for a, b in zip(source, output):
        assert a.cropbox == b.cropbox and a.rotation == b.rotation
        assert a.get_text() == b.get_text() and not list(b.annots() or [])
    assert source[0].get_pixmap().samples == output[0].get_pixmap().samples
    assert not output[0].get_image_info() and len(output[1].get_image_info()) == 1
    # The new image's visible bounds are in rotated display coordinates.
    image = output[1].get_image_info()[0]
    bounds = p.Rect(image['bbox']) * output[1].rotation_matrix
    bounds = p.Rect(bounds.x0 - 2, bounds.y0 - 2, bounds.x1 + 2, bounds.y1 + 2)
    a, b = source[1].get_pixmap(), output[1].get_pixmap()
    assert (a.width, a.height, a.n) == (b.width, b.height, b.n)
    old, new = memoryview(a.samples), memoryview(b.samples)
    changed = 0
    for i in range(a.width * a.height):
        offset = i * a.n
        if max(abs(old[offset + c] - new[offset + c]) for c in range(a.n)) > 2:
            changed += 1
            assert bounds.contains(p.Point(i % a.width, i // a.width)), (i, bounds)
    assert changed > 0, 'visible drawn mark was absent'
`,source,output],{stdio:'pipe'})
  } finally { await rm(dir,{recursive:true,force:true}) }
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await expect(downloadButton).toHaveCount(0)
})
