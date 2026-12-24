import { test, expect, type Page } from '@playwright/test'
import { PDFDocument, degrees, rgb } from 'pdf-lib'
import { explicitSignatureFixture,indirectStreamLengthFixture } from '../src/__tests__/rewriteSafetyFixtures'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function fixture(count: number) {
  const doc = await PDFDocument.create()
  for (let i=0;i<count;i++) {
    const w=i%2 ? 300:180, h=i%2 ? 150:220
    const page=doc.addPage([w+34,h+42]);page.setCropBox(17,21,w,h);page.setRotation(degrees((i%4)*90))
    page.drawRectangle({x:0,y:0,width:w+34,height:h+42,color:rgb(.7,0,.7)})
    for (let k=0;k<4;k++) page.drawRectangle({x:17+(k%2)*w/2,y:21+Math.floor(k/2)*h/2,width:w/2,height:h/2,color:rgb((i+1)/10,(k+1)/5,.2)})
    page.drawText(`BOOK-${i+1}`,{x:22,y:28,size:10,color:rgb(0,0,0)})
  }
  return Buffer.from(await doc.save())
}
const combo=(page:Page,name:string)=>page.getByRole('combobox',{name,exact:true})
async function preview(page: Page) {
  await expect(page.getByText('Preview ready',{exact:true})).toBeVisible()
  return page.locator('.print-slot').evaluateAll(elements=>elements.map(el=>{
    const rect=el.getBoundingClientRect(), sheet=el.parentElement!.getBoundingClientRect(), data=(el as HTMLElement).dataset
    const canvas=el.querySelector('canvas')!
    return {page:data.sourcePage==='blank'?null:Number(data.sourcePage),rotation:Number(data.printRotation),
      x:(rect.x-sheet.x)/sheet.width,y:(rect.y-sheet.y)/sheet.height,w:rect.width/sheet.width,h:rect.height/sheet.height,
      rendered:canvas.dataset.ready==='true',transform:getComputedStyle(canvas).transform}
  }))
}
const CHECK=String.raw`
import json, sys, re
import pymupdf as p
src,out=p.open(sys.argv[1]),p.open(sys.argv[2])
planned,positions,width,height,margin,flip=json.loads(sys.argv[3])
cw=(width-2*margin-12)/2;ch=height-2*margin
assert len(out)==len(planned)==len(positions)
seen=[]
for i,(side,layout,slots) in enumerate(zip(out,planned,positions,strict=True)):
    assert side.rotation==0 and abs(side.rect.width-width)<0.01 and abs(side.rect.height-height)<0.01
    raster=side.get_pixmap()
    rotation=180 if flip=='long' and i%2 else 0
    for j,(num,preview) in enumerate(zip(layout,slots,strict=True)):
        assert preview['page']==num and preview['rotation']==rotation
        cx=margin+j*(cw+12)
        if num is None:
            assert not preview['rendered']
            assert side.get_pixmap(clip=p.Rect(cx+2,margin+2,cx+cw-2,margin+ch-2)).samples.count(255)==len(side.get_pixmap(clip=p.Rect(cx+2,margin+2,cx+cw-2,margin+ch-2)).samples)
            continue
        seen.append(num);source=src[num-1];source_img=source.get_pixmap()
        z=min(cw/source.rect.width,ch/source.rect.height)
        dw,dh=source.rect.width*z,source.rect.height*z
        dx=cx+(cw-dw)/2;dy=margin+(ch-dh)/2
        assert all(abs(a-b)<0.0002 for a,b in zip((preview['x'],preview['y'],preview['w'],preview['h']),(dx/width,dy/height,dw/width,dh/height))),preview
        assert preview['rendered'] and (preview['transform']!='none')==(rotation==180)
        for u,v in [(0.23,0.24),(0.73,0.24),(0.23,0.73),(0.73,0.73)]:
            actual=raster.pixel(round(dx+dw*u),round(dy+dh*v))
            su,sv=(1-u,1-v) if rotation==180 else (u,v)
            expected=source_img.pixel(round(source.rect.width*su),round(source.rect.height*sv))
            assert all(abs(a-b)<=3 for a,b in zip(actual,expected)),(i,j,num,rotation,actual,expected)
        text=side.get_text(clip=p.Rect(cx,margin,cx+cw,margin+ch))
        assert re.findall(r'BOOK-\d+',text)==[f'BOOK-{num}'], (i,j,num,text)
    assert raster.pixel(5,5)==(255,255,255)
assert sorted(seen)==list(range(1,len(src)+1)),seen
`

for (const scenario of [
  { count:1, binding:'right', flip:'short', expected:[[1,null],[null,null]] },
  { count:4, binding:'left', flip:'short', expected:[[4,1],[2,3]] },
  { count:5, binding:'left', flip:'short', expected:[[null,1],[2,null],[null,3],[4,5]] },
  { count:8, binding:'left', flip:'short', expected:[[8,1],[2,7],[6,3],[4,5]] },
  { count:8, binding:'right', flip:'long', expected:[[1,8],[2,7],[3,6],[4,5]] },
] as const) {
  test(`booklet ${scenario.count} pages, ${scenario.binding} binding, ${scenario.flip} edge: preview and independent PDF`,async({page,baseURL})=>{
    test.setTimeout(60_000)
    const external:string[]=[];page.on('request',req=>{if(!req.url().startsWith('blob:')&&!req.url().startsWith(baseURL!))external.push(req.url())})
    const bytes=await fixture(scenario.count), before=Buffer.from(bytes)
    await page.goto('print-layout/')
    await page.locator('input[type=file]').setInputFiles({name:'booklet.pdf',mimeType:'application/pdf',buffer:bytes})
    await combo(page,'Pages per sheet').selectOption('booklet')
    await combo(page,'Paper size').selectOption('letter')
    await combo(page,'Booklet binding').selectOption(scenario.binding)
    await combo(page,'Duplex flip edge').selectOption(scenario.flip)
    await expect(combo(page,'Orientation')).toBeDisabled();await expect(combo(page,'Orientation')).toHaveValue('landscape')
    await expect(page.getByText(`${scenario.flip}-edge flip`,{exact:true})).toBeVisible()
    await expect(page.getByText(`${scenario.count} source pages, ${Math.ceil(scenario.count/4)*4-scenario.count} padding pages, ${scenario.expected.length/2} physical sheets (${scenario.expected.length} PDF sides).`,{exact:true})).toBeVisible()
    const positions=[]
    for(let i=0;i<scenario.expected.length;i++) {
      await combo(page,'Preview sheet').selectOption(String(i))
      const slots=await preview(page);expect(slots.map(slot=>slot.page)).toEqual(scenario.expected[i]);positions.push(slots)
      if(i%2) {
        const check=page.getByRole('checkbox',{name:'Preview after turning the sheet'});await check.check()
        const turned=await preview(page)
        expect(turned.map(slot=>slot.page)).toEqual(scenario.flip==='long'?[...scenario.expected[i]].reverse():scenario.expected[i])
        expect(turned.map(slot=>slot.rotation)).toEqual([0,0]);await check.uncheck();await preview(page)
      }
    }
    await page.getByRole('button',{name:'Create printable PDF',exact:true}).click()
    const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Download /}).click()])
    expect(download.suggestedFilename()).toBe(`booklet-booklet-${scenario.binding}-${scenario.flip}-edge.pdf`)
    expect(bytes).toEqual(before)
    const dir=await mkdtemp(join(tmpdir(),'booklet-layout-'))
    try {
      const source=join(dir,'source.pdf'),output=join(dir,'output.pdf');await writeFile(source,bytes);await download.saveAs(output)
      execFileSync('qpdf',['--check',output],{stdio:'pipe'})
      execFileSync('python3',['-c',CHECK,source,output,JSON.stringify([scenario.expected,positions,792,612,24,scenario.flip])],{stdio:'pipe'})
    } finally {await rm(dir,{recursive:true,force:true})}
    expect(external).toEqual([])
    await page.getByRole('button',{name:'Adjust settings',exact:true}).click()
    await combo(page,'Pages per sheet').selectOption('4');await expect(combo(page,'Orientation')).toBeEnabled()
    await expect(combo(page,'Booklet binding')).toHaveCount(0);await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
    expect((await preview(page)).map(slot=>slot.page)).toEqual(Array.from({length:Math.min(4,scenario.count)},(_,i)=>i+1))
  })
}


test('unsafe parsed source refuses both N-up and booklet before any output',async({page})=>{
  for(const [bytes,expected] of [[await explicitSignatureFixture(undefined,true),'digital signature indicator'],[indirectStreamLengthFixture(),'cannot be safely rewritten']] as const){
    await page.goto('print-layout/')
    await page.locator('input[type=file]').setInputFiles({name:'guard.pdf',mimeType:'application/pdf',buffer:Buffer.from(bytes)})
    await expect(page.getByRole('alert')).toContainText(expected)
    await expect(page.getByRole('button',{name:'Create printable PDF',exact:true})).toBeDisabled()
    await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
  }
})
