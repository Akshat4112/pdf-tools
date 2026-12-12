import { test, expect, type Page } from '@playwright/test'
import { PDFDocument, PDFName, degrees, rgb } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function fixture() {
  const doc = await PDFDocument.create()
  for (const [i, rotation] of [0,90,180,270,0].entries()) {
    const w = i % 2 ? 300 : 180, h = i % 2 ? 150 : 220
    const page = doc.addPage([w+34,h+42])
    page.setCropBox(17,21,w,h)
    page.setRotation(degrees(rotation))
    page.drawRectangle({x:0,y:0,width:w+34,height:h+42,color:rgb(0.7,0,0.7)})
    for (let k=0;k<4;k++) page.drawRectangle({
      x: 17 + (k%2)*w/2,y:21+Math.floor(k/2)*h/2,width:w/2,height:h/2,
      color:rgb((i+1)/7,(k+1)/5,0.2),
    })
    page.drawText(`SOURCE-${i+1}`,{x:22,y:28,size:10,color:rgb(0,0,0)})
  }
  return Buffer.from(await doc.save())
}

const combo = (page:Page,name:string) => page.getByRole('combobox',{name,exact:true})
async function inspectPreview(page:Page) {
  await expect(page.getByText('Preview ready',{exact:true})).toBeVisible()
  return page.locator('.print-slot').evaluateAll(elements => elements.map(el => {
    const r=el.getBoundingClientRect(), parent=el.parentElement!.getBoundingClientRect()
    return [Number((el as HTMLElement).dataset.sourcePage),(r.x-parent.x)/parent.width,(r.y-parent.y)/parent.height,r.width/parent.width,r.height/parent.height]
  }))
}

const CHECK = `
import json, math, sys
import pymupdf as p
src, out = p.open(sys.argv[1]), p.open(sys.argv[2])
per, w, h, m, columns = json.loads(sys.argv[3])
preview = json.loads(sys.argv[4])
rows = per // columns
cw = (w-2*m-(columns-1)*12)/columns
ch = (h-2*m-(rows-1)*12)/rows
assert len(out)==math.ceil(len(src)/per)
for si,(dest,preview_slots) in enumerate(zip(out,preview,strict=True)):
    assert abs(dest.rect.width-w)<0.01 and abs(dest.rect.height-h)<0.01 and dest.rotation == 0
    assert len(preview_slots) == min(per,len(src)-si*per)
    dest_img=dest.get_pixmap()
    for j,(num,px,py,pw,ph) in enumerate(preview_slots):
        assert num == si*per+j+1
        source=src[num-1]
        z=min(cw/source.rect.width,ch/source.rect.height)
        dw,dh=source.rect.width*z,source.rect.height*z
        dx=m+(j%columns)*(cw+12)+(cw-dw)/2
        dy=m+(j//columns)*(ch+12)+(ch-dh)/2
        assert all(abs(a-b)<0.0002 for a,b in zip((px,py,pw,ph),(dx/w,dy/h,dw/w,dh/h))), preview_slots
        source_img=source.get_pixmap()
        for u,v in [(0.23,0.24),(0.73,0.24),(0.23,0.73),(0.73,0.73)]:
            actual=dest_img.pixel(round(dx+dw*u),round(dy+dh*v))
            expected=source_img.pixel(round(source.rect.width*u),round(source.rect.height*v))
            assert all(abs(a-b)<=3 for a,b in zip(actual,expected)),(num,u,v,actual,expected)
        assert f'SOURCE-{num}' in dest.get_text()
    assert dest_img.pixel(5,5) == (255,255,255)
    if len(preview_slots) < per:
        j=len(preview_slots)
        assert dest_img.pixel(round(m+(j%columns)*(cw+12)+cw/2),round(m+(j//columns)*(ch+12)+ch/2)) == (255,255,255)
`;

test('preview and printable PDF agree on rotated cropped vectors, paper, margins, order and empty slots',async({page,baseURL})=>{
  test.setTimeout(60_000)
  const external: string[] = []
  page.on('request',req=>{ if (!req.url().startsWith('blob:') && !req.url().startsWith(baseURL!)) external.push(req.url()) })
  await page.goto('print-layout/')
  const bytes=await fixture()
  await page.locator('input[type=file]').setInputFiles({name:'synthetic.pdf',mimeType:'application/pdf',buffer:bytes})
  const apply=page.getByRole('button',{name:'Create printable PDF',exact:true})
  const margin=page.getByRole('spinbutton',{name:'Outer margin (pt)',exact:true})
  await margin.fill('145')
  await expect(apply).toBeDisabled()
  await expect(page.getByRole('alert')).toContainText('0 to 144 pt')
  await margin.fill('36')
  const dir=await mkdtemp(join(tmpdir(),'print-layout-'))
  try {
    await writeFile(join(dir,'source.pdf'),bytes)
    for (const first of [true,false]) {
      if (!first) await page.getByRole('button',{name:'Adjust settings',exact:true}).click()
      const per=first?4:2, columns=2, w=first?210*72/25.4:792, h=first?297*72/25.4:612
      await combo(page,'Pages per sheet').selectOption(String(per))
      await combo(page,'Paper size').selectOption(first?'a4':'letter')
      await combo(page,'Orientation').selectOption(first?'portrait':'landscape')
      const positions=[]
      for(let i=0;i<Math.ceil(5/per);i++){
        await combo(page,'Preview sheet').selectOption(String(i))
        positions.push(await inspectPreview(page))
      }
      await apply.click()
      const [download] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Download /}).click()])
      expect(download.suggestedFilename()).toBe(`synthetic-${per}-up.pdf`)
      const path=join(dir,`out-${per}.pdf`);await download.saveAs(path)
      execFileSync('qpdf',['--check',path],{stdio:'pipe'})
      execFileSync('python3',['-c',CHECK,join(dir,'source.pdf'),path,JSON.stringify([per,w,h,36,columns]),JSON.stringify(positions)],{stdio:'pipe'})
    }
  } finally {await rm(dir,{recursive:true,force:true})}
  expect(external).toEqual([])
})

test('interactive and signed PDF refuses the operation with no result',async({page})=>{
  await page.goto('print-layout/')
  const pdf=await PDFDocument.create()
  pdf.addPage()
  pdf.catalog.set(PDFName.of('AcroForm'),pdf.context.obj({Fields:[],SigFlags:1}))
  await page.locator('input[type=file]').setInputFiles({name:'form.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())})
  await expect(page.getByRole('alert')).toContainText('Interactive or digitally signed PDFs are not supported')
  await expect(page.getByRole('button',{name:'Create printable PDF',exact:true})).toBeDisabled()
  await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
})

test('keyboard users return to the print settings or file picker from the result', async ({ page }) => {
  await page.goto('print-layout/')
  const choose = page.getByRole('button', { name: 'Choose files', exact: true })
  const apply = page.getByRole('button', { name: 'Create printable PDF', exact: true })
  const pages = combo(page, 'Pages per sheet')
  const download = page.getByRole('button', { name: /^Download / })
  await expect(choose).not.toBeFocused()
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetic-keyboard.pdf', mimeType: 'application/pdf', buffer: await fixture(),
  })
  await pages.selectOption('4')
  await apply.press('Enter')
  await expect(download).toBeVisible()
  await page.getByRole('button', { name: 'Adjust settings', exact: true }).press('Enter')
  await expect(pages).toBeFocused()
  await expect(pages).toHaveValue('4')
  await expect(download).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(combo(page, 'Paper size')).toBeFocused()
  await apply.press('Enter')
  await expect(download).toBeVisible()
  await page.getByRole('button', { name: 'Start over', exact: true }).press('Enter')
  await expect(choose).toBeFocused()
  await expect(page.getByText('synthetic-keyboard.pdf', { exact: true })).toHaveCount(0)
  await expect(download).toHaveCount(0)
  await expect(apply).toBeDisabled()
})
