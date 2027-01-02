import {test,expect,type Page} from '@playwright/test'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {installPrivacyAudit} from './helpers/privacyAudit'

async function fixtures(){
 const dir=await mkdtemp(join(tmpdir(),'static-webp-workspace-'))
 execFileSync('python3',['../scripts/check-static-webp-candidate.py','generate',dir],{stdio:'pipe'})
 // Ordinary unsupported specimens: real animation/multipage files, not
 // malformed inputs. No decoder should be called for their extensions.
 execFileSync('python3',['-c',`
from PIL import Image
from pathlib import Path
import sys
d=Path(sys.argv[1]); a=Image.new('RGB',(16,12),'red');b=Image.new('RGB',(16,12),'blue')
a.save(d/'ordinary.bmp')
a.save(d/'animated.gif',save_all=True,append_images=[b],duration=100,loop=0)
a.save(d/'multi.tiff',save_all=True,append_images=[b])
`,dir],{stdio:'pipe'})
 return dir
}
async function choose(page:Page,dir:string,names:string[]){
 await page.locator('input[type=file]').setInputFiles(await Promise.all(names.map(async name=>({name,mimeType:name.endsWith('.webp')?'image/webp':'application/octet-stream',buffer:await readFile(join(dir,name))}))))
}
async function enter(page:Page){
 await page.getByRole('button',{name:'Prepare static WebP (limited)',exact:true}).click()
 const panel=page.getByRole('region',{name:'Prepare static WebP images',exact:true})
 await expect(panel.getByRole('heading')).toBeFocused()
 return panel
}
test('real opt-in static WebP preparation preserves PNG alpha and actual ordered PDF pixels',async({page,context})=>{
 test.setTimeout(60_000)
 const dir=await fixtures(),audit=await installPrivacyAudit(page,context,'images-to-pdf')
 try{
  await page.goto('images-to-pdf/')
  const baseline=await audit.snapshot()
  const names=['opaque.webp','alpha.webp','lossy.webp','lossy-alpha.webp']
  // Default direct selection still rejects WebP without entering candidate mode.
  await choose(page,dir,['opaque.webp'])
  await expect(page.getByRole('button',{name:'Create PDF',exact:true})).toBeDisabled()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByRole('button',{name:'Clear files',exact:true}).click()
  const panel=await enter(page)
  // Observe actual native canvas output for independent PNG verification.
  // Never alter the encoder result or intercept actual PDF download.
  await page.evaluate(()=>{
   const original=HTMLCanvasElement.prototype.toBlob,output:Blob[]=[]
   const state={armed:true,output};Object.assign(window,{webpPngObservation:state})
   HTMLCanvasElement.prototype.toBlob=function(callback:BlobCallback,type?:string,quality?:number){
    return original.call(this,blob=>{if(state.armed&&type==='image/png'&&blob)output.push(blob);callback(blob)},type,quality)
   }
  })
  await choose(page,dir,names)
  await expect(panel).toContainText('No images decoded yet.')
  await expect(page.getByRole('button',{name:'Create PDF',exact:true})).toHaveCount(0)
  await panel.getByRole('button',{name:'Prepare PNG copies'}).click()
  await expect(panel).toHaveCount(0)
  await expect(page.getByText('Static WebP files were added as PNG copies. Originals remain unchanged.',{exact:true})).toBeFocused()
  await expect(page.locator('.file-row .file-name')).toHaveText(names.map((name,i)=>(i+1)+'-'+name.replace('.webp','')+'-from-webp.png'))
  const pngs=await page.evaluate(async()=>{
   const state=(window as unknown as {webpPngObservation:{armed:boolean;output:Blob[]}}).webpPngObservation
   state.armed=false;const copies=state.output.splice(0);return Promise.all(copies.map(async blob=>Array.from(new Uint8Array(await blob.arrayBuffer()))))
  })
  expect(pngs).toHaveLength(4)
  for(let i=0;i<pngs.length;i++)await writeFile(join(dir,'observed-'+i+'.png'),Buffer.from(pngs[i]))
  await page.getByRole('combobox',{name:'Page size',exact:true}).selectOption('original')
  await page.getByRole('combobox',{name:'Original size DPI',exact:true}).selectOption('96')
  await page.getByLabel('Margins (points)').fill('0')
  await page.getByRole('button',{name:'Create PDF',exact:true}).click()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Download /}).click()])
  const pdfPath=join(dir,'actual.pdf');await download.saveAs(pdfPath)
  execFileSync('python3',['-c',`
from PIL import Image
from pathlib import Path
import pymupdf as p,sys
d=Path(sys.argv[1]);names=['opaque.webp','alpha.webp','lossy.webp','lossy-alpha.webp']
coords=[(16,12),(48,12),(16,36),(48,36)]
with p.open(d/'actual.pdf') as pdf:
 assert len(pdf)==4
 for i,name in enumerate(names):
  original=Image.open(d/name).convert('RGBA');png=Image.open(d/f'observed-{i}.png').convert('RGBA')
  assert png.size==original.size==(64,48)
  page=pdf[i];assert tuple(page.rect)==(0,0,48,36)
  pix=page.get_pixmap(matrix=p.Matrix(4/3,4/3),alpha=False);assert (pix.width,pix.height)==(64,48)
  for xy in coords:
   a,b=original.getpixel(xy),png.getpixel(xy)
   assert a[3]==b[3],(i,xy,a,b)
   if a[3]>0:
    tolerance=16 if i>=2 else 1
    assert max(abs(x-y) for x,y in zip(a[:3],b[:3]))<=tolerance,(i,xy,a,b)
   composite=tuple(round(c*b[3]/255+255*(255-b[3])/255) for c in b[:3])
   assert max(abs(x-y) for x,y in zip(pix.pixel(*xy),composite))<=2,(i,xy,pix.pixel(*xy),composite)
`,dir],{stdio:'pipe'})
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await expect(page.getByRole('button',{name:'Prepare static WebP (limited)'})).toBeVisible()
  await audit.assertPrivate(baseline);await audit.assertClean()
 }finally{await rm(dir,{recursive:true,force:true})}
})

test('unsupported formats and metadata are refused without native decode; held cancellation recovers with no late PNG',async({page,context})=>{
 test.setTimeout(60_000)
 const dir=await fixtures(),audit=await installPrivacyAudit(page,context,'images-to-pdf')
 try{
  await page.goto('images-to-pdf/')
  const baseline=await audit.snapshot(),panel=await enter(page)
  await page.evaluate(()=>{
   const original=window.createImageBitmap.bind(window)
   let release!:()=>void
   const gate=new Promise<void>(resolve=>{release=resolve})
   const state={hold:false,decodes:0,closed:0,release};Object.assign(window,{webpNativeGate:state})
   window.createImageBitmap=(async(...args:Parameters<typeof createImageBitmap>)=>{
    const first=args[0],webp=first instanceof Blob&&first.type==='image/webp'
    if(webp){state.decodes++;if(state.hold)await gate}
    const bitmap=await Reflect.apply(original,window,args) as ImageBitmap
    if(webp){const close=bitmap.close.bind(bitmap);bitmap.close=()=>{state.closed++;close()}}
    return bitmap
   }) as typeof createImageBitmap
  })
  const decodes=()=>page.evaluate(()=>(window as unknown as {webpNativeGate:{decodes:number}}).webpNativeGate.decodes)
  for(const name of ['ordinary.bmp','animated.gif','multi.tiff']){
   await choose(page,dir,[name]);await expect(panel.getByRole('alert')).toContainText('Choose only WebP files')
   await expect(panel.getByRole('button',{name:'Prepare PNG copies'})).toBeDisabled()
  }
  for(const [name,message] of [['animated.webp','Animated WebP is unsupported'],['oriented.webp','unsupported metadata']] as const){
   await choose(page,dir,['opaque.webp',name]);await panel.getByRole('button',{name:'Prepare PNG copies'}).click()
   await expect(panel.getByRole('alert')).toContainText(message)
   expect(await decodes()).toBe(0)
  }
  await choose(page,dir,['opaque.webp','alpha.webp'])
  await page.evaluate(()=>{(window as unknown as {webpNativeGate:{hold:boolean}}).webpNativeGate.hold=true})
  try{
   await panel.getByRole('button',{name:'Prepare PNG copies'}).click()
   await expect.poll(decodes).toBe(1)
   await panel.getByRole('button',{name:'Cancel WebP preparation'}).click()
   await expect(panel).toContainText('Waiting for native decoder cleanup')
   await expect(panel.getByRole('button',{name:'Prepare PNG copies'})).toBeDisabled()
   await expect(panel.getByRole('button',{name:/Back to JPG\/PNG/})).toBeDisabled()
  }finally{await page.evaluate(()=>{const gate=(window as unknown as {webpNativeGate:{hold:boolean;release:()=>void}}).webpNativeGate;gate.hold=false;gate.release()})}
  await expect(panel).toContainText('Cancelled. No PNG copies added.')
  expect(await page.evaluate(()=>(window as unknown as {webpNativeGate:{closed:number}}).webpNativeGate.closed)).toBe(1)
  await expect(page.locator('.file-row')).toHaveCount(0)
  await choose(page,dir,['alpha.webp']);await panel.getByRole('button',{name:'Prepare PNG copies'}).click()
  await expect(page.locator('.file-row .file-name')).toHaveText('1-alpha-from-webp.png')
  await page.getByRole('button',{name:'Clear files',exact:true}).click()
  await audit.assertClean();await audit.assertPrivate(baseline)
 }finally{await rm(dir,{recursive:true,force:true})}
})

test('published DE and ES variants retain selected WebP batch with localized controls and clear on back',async({page})=>{
 const dir=await fixtures()
 try{
  await page.goto('images-to-pdf/')
  await enter(page);await choose(page,dir,['opaque.webp'])
  const language=page.locator('.folio-language select')
  await language.selectOption('de')
  const de=page.getByRole('region',{name:'Statische WebP-Bilder vorbereiten',exact:true})
  await expect(de.getByRole('button',{name:'PNG-Kopien vorbereiten'})).toBeEnabled()
  await expect(de).toContainText('opaque.webp')
  await language.selectOption('es')
  const es=page.getByRole('region',{name:'Preparar imágenes WebP estáticas',exact:true})
  await expect(es.getByRole('button',{name:'Preparar copias PNG'})).toBeEnabled()
  await expect(es).toContainText('opaque.webp')
  await es.getByRole('button',{name:/Volver a JPG\/PNG/}).click()
  await expect(es).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Preparar WebP estáticas (limitado)'})).toBeFocused()
  await expect(page.locator('.file-row')).toHaveCount(0)
 }finally{await rm(dir,{recursive:true,force:true})}
})

test('normalized WebP copies and ordinary JPG/PNG retain explicit reorder and independent PDF geometry',async({page,context})=>{
 test.setTimeout(60_000)
 const dir=await fixtures(),audit=await installPrivacyAudit(page,context,'images-to-pdf')
 try{
  await page.goto('images-to-pdf/');const baseline=await audit.snapshot()
  const panel=await enter(page);await choose(page,dir,['alpha.webp']);await panel.getByRole('button',{name:'Prepare PNG copies'}).click()
  await expect(page.locator('.file-row .file-name')).toHaveText('1-alpha-from-webp.png')
  await page.locator('input[type=file]').setInputFiles([
   {name:'control.jpg',mimeType:'image/jpeg',buffer:await readFile(join(dir,'control.jpg'))},
   {name:'control.png',mimeType:'image/png',buffer:await readFile(join(dir,'control.png'))},
  ])
  await page.getByRole('button',{name:'Move earlier: control.jpg'}).click()
  await expect(page.locator('.file-row .file-name')).toHaveText(['control.jpg','1-alpha-from-webp.png','control.png'])
  await page.getByRole('combobox',{name:'Page size',exact:true}).selectOption('original')
  await page.getByRole('combobox',{name:'Original size DPI',exact:true}).selectOption('96')
  await page.getByLabel('Margins (points)').fill('0')
  await page.getByRole('button',{name:'Create PDF',exact:true}).click()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Download /}).click()])
  const path=join(dir,'mixed.pdf');await download.saveAs(path)
  execFileSync('python3',['-c',`
import pymupdf as p,sys
with p.open(sys.argv[1]) as d:
 assert len(d)==3
 for i,expected in enumerate([(80,40),(64,48),(48,72)]):
  page=d[i];w,h=expected;assert tuple(page.rect)==(0,0,w*.75,h*.75)
  pix=page.get_pixmap(matrix=p.Matrix(4/3,4/3),alpha=False)
  assert (pix.width,pix.height)==expected
  if i==1:
   checks=[((16,12),(240,16,32)),((48,12),(20,200,40)),((16,36),(127,127,255)),((48,36),(255,255,255))]
  else: checks=[((w//2,h//2),(205,35,90) if i==0 else (35,115,205))]
  for xy,color in checks:assert max(abs(a-b) for a,b in zip(pix.pixel(*xy),color))<=3
`,path],{stdio:'pipe'})
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await audit.assertClean();await audit.assertPrivate(baseline)
 }finally{await rm(dir,{recursive:true,force:true})}
})

test('pagehide/persisted restore clear held WebP and ready derived output without discarding ordinary image',async({page,context})=>{
 test.setTimeout(60_000)
 const dir=await fixtures(),audit=await installPrivacyAudit(page,context,'images-to-pdf')
 try{
  await page.goto('images-to-pdf/');const baseline=await audit.snapshot(),panel=await enter(page)
  await choose(page,dir,['opaque.webp','alpha.webp'])
  await page.evaluate(()=>{
   const original=window.createImageBitmap.bind(window)
   let release!:()=>void
   const held=new Promise<void>(resolve=>{release=resolve})
   const state={hold:true,entered:0,closed:0,release};Object.assign(window,{webpRestoreGate:state})
   window.createImageBitmap=(async(...args:Parameters<typeof createImageBitmap>)=>{
    const first=args[0],webp=first instanceof Blob&&first.type==='image/webp'
    if(webp){state.entered++;if(state.hold)await held}
    const bitmap=await Reflect.apply(original,window,args) as ImageBitmap
    if(webp){const close=bitmap.close.bind(bitmap);bitmap.close=()=>{state.closed++;close()}}
    return bitmap
   }) as typeof createImageBitmap
  })
  await panel.getByRole('button',{name:'Prepare PNG copies'}).click()
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {webpRestoreGate:{entered:number}}).webpRestoreGate.entered)).toBe(1)
  try{
   // Controlled browser lifecycle events; the in-flight native decoder is real.
   const clearedDuringEvent=await page.evaluate(()=>{
    window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))
    window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))
    return !document.body.innerText.includes('opaque.webp')&&!document.body.innerText.includes('alpha.webp')
   })
   expect(clearedDuringEvent).toBe(true)
   await expect(panel).toContainText('Waiting for native decoder cleanup')
   await expect(panel.getByRole('button',{name:'Prepare PNG copies'})).toBeDisabled()
   await expect(panel.getByRole('button',{name:/Back to JPG\/PNG/})).toBeDisabled()
  }finally{await page.evaluate(()=>{const gate=(window as unknown as {webpRestoreGate:{hold:boolean;release:()=>void}}).webpRestoreGate;gate.hold=false;gate.release()})}
  await expect(panel).toContainText('Cancelled. No PNG copies added.')
  expect(await page.evaluate(()=>(window as unknown as {webpRestoreGate:{closed:number}}).webpRestoreGate.closed)).toBe(1)
  await expect(page.locator('.file-row')).toHaveCount(0)
  await choose(page,dir,['alpha.webp']);await panel.getByRole('button',{name:'Prepare PNG copies'}).click()
  await expect(page.locator('.file-row .file-name')).toHaveText('1-alpha-from-webp.png')
  await page.locator('input[type=file]').setInputFiles({name:'control.png',mimeType:'image/png',buffer:await readFile(join(dir,'control.png'))})
  await expect(page.locator('.file-row .file-name')).toHaveText(['1-alpha-from-webp.png','control.png'])
  await page.getByLabel('Margins (points)').fill('10')
  await page.getByRole('button',{name:'Create PDF',exact:true}).click()
  const pending=page.waitForEvent('download');await page.getByRole('button',{name:/^Download /}).click();await pending
  await expect.poll(()=>page.evaluate(()=>window.privacyAudit.urls.size)).toBe(1)
  const restored=await page.evaluate(()=>{
   window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))
   window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))
   return {names:Array.from(document.querySelectorAll('.file-row .file-name'),e=>e.textContent),urls:window.privacyAudit.urls.size}
  })
  expect(restored).toEqual({names:['control.png'],urls:0})
  await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
  await expect(page.getByLabel('Margins (points)')).toHaveValue('10')
  await expect(page.getByRole('button',{name:'Create PDF',exact:true})).toBeEnabled()
  await page.getByRole('button',{name:'Clear files',exact:true}).click()
  // Ordinary-only source remains unchanged across the opt-in lifecycle hooks.
  await page.locator('input[type=file]').setInputFiles({name:'control.png',mimeType:'image/png',buffer:await readFile(join(dir,'control.png'))})
  await expect(page.locator('.file-row .file-name')).toHaveText('control.png')
  const ordinary=await page.evaluate(()=>{
   window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))
   window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))
   return Array.from(document.querySelectorAll('.file-row .file-name'),e=>e.textContent)
  })
  expect(ordinary).toEqual(['control.png'])
  await page.getByRole('button',{name:'Clear files',exact:true}).click()
  await audit.assertClean();await audit.assertPrivate(baseline)
 }finally{await rm(dir,{recursive:true,force:true})}
})
