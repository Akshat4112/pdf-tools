import { test,expect } from '@playwright/test'
import { PDFDocument,degrees,rgb } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdtemp,readFile,rm,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installPrivacyAudit } from './helpers/privacyAudit'

async function scanFixture(){
  const pdf=await PDFDocument.create()
  const image=await pdf.embedJpg(await readFile('../fixtures/images/F-007-photo.jpg'))
  for(const [i,rawWidth,rawHeight] of [[0,240,180],[1,180,200],[2,200,180],[3,180,220]]){
    const page=pdf.addPage([300,340]);page.setMediaBox(-10,-20,300,340)
    page.setCropBox(25,35,rawWidth,rawHeight);page.setRotation(degrees(i*90))
    // A real raster resource plus asymmetric nonuniform marks make swaps/geometry errors visible.
    page.drawImage(image,{x:25,y:35,width:rawWidth,height:rawHeight})
    for(let n=0;n<6;n++)page.drawRectangle({x:30+n*20,y:39+n*16,width:12,height:10,color:rgb((n+1)/7,(i+1)/5,1-n/7)})
  }
  return Buffer.from(await pdf.save())
}

test('facing-page crop previews off-center gutter and independently reopens two correctly ordered pages per rotated scan',async({page,context})=>{
  const audit=await installPrivacyAudit(page,context,'crop')
  await page.goto('crop/')
  const baseline=await audit.snapshot()
  const toggle=page.getByRole('button',{name:'Split facing-page scans instead'})
  await toggle.click()
  await expect(page.getByRole('heading',{name:'Split facing-page scans'})).toBeFocused()
  await page.getByRole('button',{name:'Back to crop margins'}).click()
  await expect(toggle).toBeFocused()
  await toggle.click()
  const source=await scanFixture()
  await page.locator('input[type=file]').setInputFiles({name:'spreads.pdf',mimeType:'application/pdf',buffer:source})
  await expect(page.getByText('Spread preview ready',{exact:true})).toBeVisible()
  await expect(page.getByRole('note').filter({hasText:'This is not redaction.'})).toBeVisible()
  const run=page.getByRole('button',{name:'Split facing pages',exact:true})
  const divider=page.getByLabel('Divider position (% from left)')
  const gutter=page.getByLabel('Gutter width (% of spread)')
  await divider.fill('40');await gutter.fill('90')
  await expect(run).toBeDisabled()
  await gutter.fill('10')
  await page.getByLabel('Reading order').selectOption('right-left')
  await expect(page.getByText('Right: 132 × 180 pt · Left: 84 × 180 pt',{exact:true})).toBeVisible()
  const band=page.getByTestId('facing-gutter')
  await expect(band).toBeVisible()
  const [offset,width]=await band.evaluate(el=>{const box=el.getBoundingClientRect(),parent=el.parentElement!.getBoundingClientRect();return [(box.left-parent.left)/parent.width,box.width/parent.width]})
  expect(offset).toBeCloseTo(.35,2);expect(width).toBeCloseTo(.10,2)
  await page.getByLabel('Preview spread').selectOption('2')
  await expect(page.getByText('Spread preview ready',{exact:true})).toBeVisible()
  await expect(page.getByText('Right: 110 × 180 pt · Left: 70 × 180 pt',{exact:true})).toBeVisible()
  await expect(run).toBeEnabled()
  await run.click()
  await expect(page.getByRole('region',{name:'Results',exact:true})).toBeVisible()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Download /}).click()])
  expect(download.suggestedFilename()).toBe('spreads-facing-pages.pdf')
  const dir=await mkdtemp(join(tmpdir(),'facing-pages-'))
  try{
    await writeFile(join(dir,'source.pdf'),source)
    await download.saveAs(join(dir,'split.pdf'))
    execFileSync('python3',['-c',`
import pymupdf,sys
original=pymupdf.open(sys.argv[1]); output=pymupdf.open(sys.argv[2])
assert len(output)==2*len(original)==8
for i,src in enumerate(original):
    full=src.get_pixmap()
    for j in range(2):
        dst=output[2*i+j]
        offset=round(full.width*.45) if j==0 else 0
        width=round(full.width*(.55 if j==0 else .35))
        img=dst.get_pixmap()
        assert dst.rotation==src.rotation, (i,j,dst.rotation,src.rotation)
        assert img.width==width and img.height==full.height, (i,j,img.width,img.height,width,full.height)
        # Compare interior sample pixels; tolerate 1 level of raster rounding at image interpolation.
        for x in range(5,img.width-5,11):
            for y in range(5,img.height-5,13):
                assert max(abs(a-b) for a,b in zip(img.pixel(x,y),full.pixel(x+offset,y)))<=1, (i,j,x,y,img.pixel(x,y),full.pixel(x+offset,y))
        # The split is visual cropping: original content streams remain intact.
        assert dst.read_contents()==src.read_contents()
        dst.set_mediabox(src.mediabox)
        dst.set_cropbox(src.cropbox)
        restored=dst.get_pixmap()
        assert restored.samples==full.samples, (i,j)
`,join(dir,'source.pdf'),join(dir,'split.pdf')],{stdio:'pipe'})
  }finally{await rm(dir,{recursive:true,force:true})}
  await audit.assertPrivate(baseline)
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await audit.assertClean()
  await expect(page.locator('canvas')).toHaveCount(0)
})

test('facing-page mode rejects interactive forms before preview or download',async({page})=>{
  await page.goto('crop/')
  await page.getByRole('button',{name:'Split facing-page scans instead'}).click()
  const pdf=await PDFDocument.create(),p=pdf.addPage()
  const field=pdf.getForm().createTextField('example');field.addToPage(p,{x:20,y:20,width:70,height:30})
  await page.locator('input[type=file]').setInputFiles({name:'interactive.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())})
  await expect(page.getByRole('alert')).toContainText('plain unsigned PDFs')
  await expect(page.getByRole('button',{name:'Split facing pages',exact:true})).toBeDisabled()
  await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
})
