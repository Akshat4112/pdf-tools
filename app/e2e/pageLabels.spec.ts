import { expect,test } from '@playwright/test'
import { PDFDocument, PDFName, PDFNumber, degrees,rgb } from 'pdf-lib'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { installPrivacyAudit } from './helpers/privacyAudit'

test('page labels restart in the reader, without painting numbers or changing rotated pages',async({page,context})=>{
  const pdf=await PDFDocument.create()
  for(let i=0;i<5;i++) {
    const p=pdf.addPage([230+i,200+i])
    p.drawText(`Page contents ${i+1}`,{x:36,y:120,size:15,color:rgb(i/6,.1,.6)})
    if(i===1){p.setCropBox(20,25,160,130);p.setRotation(degrees(90));p.node.set(PDFName.of('UserUnit'),PDFNumber.of(2))}
    if(i===3)p.setRotation(degrees(180))
  }
  const bytes=Buffer.from(await pdf.save())
  const audit=await installPrivacyAudit(page,context,'page-numbers')
  await page.goto('page-numbers/')
  await expect(page.getByRole('heading',{name:'Page numbers',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Edit PDF page labels'}).click()
  await expect(page.getByRole('heading',{name:'PDF page labels',exact:true})).toBeVisible()
  const baseline=await audit.snapshot()
  await page.locator('input[type=file]').setInputFiles({name:'intro.pdf',mimeType:'application/pdf',buffer:bytes})
  const first=page.getByRole('group',{name:'Section 1',exact:true})
  await first.getByLabel('Label style').selectOption('r')
  await page.getByRole('button',{name:'Add a section'}).click()
  const next=page.getByRole('group',{name:'Section 2',exact:true})
  await next.getByLabel('First source page').fill('4')
  await next.getByLabel('Prefix (optional unless prefix-only)').fill('Kapitel ')
  await expect(page.getByText('Source page 3:',{exact:false})).toContainText('iii')
  await expect(page.getByText('Source page 4:',{exact:false})).toContainText('Kapitel 1')
  await page.getByRole('button',{name:'Save labeled PDF'}).click()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Download intro-labeled.pdf/}).click()])
  const dir=await mkdtemp(join(tmpdir(),'page-label-e2e.'))
  try{
    await writeFile(join(dir,'source.pdf'),bytes)
    await download.saveAs(join(dir,'output.pdf'))
    execFileSync('python3',['-c',`
import pymupdf, sys
source, out = [pymupdf.open(x) for x in sys.argv[1:]]
assert len(out) == len(source) == 5
assert [p.get_label() for p in out] == ['i','ii','iii','Kapitel 1','Kapitel 2'], [p.get_label() for p in out]
for p, q in zip(source, out):
    assert (p.rotation, p.rect, p.cropbox, p.mediabox) == (q.rotation, q.rect, q.cropbox, q.mediabox)
    assert p.read_contents() == q.read_contents()
    assert p.get_pixmap().samples == q.get_pixmap().samples
    assert p.get_text() == q.get_text()
`,join(dir,'source.pdf'),join(dir,'output.pdf')],{stdio:'pipe'})
  }finally{await rm(dir,{recursive:true,force:true})}
  await page.getByRole('button',{name:'Start over'}).click()
  await expect(page.getByRole('button',{name:'Save labeled PDF'})).toBeDisabled()
  await audit.assertPrivate(baseline)
  await audit.assertClean()
  await page.getByRole('button',{name:'Visible page numbers'}).click()
  await expect(page.getByRole('button',{name:'Apply page numbers'})).toBeDisabled()
})

test('page labels refuses an out-of-order start and a signed-marked document',async({page})=>{
  const pdf=await PDFDocument.create()
  for(let i=0;i<2;i++)pdf.addPage()
  const source=await pdf.save()
  pdf.catalog.set(PDFName.of('AcroForm'),pdf.context.obj({Fields:[],SigFlags:1}))
  const signed=await pdf.save()
  await page.goto('page-numbers/')
  await page.getByRole('button',{name:'Edit PDF page labels'}).click()
  const files=page.locator('input[type=file]')
  await files.setInputFiles({name:'ordinary.pdf',mimeType:'application/pdf',buffer:Buffer.from(source)})
  await page.getByRole('button',{name:'Add a section'}).click()
  await page.getByRole('group',{name:'Section 2'}).getByLabel('First source page').fill('1')
  await expect(page.getByText('Section pages must be unique', { exact:false })).toBeVisible()
  await expect(page.getByRole('button',{name:'Save labeled PDF'})).toBeDisabled()
  await files.setInputFiles({name:'synthetic-signature-indicator.pdf',mimeType:'application/pdf',buffer:Buffer.from(signed)})
  await expect(page.getByRole('alert')).toContainText('Signed PDFs cannot be relabeled')
  await expect(page.getByRole('button',{name:'Save labeled PDF'})).toBeDisabled()
})
