import {test,expect,type Page} from '@playwright/test'
import {PDFDocument,PDFRawStream,StandardFonts,rgb,degrees} from 'pdf-lib'
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises'
import {readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {siteHref} from '../src/lib/siteConfig'
import {installPrivacyAudit} from './helpers/privacyAudit'

async function fixture(label:string,rotation=0,moreRotations:number[]=[]){
 const d=await PDFDocument.create({updateMetadata:false}),font=await d.embedFont(StandardFonts.Helvetica)
 for(const [i,angle] of [rotation,...moreRotations].entries()){
  const p=d.addPage([180,240])
  p.drawText(moreRotations.length?label+' '+(i+1):label,{font,x:30,y:100,size:12})
  p.drawRectangle({x:40,y:40,width:30,height:30,color:rgb(.9,.05,.05)});p.setRotation(degrees(angle))
  const contents=new TextEncoder().encode('q Q\n'.repeat(5000))
  p.node.addContentStream(d.context.register(PDFRawStream.of(d.context.obj({Length:contents.length}),contents)))
 }
 return Buffer.from(await d.save({useObjectStreams:false}))
}
async function formFixture(){const d=await PDFDocument.create({updateMetadata:false}),p=d.addPage([180,240]);d.getForm().createTextField('Ordinary').addToPage(p,{x:20,y:80,width:100,height:20});return Buffer.from(await d.save())}
const entry=(name:string,buffer:Buffer)=>({name,mimeType:'application/pdf',buffer})
const source=(page:Page)=>page.getByLabel('Choose 2–4 PDFs in intended order')
const approve=(page:Page)=>page.getByRole('button',{name:'Accept reviewed step'})
const start=(page:Page)=>page.getByRole('button',{name:'Start reviewed batch'})
const exportOptions=(page:Page)=>page.getByRole('button',{name:'Export options-only preset'})
const reset=(page:Page)=>page.getByRole('button',{name:'Clear workspace'})
const cancel=(page:Page)=>page.getByRole('button',{name:'Cancel batch'})
async function open(page:Page){
 await page.goto('crop/')
 await expect(page.getByRole('heading',{name:'Crop PDF',exact:true})).toBeVisible()
 await expect(page.getByRole('button',{name:'Split facing-page scans instead'})).toBeVisible()
 await page.getByRole('button',{name:'Local batch recipes: crop and preserve-compress'}).click()
 await expect(page.getByRole('heading',{name:'Local batch recipes'})).toBeFocused()
 await expect(start(page)).toBeDisabled()
}
async function ready(page:Page,slot:number,step:number,kind:string,pages=1){
 const review=page.getByRole('region',{name:'Review exact step output'})
 await expect(review.getByText(new RegExp('File '+slot+', step '+step+': '+kind+'\\.'))).toBeVisible({timeout:40000})
 await expect(review.getByRole('img')).toHaveCount(pages)
 await expect(review.getByRole('status')).toHaveText('All '+pages+' output-page thumbnails ready. Inspect appearance before accepting; reduced-resolution previews are not full fidelity proof.',{timeout:40000})
 await expect(approve(page)).toBeEnabled({timeout:40000})
 for(let i=1;i<=pages;i++){
  const c=page.getByRole('img',{name:'Step output page '+i,exact:true})
  await expect(c).toBeVisible();await expect(c).toHaveAttribute('data-ready','true')
  expect(await c.evaluate(el=>{
   const c=el as HTMLCanvasElement,b=c.getContext('2d')!.getImageData(0,0,c.width,c.height).data
   let count=0;for(let i=0;i<b.length;i+=4)if(b[i]>180&&b[i+1]<80&&b[i+2]<80)count++;return count
  })).toBeGreaterThan(100)
 }
}
const CHECK=String.raw`import pymupdf as p,sys,hashlib
source,out=p.open(sys.argv[1]),p.open(sys.argv[2]); rotations=[int(x) for x in sys.argv[3].split(',')]
assert len(source)==len(out)==len(rotations)
for s,a,rotation in zip(source,out,rotations):
    assert a.rotation==s.rotation==rotation; assert a.get_text()==s.get_text(); assert (a.rect.width,a.rect.height)==((156,224) if rotation==0 else (216,164));assert not a.get_links() and not list(a.annots() or []) and not list(a.widgets() or []);assert a.get_images()==s.get_images()==[]
    img=a.get_pixmap(); s.set_cropbox(a.cropbox); assert s.get_pixmap().samples==img.samples; assert sum(r>180 and g<80 and b<80 for r,g,b in zip(img.samples[::3],img.samples[1::3],img.samples[2::3]))>600
assert hashlib.sha256(open(sys.argv[1],'rb').read()).hexdigest()==sys.argv[4]
`
const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex')
async function verifyDownload(page:Page,slot:number,original:Buffer,rotations:number|number[]){
 const dir=await mkdtemp(join(tmpdir(),'batch384-production-'))
 try{
  const before=hash(original),src=join(dir,'source.pdf'),out=join(dir,'output.pdf')
  await writeFile(src,original)
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download file '+slot+' reviewed PDF'}).click()])
  expect(download.suggestedFilename()).toBe('batch-0'+slot+'-reviewed.pdf');await download.saveAs(out)
  execFileSync('python3',['-c',CHECK,src,out,String(rotations),before],{stdio:'pipe'})
  expect(await readFile(src)).toEqual(original);expect(hash(original)).toBe(before);return await readFile(out)
 }finally{await rm(dir,{recursive:true,force:true})}
}
test('actual Crop route batch order, verified individual downloads, options-only export and lifecycle privacy',async({page,context},info)=>{
 test.setTimeout(180_000)
 if(info.project.name.includes('mobile'))await page.setViewportSize({width:320,height:780})
 type Chunk={file:string;dynamicImports?:string[]}
 const manifest:Record<string,Chunk>=JSON.parse(readFileSync('dist/.vite/manifest.json','utf8'))
 const ui=siteHref(manifest['src/components/LocalBatchTool.tsx'].file),flow=siteHref(manifest['src/tools/localBatchRecipe.ts'].file),requests:string[]=[]
 page.on('request',req=>requests.push(new URL(req.url()).pathname))
 await page.addInitScript(()=>{const native=HTMLAnchorElement.prototype.click;const clicked:boolean[]=[];(window as unknown as {batchAnchors:boolean[]}).batchAnchors=clicked;HTMLAnchorElement.prototype.click=function(){if(this.download.startsWith('batch-')||this.download==='local-batch-preset.json')clicked.push(this.isConnected);return native.call(this)}})
 const audit=await installPrivacyAudit(page,context,'crop')
 await page.goto('crop/');await expect(page.getByRole('heading',{name:'Crop PDF',exact:true})).toBeVisible()
 await page.waitForLoadState('networkidle');expect(requests).not.toContain(ui);expect(requests).not.toContain(flow)
 await page.getByRole('button',{name:'Local batch recipes: crop and preserve-compress'}).click()
 await expect(page.getByRole('heading',{name:'Local batch recipes'})).toBeFocused()
 await page.waitForLoadState('networkidle');expect(requests).toContain(ui);expect(requests).not.toContain(flow)
 const baseline=await audit.snapshot()
 const preset=page.getByLabel('Recipe JSON (no files, names or document data)')
 await preset.fill('{"version":1,"steps":[{"kind":"preserve-compress"}],"files":["PRIVATE.pdf"]}')
 await page.getByRole('button',{name:'Validate and use recipe'}).click()
 await expect(preset).toHaveValue('');await expect(exportOptions(page)).toBeDisabled()
 await reset(page).click()
 const [saved]=await Promise.all([page.waitForEvent('download'),exportOptions(page).click()])
 expect(saved.suggestedFilename()).toBe('local-batch-preset.json')
 expect(JSON.parse(await readFile((await saved.path())!,'utf8'))).toEqual({version:1,steps:[{kind:'crop',margins:{top:8,right:12,bottom:8,left:12}},{kind:'preserve-compress'}]})
 const a=await fixture('FIRST'),b=await fixture('SECOND',90),form=await formFixture()
 await source(page).setInputFiles([entry('PRIVATE_FIRST.pdf',a),entry('PRIVATE_FIRST.pdf',b),entry('PRIVATE_FORM.pdf',form)])
 await start(page).click()
 for(const slot of [1,2]){
  await ready(page,slot,1,'Crop');await expect(page.getByRole('button',{name:/Download file/})).toHaveCount(0);await approve(page).click()
  await ready(page,slot,2,'Preserve compression');await approve(page).click()
 }
 await expect(page.getByRole('heading',{name:'Completed reviewed files'})).toBeFocused()
 await expect(page.getByText('File 3: failed · unsupported-or-unreadable')).toBeVisible()
 await expect(page.getByRole('button',{name:/Download file/})).toHaveCount(2)
 await verifyDownload(page,1,a,0);await verifyDownload(page,2,b,90)
 await expect(page.getByText('Download requested. Check your browser’s downloads.',{exact:true})).toBeVisible()
 expect(requests).toContain(flow)
 expect(await page.evaluate(()=>(window as unknown as {batchAnchors:boolean[]}).batchAnchors)).toEqual([true,true,true])
 const lifecycle=await page.evaluate(()=>{
  const snapshot=()=>({files:(document.querySelector<HTMLInputElement>('input[type=file]')?.files?.length??0),urls:window.privacyAudit.urls.size,results:!!document.querySelector('[aria-label="Completed reviewed files"]')})
  const before=snapshot();window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));return {before,after:snapshot()}
 })
 expect(lifecycle.before.files).toBe(3);expect(lifecycle.before.urls).toBeGreaterThan(0);expect(lifecycle.before.results).toBe(true)
 expect(lifecycle.after).toEqual({files:0,urls:0,results:false})
 await audit.assertClean();await audit.assertPrivate(baseline)
 await page.getByRole('button',{name:'Return to Crop PDF (clears files)'}).click()
 await expect(page.getByRole('heading',{name:'Crop PDF',exact:true})).toBeVisible()
 await expect(page.getByRole('button',{name:'Local batch recipes: crop and preserve-compress'})).toBeFocused()
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
test('actual batch review cancellation, reversed recipe, per-file rejection and selection/pagehide discard',async({page,context})=>{
 test.setTimeout(180_000)
 const audit=await installPrivacyAudit(page,context,'crop');await open(page);await page.waitForLoadState('networkidle');const baseline=await audit.snapshot()
 const a=await fixture('REVERSE',90),b=await fixture('CONTROL')
 await source(page).setInputFiles([entry('PRIVATE_A.pdf',a),entry('PRIVATE_B.pdf',b)])
 await start(page).click();await ready(page,1,1,'Crop');await cancel(page).click()
 await expect(page.getByText('File 1: cancelled')).toBeVisible();await expect(page.getByText('File 2: cancelled')).toBeVisible()
 await expect(page.getByRole('button',{name:/Download file/})).toHaveCount(0)
 await page.getByLabel('Recipe order').selectOption('compress-first')
 await start(page).click();await ready(page,1,1,'Preserve compression');await approve(page).click()
 await ready(page,1,2,'Crop');await approve(page).click()
 await ready(page,2,1,'Preserve compression');await page.getByRole('button',{name:'Reject file',exact:true}).click()
 await expect(page.getByText('File 2: rejected · step 1')).toBeVisible();await verifyDownload(page,1,a,90)
 await source(page).setInputFiles([entry('PRIVATE_REPLACED.pdf',b),entry('PRIVATE_SECOND.pdf',a)])
 await expect(page.getByText('Source selection changed; previous outputs discarded.')).toBeVisible()
 await expect(page.getByRole('button',{name:/Download file/})).toHaveCount(0)
 await start(page).click();await ready(page,1,1,'Preserve compression');await approve(page).click();await ready(page,1,2,'Crop');await approve(page).click();await ready(page,2,1,'Preserve compression');await cancel(page).click()
 await expect(page.getByRole('button',{name:'Download file 1 reviewed PDF'})).toBeVisible()
 await expect(page.getByRole('button',{name:'Download file 2 reviewed PDF'})).toHaveCount(0)
 await start(page).click();await ready(page,1,1,'Preserve compression')
 const lifecycle=await page.evaluate(()=>{
  const snapshot=()=>({files:document.querySelector<HTMLInputElement>('input[type=file]')?.files?.length??0,canvases:document.querySelectorAll('.batch-review-canvas').length,review:!!document.querySelector('[aria-label="Review exact step output"]')})
  const before=snapshot();window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));return {before,after:snapshot()}
 })
 expect(lifecycle.before).toEqual({files:2,canvases:1,review:true});expect(lifecycle.after).toEqual({files:0,canvases:0,review:false})
 await audit.assertClean();await audit.assertPrivate(baseline)
})


test('multi-page exact step previews and unchanged bytes on repeated preserve compression',async({page,context})=>{
 test.setTimeout(180_000)
 const audit=await installPrivacyAudit(page,context,'crop');await open(page);await page.waitForLoadState('networkidle');const baseline=await audit.snapshot()
 const multi=await fixture('MULTI',0,[90]),control=await fixture('CONTROL'),before=hash(multi)
 await source(page).setInputFiles([entry('PRIVATE_MULTI.pdf',multi),entry('PRIVATE_CONTROL.pdf',control)])
 await start(page).click()
 await ready(page,1,1,'Crop',2);await expect(page.getByRole('button',{name:/Download file/})).toHaveCount(0);await approve(page).click()
 await ready(page,1,2,'Preserve compression',2);await expect(page.getByRole('button',{name:/Download file/})).toHaveCount(0);await approve(page).click()
 await ready(page,2,1,'Crop');await page.getByRole('button',{name:'Reject file',exact:true}).click()
 await expect(page.getByText('File 2: rejected · step 1')).toBeVisible()
 const packed=await verifyDownload(page,1,multi,[0,90])
 expect(hash(multi)).toBe(before);expect(packed.length).toBeLessThan(multi.length)
 // The actual previously downloaded, repacked two-page PDF goes through a
 // fresh preserve-only recipe. No forced/mock worker failure or size result.
 const packedBefore=hash(packed)
 await page.getByLabel('Recipe order').selectOption('compress-only')
 await source(page).setInputFiles([entry('PRIVATE_PACKED.pdf',packed),entry('PRIVATE_CONTROL.pdf',control)])
 await start(page).click();await ready(page,1,1,'Preserve compression',2)
 const review=page.getByRole('region',{name:'Review exact step output'})
 await expect(review.getByText('No size reduction. Previous step bytes kept.',{exact:true})).toBeVisible()
 await expect(review.getByText('File 1, step 1: Preserve compression. '+packed.length+' → '+packed.length+' bytes.',{exact:true})).toBeVisible()
 await approve(page).click();await ready(page,2,1,'Preserve compression');await page.getByRole('button',{name:'Reject file',exact:true}).click()
 const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download file 1 reviewed PDF'}).click()])
 expect(download.suggestedFilename()).toBe('batch-01-reviewed.pdf')
 const actual=await readFile((await download.path())!)
 expect(actual).toEqual(packed);expect(hash(actual)).toBe(packedBefore);expect(hash(packed)).toBe(packedBefore)
 await reset(page).click();await audit.assertClean();await audit.assertPrivate(baseline)
})
