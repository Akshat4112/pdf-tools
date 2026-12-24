import {test,expect} from '@playwright/test'
import {PDFDocument,PDFName,PDFHexString,rgb,grayscale,degrees} from 'pdf-lib'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import type {} from './colorTransformHarness'
async function fixture(kind='normal'){
 const doc=await PDFDocument.create();for(let i=0;i<3;i++){const p=doc.addPage(i===0?[180,120]:[210,150]);p.drawRectangle({x:20,y:20,width:55,height:55,color:i===1?grayscale(.4):rgb(1,0,0),opacity:i===2?.5:1});p.drawRectangle({x:80,y:20,width:55,height:55,color:i===1?grayscale(.75):rgb(0,0,1),opacity:i===2?.4:1});p.drawText('SYNTHETIC SELECTABLE '+i,{x:20,y:90,size:9});if(i===1)p.setRotation(degrees(90));if(i===2){p.setCropBox(12,12,180,120);p.setRotation(degrees(270))}}
 if(kind==='signature')doc.context.register(doc.context.obj({Type:'Sig',ByteRange:[0,1,2,3],Contents:PDFHexString.of('3000')}));if(kind==='direct-layer')doc.getPage(0).node.Resources()!.set(PDFName.of('Properties'),doc.context.obj({Layer:{Type:'OCG'}}));if(kind==='layer')doc.catalog.set(PDFName.of('OCProperties'),doc.context.obj({}));if(kind==='big')doc.getPage(0).setSize(5000,5000);if(kind==='total')for(const p of doc.getPages()){p.setSize(1000,1000);p.setCropBox(0,0,1000,1000)};if(kind==='total')doc.addPage([1000,1000]);return doc.save({updateFieldAppearances:false,useObjectStreams:false})
}
test.beforeEach(async({page})=>{await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname==='127.0.0.1'||['blob:','data:'].includes(u.protocol))return route.continue();throw Error('Unexpected external request')});await page.goto('e2e/images-engine/colorTransformHarness.html');await page.waitForFunction(()=>Boolean(window.colorTransformPrototype))})
for(const mode of ['gray','invert'] as const)test(`synthetic ${mode} preview, explicit loss consent and independent PDF readback`,async({page})=>{
 const bytes=await fixture(),original=bytes.slice();await page.evaluate(bytes=>window.colorTransformPrototype.loadSynthetic(bytes),Array.from(bytes));await page.getByLabel('Mode').selectOption(mode);await expect(page.getByRole('button',{name:'Prepare image-only PDF'})).toBeDisabled();await page.getByRole('button',{name:'Preview first page'}).click();await expect(page.getByRole('status')).toHaveText('First page preview ready');await expect(page.getByAltText('Transformed page preview')).toBeVisible();const maxDelta=await page.evaluate(async m=>{const [a,b]=['original','transformed'].map(id=>document.getElementById(id) as HTMLImageElement);await Promise.all([a.decode(),b.decode()]);const sample=(im:HTMLImageElement)=>{const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;const x=c.getContext('2d')!;x.drawImage(im,0,0);const bytes=x.getImageData(0,0,c.width,c.height).data;c.width=c.height=0;return bytes};const x=sample(a),y=sample(b);let worst=0;for(let i=0;i<x.length;i+=4){const r=x[i],g=x[i+1],b=x[i+2],gray=Math.floor((2126*r+7152*g+722*b+5000)/10000);const expected=m==='gray'?[gray,gray,gray]:[255-r,255-g,255-b];for(let j=0;j<3;j++)worst=Math.max(worst,Math.abs(expected[j]-y[i+j]));worst=Math.max(worst,255-y[i+3])}return worst},mode);expect(maxDelta).toBe(0);await expect(page.getByRole('button',{name:'Prepare image-only PDF'})).toBeDisabled();await page.getByRole('checkbox').check();await page.getByRole('button',{name:'Prepare image-only PDF'}).click();await expect(page.getByRole('status')).toHaveText('Verified image-only copy ready');const [d]=await Promise.all([page.waitForEvent('download'),page.getByRole('link',{name:'Download raster PDF'}).click()]);expect(d.suggestedFilename()).toBe(`${mode}-image-only.pdf`);const dir=await mkdtemp(join(tmpdir(),'color401-'));try{const src=join(dir,'src.pdf'),out=join(dir,'out.pdf');await writeFile(src,bytes);await d.saveAs(out);execFileSync(process.env.PDF_COLOR_PYTHON ?? 'python3',['-c',String.raw`
import sys, subprocess, re
from PIL import Image
from pathlib import Path
src,out,mode=map(str,sys.argv[1:]); root=Path(src).parent
for p,n in [(src,'source'),(out,'output')]:subprocess.run(['pdftoppm','-r','96','-png','-cropbox',p,str(root/n)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
assert 'SYNTHETIC SELECTABLE' in subprocess.check_output(['pdftotext',src,'-'],text=True)
assert not subprocess.check_output(['pdftotext',out,'-'],text=True).strip()
info=subprocess.check_output(['pdfinfo','-f','1','-l','3',out],text=True)
assert re.findall(r'Page\s+\d+ rot:\s+(\d+)',info)==['0','0','0']
assert [tuple(map(float,x)) for x in re.findall(r'Page\s+\d+ size:\s+([0-9.]+) x ([0-9.]+) pts',info)]==[(180,120),(150,210),(120,180)]
for i in range(1,4):
 a=Image.open(root/f'source-{i}.png').convert('RGB');b=Image.open(root/f'output-{i}.png').convert('RGB');assert a.size==b.size
 samples=0;worst=0
 for y in range(6,a.height-6,9):
  for x in range(6,a.width-6,9):
   p=a.getpixel((x,y))
   if any(a.getpixel((x+dx,y+dy))!=p for dx in range(-5,6) for dy in range(-5,6)):continue
   if mode=='gray':v=(2126*p[0]+7152*p[1]+722*p[2]+5000)//10000;expected=(v,v,v)
   else:expected=tuple(255-c for c in p)
   got=b.getpixel((x,y));delta=max(abs(x-y) for x,y in zip(expected,got));assert delta<=3,(mode,i,x,y,expected,got,delta);worst=max(worst,delta);samples+=1
 assert samples>100;print(mode,i,samples,worst)
`,src,out,mode],{stdio:'pipe'})}finally{await rm(dir,{recursive:true,force:true})};expect(bytes).toEqual(original);await page.getByLabel('Mode').selectOption(mode==='gray'?'invert':'gray');await expect(page.getByRole('link',{name:'Download raster PDF'})).toHaveCount(0);await expect(page.getByRole('checkbox')).not.toBeChecked();await page.getByRole('button',{name:'Reset'}).click();await expect(page.getByRole('status')).toHaveText('No synthetic input')
})
test('refuses signatures, unsupported layers and input work limits; cancel after first rendered page discards result',async({page})=>{for(const kind of ['signature','layer','direct-layer','big','total']){await page.evaluate(bytes=>window.colorTransformPrototype.loadSynthetic(bytes),Array.from(await fixture(kind)));await page.getByRole('button',{name:'Preview first page'}).click();await expect(page.getByRole('status')).toContainText(kind==='signature'?'signature indicator':kind==='layer'?'Unsupported document':kind==='direct-layer'?'Unsupported interactive or layered':kind==='big'?'image size limit':'Pixel limit');await expect(page.getByRole('link',{name:'Download raster PDF'})).toHaveCount(0)}await page.evaluate(bytes=>window.colorTransformPrototype.loadSynthetic(bytes),Array.from(await fixture()));await page.getByRole('button',{name:'Preview first page'}).click();await expect(page.getByRole('status')).toHaveText('First page preview ready');await page.getByRole('checkbox').check();await page.evaluate(()=>{const s=document.getElementById('status')!,observer=new MutationObserver(()=>{if(s.textContent==='Rendered page 1'){(document.getElementById('cancel') as HTMLButtonElement).click();observer.disconnect()}});observer.observe(s,{childList:true,subtree:true,characterData:true})});await page.getByRole('button',{name:'Prepare image-only PDF'}).click();await expect(page.getByRole('status')).toHaveText('Cancelled — no output');await expect(page.getByRole('link',{name:'Download raster PDF'})).toHaveCount(0);await expect(page.getByRole('checkbox')).not.toBeChecked()})
