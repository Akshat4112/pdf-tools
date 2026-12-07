import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDict, PDFDocument, PDFHexString, PDFName, StandardFonts, degrees } from 'pdf-lib'

async function synthetic(xmp = false) {
  const pdf = await PDFDocument.create(), page = pdf.addPage([320,480])
  page.drawText('Synthetic page content', {font:await pdf.embedFont(StandardFonts.Helvetica)})
  pdf.addPage([480,320]); pdf.setTitle('Original title'); pdf.setAuthor('Original author'); pdf.setSubject('Original subject')
  if (xmp) pdf.catalog.set(PDFName.of('Metadata'), pdf.context.register(pdf.context.stream(
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">XMP title</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta>',
    {Type:'Metadata', Subtype:'XML'})))
  return Buffer.from(await pdf.save())
}
test('edit title in a verified local copy and reset without affecting the original', async ({ page }) => {
  const external: string[] = []
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1' || ['blob:', 'data:'].includes(url.protocol)) return route.continue()
    external.push(url.origin); return route.abort()
  })
  await page.goto('doc-info/')
  const input = page.locator('input[type=file]')
  const original = await synthetic()
  await input.setInputFiles({name:'source.pdf',mimeType:'application/pdf',buffer:original})
  await page.getByRole('button',{name:'Inspect PDF',exact:true}).click()
  const editor = page.getByRole('region',{name:'Edit title and author',exact:true})
  await expect(editor).toContainText('not full sanitization')
  await expect(editor.getByRole('button',{name:'Prepare PDF copy'})).toBeDisabled()
  await editor.getByRole('textbox',{name:'New title'}).fill('Prüfung 報告')
  await editor.getByRole('button',{name:'Prepare PDF copy'}).click()
  await expect(editor.getByRole('status')).toContainText('Verified PDF copy')
  const pending = page.waitForEvent('download')
  await editor.getByRole('button',{name:'Download PDF copy'}).click()
  const downloaded = await pending
  expect(downloaded.suggestedFilename()).toBe('source-metadata.pdf')
  const output = await PDFDocument.load(await readFile((await downloaded.path())!), {updateMetadata:false})
  expect(output.getTitle()).toBe('Prüfung 報告')
  expect(output.getAuthor()).toBe('Original author')
  expect(output.getSubject()).toBe('Original subject')
  expect(output.getPages().map(p=>p.getSize())).toEqual([{width:320,height:480},{width:480,height:320}])
  expect((await PDFDocument.load(original)).getTitle()).toBe('Original title')
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await expect(editor).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Download PDF copy'})).toHaveCount(0)
  expect(external).toEqual([])
})
test('remove only selected metadata, including a formerly indirect Unicode value, without exporting it', async ({ page }) => {
  const title = 'Direct metadata sentinel 躍動 4172'
  const author = 'Indirect metadata sentinel अक्षर 9813'
  const source = await PDFDocument.load(await synthetic(), { updateMetadata: false })
  const info = source.context.lookup(source.context.trailerInfo.Info, PDFDict)
  const authorRef = source.context.register(PDFHexString.fromText(author))
  info.set(PDFName.of('Title'), PDFHexString.fromText(title))
  info.set(PDFName.of('Author'), authorRef)
  info.set(PDFName.of('SyntheticPreserved'), PDFHexString.fromText('Keep custom 5123'))
  source.getPage(0).setCropBox(8, 12, 300, 450)
  source.getPage(0).setRotation(degrees(90))
  const original = Buffer.from(await source.save()), before = Buffer.from(original)

  await page.goto('doc-info/')
  await page.locator('input[type=file]').setInputFiles({ name:'synthetic-properties.pdf', mimeType:'application/pdf', buffer:original })
  await page.getByRole('button',{name:'Inspect PDF',exact:true}).click()
  const editor = page.getByRole('region',{name:'Edit title and author',exact:true})
  const prepare = editor.getByRole('button',{name:'Prepare PDF copy'})
  await expect(prepare).toBeDisabled()
  await editor.getByRole('textbox',{name:'New title'}).fill('   ')
  await expect(prepare).toBeDisabled()
  await editor.getByRole('checkbox',{name:'Remove title'}).check()
  await editor.getByRole('checkbox',{name:'Remove author'}).check()
  await expect(editor.getByRole('textbox',{name:'New title'})).toBeDisabled()
  await expect(editor.getByRole('textbox',{name:'New author'})).toBeDisabled()
  await expect(prepare).toBeEnabled()
  await prepare.click()
  await expect(editor.getByRole('status')).toContainText('Verified PDF copy')
  const [download] = await Promise.all([page.waitForEvent('download'), editor.getByRole('button',{name:'Download PDF copy'}).click()])
  expect(download.suggestedFilename()).toBe('synthetic-properties-metadata.pdf')
  expect(original).toEqual(before)
  const dir = await mkdtemp(join(tmpdir(), 'pdf-metadata-'))
  try {
    await writeFile(join(dir,'source.pdf'), original)
    await download.saveAs(join(dir,'result.pdf'))
    execFileSync('python3', ['-c', String.raw`
import pymupdf, re, sys
source = pymupdf.open(sys.argv[1])
output = pymupdf.open(sys.argv[2])
title, author, old_ref = sys.argv[3], sys.argv[4], int(sys.argv[5])
assert source.metadata["title"] == title and source.metadata["author"] == author, source.metadata
assert not output.metadata["title"] and not output.metadata["author"], output.metadata
assert output.metadata["subject"] == source.metadata["subject"] == "Original subject"
out_info_ref = int(output.xref_get_key(-1, "Info")[1].split()[0])
assert output.xref_get_key(out_info_ref, "Title")[0] == "null"
assert output.xref_get_key(out_info_ref, "Author")[0] == "null"
assert output.xref_get_key(out_info_ref, "SyntheticPreserved") == ("string", "Keep custom 5123")
assert output.page_count == source.page_count == 2
for i in range(source.page_count):
    assert output[i].cropbox == source[i].cropbox and output[i].rotation == source[i].rotation
    assert output[i].mediabox == source[i].mediabox and output[i].get_text() == source[i].get_text()
def xref_object(doc, i):
    try:
        return doc.xref_object(i, compressed=True)
    except RuntimeError as err:
        if "cannot find object in xref" not in str(err):
            raise
        return ""
def emitted(doc):
    for i in range(1, doc.xref_length()):
        obj = xref_object(doc, i)
        if not obj:
            continue
        yield obj.encode("utf-8")
        if doc.xref_is_stream(i):
            yield doc.xref_stream(i) or b""
def contains_meta(parts, token):
    utf16 = b"\xfe\xff" + token.encode("utf-16-be")
    hexstr = utf16.hex().encode()
    return any(token.encode("utf-8") in p or utf16 in p or hexstr in re.sub(rb"\s+", b"", p.lower()) for p in parts)
in_parts, out_parts = list(emitted(source)), list(emitted(output))
for token in [title, author]:
    assert contains_meta(in_parts, token), ("fixture does not contain token", token)
    assert not contains_meta(out_parts, token), ("serialized object or decoded stream retains token", token)
    assert not contains_meta([open(sys.argv[2], "rb").read()], token), ("raw output retains token", token)
assert old_ref >= output.xref_length() or xref_object(output, old_ref).strip() in {"", "null"}, old_ref
`, join(dir,'source.pdf'), join(dir,'result.pdf'), title, author, String(authorRef.objectNumber)], {stdio:'pipe'})
  } finally { await rm(dir,{recursive:true,force:true}) }
  await editor.getByRole('checkbox',{name:'Remove title'}).uncheck()
  await expect(editor.getByRole('textbox',{name:'New title'})).toBeEnabled()
  await expect(editor.getByRole('button',{name:'Download PDF copy'})).toHaveCount(0)
})

test('XMP and locked files stay inspection-only', async ({ page }) => {
  await page.goto('doc-info/')
  const input = page.locator('input[type=file]')
  const editor = page.getByRole('region',{name:'Edit title and author',exact:true})
  for (const [name, buffer] of [
    ['xmp.pdf', await synthetic(true)],
    ['locked.pdf', await readFile('../fixtures/pdf/F-010-encrypted-aes256.pdf')],
  ] as const) {
    await input.setInputFiles({name,mimeType:'application/pdf',buffer})
    await page.getByRole('button',{name:'Inspect PDF',exact:true}).click()
    await expect(editor).toContainText('inspection only')
    await expect(editor.getByRole('button',{name:'Prepare PDF copy'})).toHaveCount(0)
  }
})
