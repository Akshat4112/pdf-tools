import { expect, test } from '@playwright/test'
import { PDFDocument, PDFHexString, PDFName, PDFNumber, degrees } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addSquareMarkup } from './helpers/annotationFixtures'
import { installPrivacyAudit } from './helpers/privacyAudit'

async function formFixture(unsupported = false, annotated = false, initialName = 'Original', marked = false) {
  const pdf = await PDFDocument.create()
  const rotated = pdf.addPage([270, 320]), second = pdf.addPage([420, 400])
  rotated.setCropBox(30, 50, 180, 240)
  rotated.setRotation(degrees(90))
  rotated.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
  rotated.drawText('Local original PDF form', { x: 40, y: 170, size: 12 })
  const form = pdf.getForm(), name = form.createTextField('person.name')
  name.setText(initialName)
  name.setMaxLength(25)
  name.addToPage(rotated, { x: 70, y: 80, width: 80, height: 20, borderWidth: 0 })
  name.addToPage(second, { x: 40, y: 300, width: 120, height: 26, borderWidth: 0 })
  const checkbox = form.createCheckBox('person.accept')
  checkbox.addToPage(second, { x: 40, y: 250, width: 22, height: 22 })
  const radio = form.createRadioGroup('person.delivery')
  radio.addOptionToPage('digital', second, { x: 40, y: 200, width: 22, height: 22 })
  radio.addOptionToPage('paper', second, { x: 85, y: 200, width: 22, height: 22 })
  radio.select('digital')
  const dropdown = form.createDropdown('person.city')
  dropdown.acroField.setOptions([
    { value: PDFHexString.fromText('st'), display: PDFHexString.fromText('Stuttgart') },
    { value: PDFHexString.fromText('mu'), display: PDFHexString.fromText('München') },
  ])
  dropdown.select('Stuttgart')
  dropdown.addToPage(second, { x: 40, y: 145, width: 150, height: 22 })
  dropdown.acroField.dict.set(PDFName.of('V'), PDFHexString.fromText('st'))
  const keep = form.createTextField('person.readonly')
  keep.setText('Do not edit')
  keep.addToPage(second, { x: 40, y: 105, width: 130, height: 22 })
  keep.enableReadOnly()
  if (annotated) second.node.addAnnot(pdf.context.register(pdf.context.obj({
    Type: 'Annot', Subtype: 'Text', Rect: [180, 95, 200, 115], Contents: PDFHexString.fromText('Synthetic note'),
  })))
  if (marked) addSquareMarkup(pdf, 1)
  if (unsupported) form.acroForm.dict.set(PDFName.of('XFA'), PDFHexString.fromText('mock XFA marker'))
  return Buffer.from(await pdf.save({ updateFieldAppearances: false }))
}

test('rotated preview focuses the same field on each page; editable export reopens in an independent reader', async ({ page, context }) => {
  const audit = await installPrivacyAudit(page, context, 'fill-forms')
  await page.goto('fill-forms/')
  const baseline = await audit.snapshot()
  await page.locator('input[type=file]').setInputFiles({ name: 'mock-intake.pdf', mimeType: 'application/pdf', buffer: await formFixture() })
  const preview = page.getByRole('region', { name: 'Original form preview' })
  const input = page.getByRole('textbox', { name: 'person.name', exact: true })
  await expect(preview.getByText('Page preview ready.')).toBeVisible()
  const widget = preview.getByRole('button', { name: 'Edit person.name from preview' })
  const size = await widget.evaluate(button => {
    const canvas = button.previousElementSibling!
    const a = button.getBoundingClientRect(), b = canvas.getBoundingClientRect()
    return [(a.left-b.left)/b.width, (a.top-b.top)/b.height, a.width/b.width, a.height/b.height]
  })
  for (const [j, expected] of [30/240, 40/180, 20/240, 80/180].entries()) expect(size[j]).toBeCloseTo(expected, 2)
  await widget.click()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('Original')
  await input.press('Tab')
  await expect(page.getByRole('checkbox', { name: 'person.accept' })).toBeFocused()
  await input.fill('Mara Weiß')
  await preview.getByLabel('Preview page').selectOption('2')
  await expect(preview.getByText('Page preview ready.')).toBeVisible()
  await widget.click()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('Mara Weiß')
  await input.fill('Mara Weiß ✓')
  await expect(page.getByText('Remove characters not supported by the form font.')).toBeVisible()
  const save = page.getByRole('button', { name: 'Prepare PDF' })
  await expect(save).toBeDisabled()
  await input.fill('Mara Weiß')
  await page.getByRole('checkbox', { name: 'person.accept' }).check()
  await page.getByRole('radio', { name: 'paper' }).check()
  await page.getByRole('combobox', { name: 'person.city' }).selectOption({ label: 'München' })
  await expect(page.getByRole('textbox', { name: 'person.readonly' })).toHaveCount(0)
  await expect(preview.getByRole('button', { name: 'Edit person.readonly from preview' })).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 820 })
  await expect(input).toHaveValue('Mara Weiß')
  await save.click()
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toBeVisible()
  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download / }).click()
  const download = await waiting
  expect(download.suggestedFilename()).toBe('mock-intake-filled.pdf')
  execFileSync('python3', ['-c', `
import pymupdf,sys
d=pymupdf.open(sys.argv[1])
assert len(d)==2 and d[0].rotation==90
p0,p1=[list(page.widgets()) for page in d]
assert [w.field_value for w in p0+p1 if w.field_name=='person.name']==['Mara Weiß','Mara Weiß']
assert [w.field_value for w in p1 if w.field_name=='person.accept']==['Yes']
assert [d.xref_get_key(w.xref,'AS')[1] for w in p1 if w.field_name=='person.delivery']==['/Off','/1']
assert [w.field_value for w in p1 if w.field_name=='person.city']==['mu']
assert [w.field_value for w in p1 if w.field_name=='person.readonly']==['Do not edit']
assert d[0].get_pixmap().width > 0 and d[1].get_pixmap().height > 0
`, (await download.path())!], { stdio: 'pipe' })
  await audit.assertPrivate(baseline)
  await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await audit.assertClean()
  await expect(input).toHaveCount(0)
})

test('XFA forms are reported and no download is offered', async ({ page }) => {
  await page.goto('fill-forms/')
  await page.locator('input[type=file]').setInputFiles({ name: 'unsupported.pdf', mimeType: 'application/pdf', buffer: await formFixture(true) })
  await expect(page.getByRole('alert')).toContainText('XFA')
  await expect(page.getByRole('button', { name: 'Prepare PDF' })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
})


test('explicit flattened export preserves the visible form and leaves the interactive default intact', async ({ page, context }) => {
  const audit = await installPrivacyAudit(page, context, 'fill-forms')
  await page.goto('fill-forms/')
  const baseline = await audit.snapshot()
  await page.locator('input[type=file]').setInputFiles({ name: 'mock-intake.pdf', mimeType: 'application/pdf', buffer: await formFixture() })
  const output = page.getByRole('group', { name: 'Output format' })
  const interactive = output.getByRole('radio', { name: 'Keep form fields interactive' })
  const flatten = output.getByRole('radio', { name: 'Flatten form fields' })
  const preview = page.getByRole('region', { name: 'Original form preview' })
  await expect(preview.getByText('Page preview ready.')).toBeVisible()
  await expect(interactive).toBeChecked()
  await expect(page.getByRole('button', { name: 'Prepare PDF' })).toBeDisabled()
  await flatten.check()
  await expect(page.getByRole('button', { name: 'Prepare PDF' })).toBeEnabled()
  await expect(preview.getByText('Page preview ready.')).toBeVisible()
  await interactive.check()
  const name = page.getByRole('textbox', { name: 'person.name', exact: true })
  await name.fill('Mara Weiß')
  await page.getByRole('checkbox', { name: 'person.accept' }).check()
  await page.getByRole('radio', { name: 'paper' }).check()
  await page.getByRole('combobox', { name: 'person.city' }).selectOption({ label: 'München' })
  async function save(label: string) {
    await page.getByRole('button', { name: label, exact: true }).click()
    await expect(page.getByRole('region', { name: 'Results', exact: true })).toBeVisible()
    const waiting = page.waitForEvent('download')
    await page.getByRole('button', { name: /^Download / }).click()
    return waiting
  }
  const editable = await save('Prepare PDF')
  expect(editable.suggestedFilename()).toBe('mock-intake-filled.pdf')
  expect(audit.requests.some(url => /flattenAcroForm/.test(url))).toBe(false)
  await page.getByRole('button', { name: 'Adjust fields', exact: true }).click()
  await expect(preview.getByText('Page preview ready.')).toBeVisible()
  await expect(name).toHaveValue('Mara Weiß')
  await flatten.check()
  await expect(preview.getByText('Page preview ready.')).toBeVisible()
  expect(audit.requests.some(url => /flattenAcroForm/.test(url))).toBe(false)
  const flattened = await save('Prepare PDF')
  expect(flattened.suggestedFilename()).toBe('mock-intake-flattened.pdf')
  expect(audit.requests.some(url => /flattenAcroForm/.test(url))).toBe(true)
  execFileSync('python3', ['-c', `
import pymupdf,sys
before,after=(pymupdf.open(x) for x in sys.argv[1:])
assert len(before)==len(after)==2
assert all(list(page.widgets()) for page in before)
assert not any(list(page.widgets()) for page in after)
assert after.xref_get_key(after.pdf_catalog(),'AcroForm')[0]=='null'
assert all('Mara Weiß' in page.get_text() for page in after)
assert 'München' in after[1].get_text() and 'Do not edit' in after[1].get_text()
for a,b in zip(before,after):
 assert a.mediabox==b.mediabox and a.cropbox==b.cropbox and a.rotation==b.rotation
 assert a.get_pixmap(annots=True).samples==b.get_pixmap(annots=True).samples
`, (await editable.path())!, (await flattened.path())!], { stdio: 'pipe' })
  await audit.assertPrivate(baseline)
  await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await audit.assertClean()
  await page.locator('input[type=file]').setInputFiles({ name:'new.pdf', mimeType:'application/pdf', buffer:await formFixture() })
  await expect(interactive).toBeChecked()
})

test('flattening a form with another annotation offers no incomplete download', async ({ page }) => {
  await page.goto('fill-forms/')
  await page.locator('input[type=file]').setInputFiles({ name: 'with-note.pdf', mimeType: 'application/pdf', buffer: await formFixture(false, true) })
  await expect(page.getByText('Page preview ready.')).toBeVisible()
  await page.getByRole('radio', { name: 'Flatten form fields' }).check()
  await page.getByRole('button', { name: 'Prepare PDF' }).click()
  await expect(page.getByRole('alert')).toContainText('This form cannot be flattened without risking a visible change.')
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
})

test('compact selection keeps edits through cancelled or invalid replacements and confirms a valid one', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('fill-forms/')
  const picker = page.locator('input[type=file]')
  const longName = `intake-${'long'.repeat(20)}.pdf`
  await picker.setInputFiles({ name: longName, mimeType: 'application/pdf', buffer: await formFixture() })
  const file = page.locator('.forms-file-compact .file-name')
  const replace = page.getByRole('button', { name: 'Replace file', exact: true })
  const field = page.getByRole('textbox', { name: 'person.name', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Replace this form?' })
  await expect(file).toHaveText(longName)
  await expect(page.getByText('Drop files here', { exact: true })).toHaveCount(0)
  expect((await field.boundingBox())!.y).toBeLessThan(844)
  await field.fill('Keep this edit')

  // Open the real picker, then cancel without a replacement.
  await replace.focus()
  const chooserPromise = page.waitForEvent('filechooser')
  await replace.press('Enter')
  await (await chooserPromise).setFiles([])
  await expect(field).toHaveValue('Keep this edit')

  await picker.setInputFiles({ name: 'invalid.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') })
  await expect(page.getByRole('alert')).toContainText('Your current form is still open.')
  await expect(file).toHaveText(longName)
  await expect(field).toHaveValue('Keep this edit')
  await picker.setInputFiles({ name: 'xfa.pdf', mimeType: 'application/pdf', buffer: await formFixture(true) })
  await expect(page.getByRole('alert')).toContainText('XFA')
  await expect(file).toHaveText(longName)
  await expect(field).toHaveValue('Keep this edit')
  const valid = { name: 'alternative.pdf', mimeType: 'application/pdf', buffer: await formFixture(false, false, 'Second original') }
  await picker.setInputFiles(valid)
  const keep = dialog.getByRole('button', { name: 'Keep editing' })
  await expect(keep).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(replace).toBeFocused()
  await expect(file).toHaveText(longName)
  await expect(field).toHaveValue('Keep this edit')

  await picker.setInputFiles(valid)
  await dialog.getByRole('button', { name: 'Discard changes and replace' }).click()
  await expect(file).toHaveText('alternative.pdf')
  await expect(field).toHaveValue('Second original')
  await expect(replace).toBeFocused()

  // Returning a field to its source value is not a dirty edit.
  await field.fill('Temporary')
  await field.fill('Second original')
  await picker.setInputFiles({ ...valid, name: 'clean-replacement.pdf' })
  await expect(file).toHaveText('clean-replacement.pdf')
  await expect(dialog).toHaveCount(0)
})

test('in-flight file reads cannot replace a newer choice and action reflows ahead of preview', async ({ page }) => {
  await page.addInitScript(() => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'slow.pdf') await new Promise<void>(resolve => {
        Object.assign(window, { releaseFormRead: resolve })
      })
      return read.call(this)
    }
  })
  // 320 CSS pixels is the reflow reference for a 640 CSS pixel view at 200% zoom.
  await page.setViewportSize({ width: 320, height: 540 })
  await page.goto('fill-forms/')
  const picker = page.locator('input[type=file]')
  const input = page.getByRole('textbox', { name: 'person.name', exact: true })
  const save = page.getByRole('button', { name: 'Prepare PDF', exact: true })
  const file = page.locator('.forms-file-compact .file-name')
  await picker.setInputFiles({ name: 'first.pdf', mimeType: 'application/pdf', buffer: await formFixture() })
  await expect(file).toHaveText('first.pdf')
  await picker.setInputFiles({ name: 'slow.pdf', mimeType: 'application/pdf', buffer: await formFixture(false, false, 'Slow file') })
  await expect.poll(() => page.evaluate(() => 'releaseFormRead' in window)).toBe(true)
  await picker.setInputFiles({ name: 'latest.pdf', mimeType: 'application/pdf', buffer: await formFixture(false, false, 'Latest file') })
  await expect(input).toHaveValue('Latest file')
  await page.evaluate(() => (window as typeof window & { releaseFormRead?: () => void }).releaseFormRead?.())
  await expect(file).toHaveText('latest.pdf')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expect(page.getByText('Page preview ready.', { exact: true })).toBeVisible()
  await input.fill('Narrow view')
  const preview = page.getByRole('region', { name: 'Original form preview' })
  expect((await save.boundingBox())!.y).toBeLessThan((await preview.boundingBox())!.y)
  await page.getByRole('radio', { name: 'Keep form fields interactive' }).focus()
  await page.keyboard.press('Tab')
  await expect(save).toBeFocused()
  const action = (await save.boundingBox())!
  expect(action.y).toBeGreaterThanOrEqual(0)
  expect(action.y + action.height).toBeLessThanOrEqual(540)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toBeVisible()
})

// The existing native-download tests remain the save-to-disk checks. This test
// reads the exact PDF blob passed to the clicked download link, independently of
// the browser shell's download-directory policy.
declare global {
  interface Window { fillFormDownloadClicks: Array<{ name: string; bytes: Promise<number[]> }> }
}

test('Prepare then Download offers a current verified PDF each time, even with the same filename', async ({ page, context }) => {
  const audit = await installPrivacyAudit(page, context, 'fill-forms')
  await page.addInitScript(() => {
    window.fillFormDownloadClicks = []
    const pdfs = new Map<string, Blob>()
    const create = URL.createObjectURL.bind(URL)
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = object => {
      const url = create(object)
      if (object instanceof Blob && object.type === 'application/pdf') pdfs.set(url, object)
      return url
    }
    URL.revokeObjectURL = url => { pdfs.delete(url); revoke(url) }
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      const blob = pdfs.get(this.href)
      if (blob && this.download) {
        window.fillFormDownloadClicks.push({
          name: this.download,
          bytes: blob.arrayBuffer().then(buffer => Array.from(new Uint8Array(buffer))),
        })
      }
      click.call(this)
    }
  })
  const original = await formFixture()
  const directory = await mkdtemp(join(tmpdir(), 'fill-download-'))
  try {
    const sourcePath = join(directory, 'original.pdf')
    await writeFile(sourcePath, original)
    await page.goto('fill-forms/')
    const baseline = await audit.snapshot()
    await expect(page.getByRole('region', { name: 'File selection' })).toContainText('Your PDF is processed on your device.')
    await expect(page.getByRole('region', { name: 'File selection' })).not.toContainText(/OCR|image exports/i)
    await expect(page.getByRole('button', { name: /^Download PDF / })).toHaveCount(0)
    await page.locator('input[type=file]').setInputFiles(sourcePath)
    const name = page.getByRole('textbox', { name: 'person.name', exact: true })
    const prepare = page.getByRole('button', { name: 'Prepare PDF', exact: true })
    const files: string[] = []
    async function prepareAndDownload(expectedName: string) {
      await expect(prepare).toBeEnabled()
      await prepare.click()
      const result = page.getByRole('region', { name: 'Results', exact: true })
      const download = result.getByRole('button', { name: /^Download PDF / })
      await expect(download).toBeVisible()
      await expect(download).toHaveText('Download PDF')
      await expect(result.locator('button.btn-primary')).toHaveCount(1)
      expect(await page.evaluate(() => window.fillFormDownloadClicks.length)).toBe(files.length)
      await download.click()
      const output = await page.evaluate(async () => {
        const latest = window.fillFormDownloadClicks.at(-1)!
        return { name: latest.name, bytes: await latest.bytes }
      })
      expect(output.name).toBe(expectedName)
      const path = join(directory, `${files.length}-${output.name}`)
      await writeFile(path, new Uint8Array(output.bytes))
      execFileSync('qpdf', ['--check', path], { stdio: 'pipe' })
      files.push(path)
    }
    await name.fill('First export')
    await prepareAndDownload('original-filled.pdf')
    await page.getByRole('button', { name: 'Adjust fields', exact: true }).click()
    await expect(name).toHaveValue('First export')
    await name.fill('Second export')
    await prepareAndDownload('original-filled.pdf')
    await page.getByRole('button', { name: 'Adjust fields', exact: true }).click()
    await page.getByRole('radio', { name: 'Flatten form fields', exact: true }).check()
    await prepareAndDownload('original-flattened.pdf')
    execFileSync('python3', ['-c', `
import pymupdf,sys
source,first,second,flat=[pymupdf.open(x) for x in sys.argv[1:]]
assert [next(d[0].widgets()).field_value for d in (source,first,second)]==['Original','First export','Second export']
assert not any(list(p.widgets()) for p in flat)
assert all('Second export' in p.get_text() for p in flat)
for a,b,c,d in zip(source,first,second,flat):
    for p in (b,c,d): assert (p.rect,p.cropbox,p.rotation)==(a.rect,a.cropbox,a.rotation)
    assert c.get_pixmap(annots=True).samples==d.get_pixmap(annots=True).samples
`, sourcePath, ...files], { stdio: 'pipe' })
    expect(await readFile(sourcePath)).toEqual(original)
    await audit.assertPrivate(baseline)
    await page.getByRole('button', { name: 'Start over', exact: true }).click()
    await audit.assertClean()
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('flatten existing markup from a PDF without fields and verify the actual download independently', async ({ page, context }) => {
  const audit = await installPrivacyAudit(page, context, 'fill-forms')
  await page.goto('fill-forms/')
  const baseline = await audit.snapshot()
  const pdf = await PDFDocument.create()
  const first = pdf.addPage([340, 310]), second = pdf.addPage([400, 460])
  first.setCropBox(15, 20, 310, 280)
  first.setRotation(degrees(90))
  first.drawText('Local original PDF', { x: 25, y: 170, size: 12 })
  second.drawText('Keep the second page', { x: 30, y: 165, size: 12 })
  addSquareMarkup(pdf, 0)
  const original = Buffer.from(await pdf.save({ updateFieldAppearances: false }))
  await page.locator('input[type=file]').setInputFiles({ name: 'synthetic-marks.pdf', mimeType: 'application/pdf', buffer: original })
  await expect(page.getByRole('region', { name: 'Original PDF preview' }).getByText('Page preview ready.')).toBeVisible()
  await page.getByRole('button', { name: 'Flatten annotations', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toBeVisible()
  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download / }).click()
  const output = await waiting
  expect(output.suggestedFilename()).toBe('synthetic-marks-flattened.pdf')
  const directory = await mkdtemp(join(tmpdir(), 'pdf-tools-markup-'))
  try {
    const source = join(directory, 'source.pdf')
    await writeFile(source, original)
    const result = (await output.path())!
    execFileSync('qpdf', ['--check', result], { stdio: 'pipe' })
    execFileSync('python3', ['-c', `
import pymupdf,sys
before,after=(pymupdf.open(x) for x in sys.argv[1:])
assert len(before)==len(after)==2
assert [annot.type[1] for annot in before[0].annots()]==['Square']
assert not any(list(p.annots()) for p in after)
assert after.xref_get_key(after[0].xref,'Annots')[0]=='null'
assert 'Local original PDF' in after[0].get_text()
assert 'Keep the second page' in after[1].get_text()
assert before[0].get_pixmap(annots=False).samples!=before[0].get_pixmap(annots=True).samples
for a,b in zip(before,after):
 assert a.mediabox==b.mediabox and a.cropbox==b.cropbox and a.rotation==b.rotation
 assert a.get_pixmap(annots=True).samples==b.get_pixmap(annots=False).samples
`, source, result], { stdio: 'pipe' })
    await audit.assertPrivate(baseline)
    await page.getByRole('button', { name: 'Start over', exact: true }).click()
    await audit.assertClean()
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('flatten a supported form with existing markup while retaining edited answers and exact appearance', async ({ page }) => {
  await page.goto('fill-forms/')
  await page.locator('input[type=file]').setInputFiles({
    name: 'form-and-marks.pdf', mimeType: 'application/pdf', buffer: await formFixture(false, false, 'Original', true),
  })
  await expect(page.getByText('Page preview ready.')).toBeVisible()
  await page.getByRole('textbox', { name: 'person.name', exact: true }).fill('Edited field')
  async function save() {
    await page.getByRole('button', { name: 'Prepare PDF', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Results', exact: true })).toBeVisible()
    const waiting = page.waitForEvent('download')
    await page.getByRole('button', { name: /^Download / }).click()
    return waiting
  }
  const interactive = await save()
  await page.getByRole('button', { name: 'Adjust fields' }).click()
  await expect(page.getByText('Page preview ready.')).toBeVisible()
  await page.getByRole('radio', { name: 'Flatten form fields', exact: true }).check()
  const flattened = await save()
  execFileSync('python3', ['-c', `
import pymupdf,sys
a,b=(pymupdf.open(p) for p in sys.argv[1:])
assert [x.type[1] for x in a[1].annots()]==['Square'] and list(a[1].widgets())
assert not any(list(p.annots()) or list(p.widgets()) for p in b)
assert all('Edited field' in p.get_text() for p in b),[p.get_text() for p in b]
assert all(x.get_pixmap(annots=True).samples==y.get_pixmap(annots=True).samples for x,y in zip(a,b))
`, (await interactive.path())!, (await flattened.path())!], { stdio: 'pipe' })
})

test('flatten vector, ink, text markup and stamp appearances from another PDF engine', async ({ page }) => {
  const directory = await mkdtemp(join(tmpdir(), 'pdf-tools-markup-types-'))
  try {
    const source = join(directory, 'source.pdf')
    execFileSync('python3', ['-c', `
import pymupdf as f,sys
d=f.open()
p=d.new_page(width=400,height=520)
for y in [40,70,100,130]:
 p.insert_text((50,y),'Markup target')
words=p.search_for('target')
p.add_underline_annot(words[1])
p.add_squiggly_annot(words[2])
p.add_strikeout_annot(words[3])
p.add_rect_annot(f.Rect(50,165,150,185))
p.add_circle_annot(f.Rect(50,200,150,220))
p.add_line_annot((50,235),(150,245))
p.add_polygon_annot([(50,260),(80,280),(100,260)])
p.add_polyline_annot([(50,290),(80,315),(100,290)])
p.add_ink_annot([[(50,330),(80,360),(100,330)]])
p.add_stamp_annot(f.Rect(50,385,150,435))
d.save(sys.argv[1])
`, source], { stdio: 'pipe' })
    await page.goto('fill-forms/')
    await page.locator('input[type=file]').setInputFiles(source)
    await expect(page.getByText('Page preview ready.')).toBeVisible()
    await page.getByRole('button', { name: 'Flatten annotations', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Results', exact: true })).toBeVisible()
    const waiting = page.waitForEvent('download')
    await page.getByRole('button', { name: /^Download / }).click()
    const actual = await waiting
    execFileSync('python3', ['-c', `
import pymupdf as f,sys
d,e=(f.open(p) for p in sys.argv[1:])
assert len(list(d[0].annots()))==10 and not list(e[0].annots())
assert d[0].get_pixmap(annots=True).samples==e[0].get_pixmap(annots=False).samples
`, source, (await actual.path())!], { stdio: 'pipe' })
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('keyboard returns to the edited field or picker after a Fill Forms result', async ({ page }) => {
  await page.goto('fill-forms/')
  await page.locator('input[type=file]').setInputFiles({ name: 'local.pdf', mimeType: 'application/pdf', buffer: await formFixture() })
  const field = page.getByRole('textbox', { name: 'person.name', exact: true })
  const prepare = page.getByRole('button', { name: 'Prepare PDF', exact: true })
  const result = page.getByRole('region', { name: 'Results', exact: true })
  await field.fill('Keyboard draft')
  await expect(prepare).toBeEnabled()
  await prepare.press('Enter')
  await expect(result).toBeVisible()
  await page.getByRole('button', { name: 'Adjust fields', exact: true }).press('Enter')
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('Keyboard draft')
  await expect(prepare).toBeEnabled()
  await prepare.press('Enter')
  await expect(result).toBeVisible()
  await page.getByRole('button', { name: 'Start over', exact: true }).press('Enter')
  await expect(page.getByRole('button', { name: 'Choose files', exact: true })).toBeFocused()
  await expect(field).toHaveCount(0)
  await expect(result).toHaveCount(0)
})

test('local XFDF review applies exact typed values, preserves skipped fields and exports interoperable XML', async ({ page, context }) => {
  const audit = await installPrivacyAudit(page, context, 'fill-forms')
  await page.goto('fill-forms/')
  const baseline = await audit.snapshot()
  await page.locator('input[type=file]').setInputFiles({ name: 'mock-intake.pdf', mimeType:'application/pdf', buffer: await formFixture() })
  const name = page.getByRole('textbox', { name: 'person.name', exact:true })
  const checkbox = page.getByRole('checkbox', { name:'person.accept' })
  await expect(page.getByText('Page preview ready.')).toBeVisible()
  await page.getByRole('button', { name:'Show form data exchange (XFDF)' }).click()
  const exchange = page.getByRole('region', {name:'Form data exchange'})
  const input = exchange.getByLabel('Choose XFDF data file')
  const upload = (body:string) => input.setInputFiles({name:'values.xfdf', mimeType:'application/vnd.adobe.xfdf', buffer:Buffer.from(body)})
  const xml = (fields:string) => `<?xml version="1.0" encoding="UTF-8"?><xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve"><fields><field name="person">${fields}</field></fields></xfdf>`
  await upload(xml('<field name="name"><value>Mara Weiß &amp; Sohn</value></field><field name="accept"><value>Yes</value></field><field name="city"><value>mu</value></field><field name="delivery"><value>invalid</value></field><field name="readonly"><value>Ignore</value></field><field name="extra"><value>Ignore</value></field>'))
  await expect(exchange.getByText('3 changed fields ready.', {exact:false})).toBeVisible()
  await expect(exchange.getByText('Choice does not match — skipped')).toBeVisible()
  await expect(exchange.getByText('Read-only or unsupported field — skipped')).toBeVisible()
  await expect(exchange.getByText('No matching field — skipped')).toBeVisible()
  await expect(name).toHaveValue('Original')
  await expect(checkbox).not.toBeChecked()
  await exchange.getByRole('button',{name:'Apply matching values'}).click()
  await expect(name).toHaveValue('Mara Weiß & Sohn')
  await expect(checkbox).toBeChecked()
  await expect(page.getByRole('radio',{name:'digital'})).toBeChecked()
  await expect(page.getByRole('combobox',{name:'person.city'})).toHaveValue('1')

  const xmlWaiting = page.waitForEvent('download')
  await exchange.getByRole('button',{name:'Download current values (XFDF)'}).click()
  const data = await xmlWaiting
  expect(data.suggestedFilename()).toBe('form-values.xfdf')
  execFileSync('python3',['-c',`
import xml.etree.ElementTree as ET, sys
ns = {'x': 'http://ns.adobe.com/xfdf/'}
root = ET.parse(sys.argv[1]).getroot()
person = root.find('x:fields/x:field', ns)
assert person.attrib['name'] == 'person'
values = {f.attrib['name']: f.find('x:value', ns).text for f in person.findall('x:field',ns)}
assert values == {'name':'Mara Weiß & Sohn','accept':'Yes','delivery':'digital','city':'mu'}, values
assert root.find('x:f',ns) is None
`,(await data.path())!],{stdio:'pipe'})
  // Import the independently parsed downloaded file back into the same form.
  await input.setInputFiles({ name: 'values.xfdf', mimeType:'application/vnd.adobe.xfdf', buffer: await readFile((await data.path())!) })
  await expect(exchange.getByText('Already matches')).toHaveCount(4)
  await expect(exchange.getByRole('button',{name:'Apply matching values'})).toBeDisabled()
  await exchange.getByRole('button',{name:'Discard imported values'}).click()

  // Ambiguous and active XML never alter the draft.
  await upload(xml('<field name="name"><value>First</value></field><field name="name"><value>Second</value></field>'))
  await expect(exchange.getByText('Duplicate value — skipped')).toHaveCount(2)
  await expect(exchange.getByRole('button',{name:'Apply matching values'})).toBeDisabled()
  await upload('<!DOCTYPE xfdf [<!ENTITY x SYSTEM "https://example.invalid/blocked">]>' + xml('<field name="name"><value>&x;</value></field>'))
  await expect(exchange.getByRole('alert')).toContainText('cannot be imported')
  await expect(name).toHaveValue('Mara Weiß & Sohn')
  await upload(xml('<field name="name"><value>one</value><value>two</value></field>'))
  await expect(exchange.getByRole('alert')).toContainText('cannot be imported')
  await expect(name).toHaveValue('Mara Weiß & Sohn')
  await exchange.getByRole('button',{name:'Hide form data exchange (XFDF)'}).click()
  await page.getByRole('button',{name:'Prepare PDF'}).click()
  await expect(page.getByRole('region',{name:'Results',exact:true})).toBeVisible()
  const awaiting = page.waitForEvent('download')
  await page.getByRole('button',{name:/^Download /}).click()
  const pdf = await awaiting
  execFileSync('python3',['-c',`
import pymupdf,sys
d=pymupdf.open(sys.argv[1])
assert len(d)==2
widgets=[w for p in d for w in p.widgets()]
assert [w.field_value for w in widgets if w.field_name=='person.name']==['Mara Weiß & Sohn','Mara Weiß & Sohn']
assert [w.field_value for w in widgets if w.field_name=='person.accept']==['Yes']
assert [w.field_value for w in widgets if w.field_name=='person.city']==['mu']
assert [w.field_value for w in widgets if w.field_name=='person.readonly']==['Do not edit']
`,(await pdf.path())!],{stdio:'pipe'})
  await audit.assertPrivate(baseline)
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await audit.assertClean()
})
