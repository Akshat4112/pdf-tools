import { test,expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { PDFDocument,PDFHexString,PDFName } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { installPrivacyAudit } from './helpers/privacyAudit'

const source=()=>readFile('../fixtures/pdf/F-014-outline.pdf')

test('bookmarks preview exact depth, sanitized ordered ranges, and independent ZIP/PDF content',async({page,context})=>{
  const audit=await installPrivacyAudit(page,context,'split')
  await page.goto('split/')
  const baseline=await audit.snapshot()
  const toggle=page.getByRole('button',{name:'Split by bookmarks instead'})
  await toggle.click()
  await expect(page.getByRole('heading',{name:'Split PDF by bookmarks'})).toBeFocused()
  const limitation='This mode rejects all page annotations, including external links. New PDFs are not redaction or sanitization; shared resources or hidden data may remain. Review before sharing.'
  await expect(page.getByRole('note').filter({hasText:limitation})).toBeVisible()
  await page.getByRole('button',{name:'Back to ordinary Split'}).click()
  await expect(toggle).toBeFocused()
  await toggle.click()
  await page.locator('input[type=file]').setInputFiles({name:'outline.pdf',mimeType:'application/pdf',buffer:await source()})
  const preview=page.getByRole('region',{name:'Bookmark section preview'})
  await expect(preview.getByRole('listitem')).toHaveText(['1-Part One.pdf · Pages 1–3','2-Part Two.pdf · Pages 4–6'])
  await page.getByLabel('Bookmark depth',{exact:true}).selectOption('2')
  await expect(preview.getByRole('listitem')).toHaveText([
    '1-Opening-pages.pdf · Pages 1–1','2-Section A.pdf · Pages 2–2','3-Section B.pdf · Pages 3–4','4-Section C.pdf · Pages 5–6',
  ])
  await page.getByRole('button',{name:'Split at bookmarks',exact:true}).click()
  const results=page.getByRole('region',{name:'Results',exact:true})
  await expect(results).toBeVisible()
  await expect(results).toContainText(limitation)
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Download /}).click()])
  expect(download.suggestedFilename()).toBe('outline-bookmarks.zip')
  execFileSync('python3',['-c',`
import pymupdf,zipfile,sys
source=pymupdf.open(sys.argv[1])
expected={'1-Opening-pages.pdf':(1,1),'2-Section A.pdf':(2,2),'3-Section B.pdf':(3,4),'4-Section C.pdf':(5,6)}
with zipfile.ZipFile(sys.argv[2]) as output:
    assert output.namelist()==list(expected) and output.testzip() is None
    for name,(start,end) in expected.items():
        with pymupdf.open(stream=output.read(name),filetype='pdf') as part:
            assert len(part)==end-start+1
            assert not part.get_toc(), 'Input outline should not be carried into partial documents'
            for i,n in enumerate(range(start,end+1)):
                assert part[i].get_text()==source[n-1].get_text()==f'OUTLINE-PAGE-{n:02d}\\n'
                assert part[i].mediabox==source[n-1].mediabox
`,'../fixtures/pdf/F-014-outline.pdf',(await download.path())!],{stdio:'pipe'})
  await audit.assertPrivate(baseline)
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await audit.assertClean()
})

async function duplicateFixture(){
  const pdf=await PDFDocument.create(),first=pdf.addPage(),second=pdf.addPage()
  const N=PDFName.of,root=pdf.context.obj({Type:'Outlines',Count:2}),rootRef=pdf.context.register(root)
  const a=pdf.context.obj({Title:PDFHexString.fromText('../Same'),Parent:rootRef,Dest:[first.ref,N('Fit')]}),aRef=pdf.context.register(a)
  const b=pdf.context.obj({Title:PDFHexString.fromText('Same'),Parent:rootRef,Dest:[first.ref,N('Fit')],Prev:aRef}),bRef=pdf.context.register(b)
  a.set(N('Next'),bRef);root.set(N('First'),aRef);root.set(N('Last'),bRef);pdf.catalog.set(N('Outlines'),rootRef)
  second.drawText('untargeted')
  return Buffer.from(await pdf.save())
}
test('duplicate targets are not silently dropped or deduplicated',async({page})=>{
  await page.goto('split/')
  await page.getByRole('button',{name:'Split by bookmarks instead'}).click()
  await page.locator('input[type=file]').setInputFiles({name:'duplicate.pdf',mimeType:'application/pdf',buffer:await duplicateFixture()})
  await expect(page.getByText(/contains duplicate, unresolved or out-of-order page targets/)).toBeVisible()
  await expect(page.getByRole('button',{name:'Split at bookmarks'})).toBeDisabled()
  await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
})

for(const item of [
  {path:'de/split/',toggle:'Stattdessen nach Lesezeichen teilen',depth:'Lesezeichenebene',section:'Abschnittsvorschau',pages:'Seiten',action:'An Lesezeichen teilen',limitation:'Dieser Modus lehnt alle Seitenanmerkungen ab, einschließlich externer Links. Neue PDFs sind keine Schwärzung oder Bereinigung; gemeinsame Ressourcen oder verborgene Daten können erhalten bleiben. Prüfe die Datei vor der Weitergabe.'},
  {path:'es/split/',toggle:'Dividir por marcadores en su lugar',depth:'Nivel de marcadores',section:'Vista previa de secciones',pages:'Páginas',action:'Dividir en los marcadores',limitation:'Este modo rechaza todas las anotaciones de página, incluidos los enlaces externos. Los PDF nuevos no son una redacción ni una limpieza segura; pueden conservar recursos compartidos o datos ocultos. Revisa antes de compartir.'},
]){
  test(`bookmark split preview is localized (${item.path})`,async({page})=>{
    await page.goto(item.path)
    await page.getByRole('button',{name:item.toggle}).click()
    await expect(page.getByRole('note').filter({hasText:item.limitation})).toBeVisible()
    await page.locator('input[type=file]').setInputFiles({name:'outline.pdf',mimeType:'application/pdf',buffer:await source()})
    await page.getByLabel(item.depth,{exact:true}).selectOption('2')
    const preview=page.getByRole('region',{name:item.section})
    await expect(preview.getByText(`1-Opening-pages.pdf · ${item.pages} 1–1`)).toBeVisible()
    await expect(page.getByRole('button',{name:item.action})).toBeEnabled()
  })
}
