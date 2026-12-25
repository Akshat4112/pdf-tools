import { test,expect } from '@playwright/test'
import { PDFDocument,PDFName,PDFString,StandardFonts,degrees } from 'pdf-lib'
import { mkdtemp,writeFile,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { installPrivacyAudit } from './helpers/privacyAudit'

async function fixture(label:string,rotations:number[]){
  const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica)
  for(const [i,rotation] of rotations.entries()){
    const page=doc.addPage([300,200]);page.setCropBox(15,10,270,180);page.setRotation(degrees(rotation));page.drawText(label+' '+(i+1),{x:105,y:100,size:11,font})
  }
  doc.catalog.set(PDFName.of('PageLabels'),doc.context.obj({Nums:[0,{P:PDFString.of('Original-'),S:'D'}]}))
  return Buffer.from(await doc.save())
}
test('batch Bates sequence follows reviewed reorder, independently verifies every downloaded page and preserves originals',async({page,context},info)=>{
  if(info.project.name.includes('mobile'))await page.setViewportSize({width:320,height:780})
  const audit=await installPrivacyAudit(page,context,'page-numbers')
  await page.goto('page-numbers/')
  const baseline=await audit.snapshot()
  await page.getByRole('button',{name:'Batch Bates numbering'}).click()
  const a=await fixture('ALPHA',[0,90]),b=await fixture('BETA',[180,270]),originalA=Buffer.from(a),originalB=Buffer.from(b)
  await page.locator('input[type=file]').setInputFiles([{name:'alpha.pdf',mimeType:'application/pdf',buffer:a},{name:'beta.pdf',mimeType:'application/pdf',buffer:b}])
  await page.getByRole('button',{name:'Move earlier: beta.pdf'}).click()
  await page.getByLabel('Prefix',{exact:true}).fill('CASE-')
  await page.getByLabel('Suffix',{exact:true}).fill('-A')
  await page.getByLabel('Starting number',{exact:true}).fill('98')
  await page.getByLabel('Zero padding (digits)',{exact:true}).fill('3')
  await page.getByRole('button',{name:'Review Bates sequence'}).click()
  const preview=page.getByRole('region',{name:'Bates sequence preview'})
  await expect(preview).toContainText('CASE-098-A to CASE-099-A')
  await expect(preview).toContainText('CASE-100-A to CASE-101-A')
  expect(await preview.locator('strong').allTextContents()).toEqual(['beta.pdf','alpha.pdf'])
  await expect(preview).toContainText('01-beta-bates.pdf')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await page.getByRole('button',{name:'Create verified Bates ZIP'}).click()
  await expect(page.getByRole('region',{name:'Results',exact:true})).toBeVisible()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Download /}).click()])
  expect(download.suggestedFilename()).toBe('batch-bates-numbered.zip')
  const dir=await mkdtemp(join(tmpdir(),'batch-bates-'))
  try{
    await writeFile(join(dir,'a.pdf'),a);await writeFile(join(dir,'b.pdf'),b);await download.saveAs(join(dir,'numbered.zip'))
    execFileSync('python3',['-c',`
import pymupdf as p,sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.namelist()==['01-beta-bates.pdf','02-alpha-bates.pdf']
 assert z.testzip() is None
 for k,(source,name) in enumerate(zip(sys.argv[2:],z.namelist())):
  original=p.open(source); out=p.open(stream=z.read(name),filetype='pdf')
  assert len(original)==len(out)==2
  assert original.get_page_labels()==out.get_page_labels()
  for i,(before,after) in enumerate(zip(original,out)):
   assert (before.mediabox,before.cropbox,before.rotation)==(after.mediabox,after.cropbox,after.rotation)
   stamp='CASE-%03d-A'%(98+2*k+i)
   hits=after.search_for(stamp); assert len(hits)==1,(stamp,hits)
   assert before.get_text().strip() in after.get_text()
   bbox=hits[0]*after.rotation_matrix
   assert abs(bbox.x1-(after.rect.width-18))<5 and abs(bbox.y1-(after.rect.height-18))<8,(stamp,bbox,after.rect)
   assert bbox.x0>=0 and bbox.y0>=0 and bbox.x1<=after.rect.width and bbox.y1<=after.rect.height
   old=before.get_pixmap();new=after.get_pixmap()
   assert (old.width,old.height)==(new.width,new.height)
   # No original page pixels outside the conservative stamp area change.
   for y in range(old.height):
    for x in range(old.width):
     if x<bbox.x0-3 or x>bbox.x1+3 or y<bbox.y0-3 or y>bbox.y1+3:
      assert old.pixel(x,y)==new.pixel(x,y),(stamp,x,y)
`,join(dir,'numbered.zip'),join(dir,'b.pdf'),join(dir,'a.pdf')],{stdio:'pipe'})
    expect(a).toEqual(originalA);expect(b).toEqual(originalB)
  }finally{await rm(dir,{recursive:true,force:true})}
  await audit.assertPrivate(baseline)
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await audit.assertClean()
  await page.getByRole('button',{name:'Visible page numbers'}).click()
  await expect(page.getByRole('button',{name:'Apply page numbers'})).toBeVisible()
  await page.getByRole('button',{name:'Edit PDF page labels'}).click()
  await expect(page.getByRole('heading',{name:'PDF page labels'})).toBeVisible()
})
test('batch Bates refuses searchable collisions and overflow before any download',async({page})=>{
  await page.goto('page-numbers/')
  await page.getByRole('button',{name:'Batch Bates numbering'}).click()
  await page.locator('input[type=file]').setInputFiles([{name:'a.pdf',mimeType:'application/pdf',buffer:await fixture('ALPHA',[0])},{name:'b.pdf',mimeType:'application/pdf',buffer:await fixture('BATES-000002',[0])}])
  await page.getByRole('button',{name:'Review Bates sequence'}).click()
  await expect(page.getByText('A proposed Bates identifier already occurs in the searchable text of this batch. Change the sequence or prefix.')).toBeVisible()
  await expect(page.getByRole('button',{name:'Create verified Bates ZIP'})).toHaveCount(0)
  await page.getByLabel('Starting number',{exact:true}).fill('9')
  await page.getByLabel('Zero padding (digits)',{exact:true}).fill('1')
  await page.getByRole('button',{name:'Review Bates sequence'}).click()
  await expect(page.getByText('The sequence overflows the selected padding. Increase padding or lower the starting number.')).toBeVisible()
  await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
})
