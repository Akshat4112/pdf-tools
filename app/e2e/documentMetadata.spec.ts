import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib'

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
