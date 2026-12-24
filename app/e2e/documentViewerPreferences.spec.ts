import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument, PDFName, degrees, rgb } from 'pdf-lib'
import { explicitSignatureFixture,indirectStreamLengthFixture } from '../src/__tests__/rewriteSafetyFixtures'

async function synthetic(action = false) {
  const pdf = await PDFDocument.create(), first = pdf.addPage([320,480]), second = pdf.addPage([480,320])
  first.drawText('First viewer preference fixture',{x:20,y:200,size:13}); second.drawText('Second viewer preference fixture',{x:20,y:150,size:13})
  first.drawRectangle({x:20,y:80,width:65,height:40,color:rgb(0.9,0.2,0.1)})
  second.setRotation(degrees(90)); first.setCropBox(2, 4, 310, 460)
  pdf.setTitle('Unchanged title'); pdf.setSubject('Unchanged subject')
  if (action) pdf.catalog.set(PDFName.of('OpenAction'), pdf.context.obj({ S:'Named', N:'NextPage' }))
  return Buffer.from(await pdf.save())
}

test('verify viewer preferences download with independent PDF reader and identical page rendering', async ({ page }) => {
  const external: string[] = []
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1' || ['blob:', 'data:'].includes(url.protocol)) return route.continue()
    external.push(url.origin); return route.abort()
  })
  const original = await synthetic(), before = Buffer.from(original)
  await page.goto('doc-info/')
  await page.locator('input[type=file]').setInputFiles({ name:'view-source.pdf', mimeType:'application/pdf', buffer:original })
  await page.getByRole('button',{name:'Inspect PDF',exact:true}).click()
  const editor = page.getByRole('region',{name:'Initial PDF viewer preferences'})
  const prepare = editor.getByRole('button',{name:'Prepare viewer preferences copy'})
  await expect(editor).toContainText('PDF readers can ignore these hints')
  await expect(prepare).toBeDisabled()
  await expect(editor.getByRole('spinbutton',{name:'Opening page',exact:true})).toBeDisabled()
  await editor.getByRole('checkbox',{name:'Set opening page and zoom'}).focus()
  await page.keyboard.press('Space')
  const opening = editor.getByRole('spinbutton',{name:'Opening page',exact:true})
  await opening.fill('0'); await expect(opening).toHaveAttribute('aria-invalid','true'); await expect(prepare).toBeDisabled()
  await opening.fill('2')
  await editor.getByRole('combobox',{name:'Opening zoom'}).selectOption('150')
  await editor.getByRole('combobox',{name:'Opening page layout'}).selectOption('TwoColumnRight')
  await editor.getByRole('combobox',{name:'Opening navigation pane'}).selectOption('UseThumbs')
  await expect(prepare).toBeEnabled(); await prepare.click()
  await expect(editor.getByRole('status')).toContainText('Verified viewer preferences copy')
  const [download] = await Promise.all([page.waitForEvent('download'), editor.getByRole('button',{name:'Download viewer preferences copy'}).click()])
  expect(download.suggestedFilename()).toBe('view-source-viewer-preferences.pdf')
  expect(original).toEqual(before); expect(external).toEqual([])
  const dir = await mkdtemp(join(tmpdir(), 'pdf-viewer-preferences-'))
  try {
    const inPath = join(dir,'source.pdf'), outPath = join(dir,'output.pdf')
    await writeFile(inPath,original); await download.saveAs(outPath)
    execFileSync('qpdf',['--check',outPath],{stdio:'pipe'})
    execFileSync('python3',['-c',String.raw`
import pymupdf, re, sys
src, out = [pymupdf.open(path) for path in sys.argv[1:]]
assert src.page_count == out.page_count == 2
assert 'First viewer preference fixture' in src[0].get_text() and 'Second viewer preference fixture' in src[1].get_text()
assert out.metadata['title'] == src.metadata['title'] == 'Unchanged title'
assert out.metadata['subject'] == src.metadata['subject'] == 'Unchanged subject'
root = out.pdf_catalog()
assert out.xref_get_key(root, 'PageLayout') == ('name', '/TwoColumnRight')
assert out.xref_get_key(root, 'PageMode') == ('name', '/UseThumbs')
kind, action = out.xref_get_key(root, 'OpenAction')
assert kind == 'array' and re.fullmatch(r'\[\s*' + str(out[1].xref) + r'\s+0\s+R\s*/XYZ\s+null\s+null\s+1\.5\s*\]', action), action
for p, q in zip(src, out):
    assert p.mediabox == q.mediabox and p.cropbox == q.cropbox and p.rotation == q.rotation
    assert p.get_text() == q.get_text()
    a, b = p.get_pixmap(), q.get_pixmap()
    assert a.width == b.width and a.height == b.height and a.samples == b.samples
`,inPath,outPath],{stdio:'pipe'})
  } finally { await rm(dir,{recursive:true,force:true}) }
  const saved = await readFile((await download.path())!)
  await editor.getByRole('combobox',{name:'Opening zoom'}).selectOption('Fit')
  await expect(editor.getByRole('button',{name:'Download viewer preferences copy'})).toHaveCount(0)
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await expect(editor).toHaveCount(0)
  // The application Reader deliberately uses its own defaults, not document-controlled hints.
  await page.goto('reader/')
  await page.locator('input[type=file]').setInputFiles({name:'verified.pdf',mimeType:'application/pdf',buffer:saved})
  await expect(page.getByRole('button',{name:'Go',exact:true})).toBeEnabled()
  await expect(page.getByLabel('Page',{exact:true})).toHaveValue('1')
  await expect(page.getByRole('combobox',{name:'Zoom',exact:true})).toHaveValue('page-width')
  await expect(page.getByRole('button',{name:'Bookmarks and links'})).toHaveAttribute('aria-expanded','false')
  expect(external).toEqual([])
})

test('refuse unsupported opening action without download and allow clearing the requested opening change', async ({page}) => {
  await page.goto('doc-info/')
  await page.locator('input[type=file]').setInputFiles({name:'action.pdf',mimeType:'application/pdf',buffer:await synthetic(true)})
  await page.getByRole('button',{name:'Inspect PDF',exact:true}).click()
  const editor = page.getByRole('region',{name:'Initial PDF viewer preferences'})
  await editor.getByRole('checkbox',{name:'Set opening page and zoom'}).check()
  await editor.getByRole('button',{name:'Prepare viewer preferences copy'}).click()
  await expect(editor.getByRole('alert')).toContainText('unsupported document structures or opening actions')
  await expect(editor.getByRole('button',{name:'Download viewer preferences copy'})).toHaveCount(0)
  await editor.getByRole('checkbox',{name:'Set opening page and zoom'}).uncheck()
  await expect(editor.getByRole('alert')).toHaveCount(0)
  await expect(editor.getByRole('button',{name:'Prepare viewer preferences copy'})).toBeDisabled()
})


test('refuse explicit parsed signature indicators and indirect stream length ambiguity without exposing a copy',async({page})=>{
  for(const [bytes,expected] of [[await explicitSignatureFixture(0),'digital signature indicator'],[indirectStreamLengthFixture(),'cannot be safely rewritten']] as const){
    await page.goto('doc-info/')
    await page.locator('input[type=file]').setInputFiles({name:'guard.pdf',mimeType:'application/pdf',buffer:Buffer.from(bytes)})
    await page.getByRole('button',{name:'Inspect PDF',exact:true}).click()
    const editor=page.getByRole('region',{name:'Initial PDF viewer preferences'})
    // The independent summary parser can miss synthetic/invalid CMS indicators.
    await expect(editor).toBeVisible()
    const layout=editor.getByRole('combobox',{name:'Opening page layout'})
    if(await layout.count()){await layout.selectOption('SinglePage');await editor.getByRole('button',{name:'Prepare viewer preferences copy'}).click();await expect(editor.getByRole('alert')).toContainText(expected)}
    else await expect(editor).toContainText('requires a readable, unencrypted PDF with no digital signature indicators')
    await expect(editor.getByRole('button',{name:'Download viewer preferences copy'})).toHaveCount(0)
  }
})
