import {test,expect} from '@playwright/test'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {ordinaryFixture,formFixture} from '../src/__tests__/rasterOverlayFixtures'
import {installPrivacyAudit} from './helpers/privacyAudit'
import {siteHref} from '../src/lib/siteConfig'

test('Compare opt-in image-only overlay verifies actual downloaded geometry/channels and source files, privacy and default mode recovery',async({page,context},info)=>{
 test.setTimeout(180_000)
 if(info.project.name.includes('mobile'))await page.setViewportSize({width:320,height:780})
 type Chunk={file:string;dynamicImports?:string[]}
 const manifest:Record<string,Chunk>=JSON.parse(readFileSync('dist/.vite/manifest.json','utf8'))
 const overlayChunk=siteHref(manifest['src/components/VisualRasterOverlayTool.tsx'].file),flowChunk=siteHref(manifest['src/tools/rasterOverlayFlow.ts'].file)
 const writer=Object.entries(manifest).find(([key])=>key.startsWith('_pdflib-'))![1]
 const writerPackages=(writer.dynamicImports??[]).map(key=>siteHref(manifest[key].file))
 const requests:string[]=[];page.on('request',req=>requests.push(new URL(req.url()).pathname))
 await page.addInitScript(()=>{
  const native=File.prototype.arrayBuffer
  const released=new Promise<void>(resolve=>window.addEventListener('release-raster-read',()=>resolve(),{once:true}))
  const held={started:false,finished:false}
  ;(window as unknown as {heldRasterRead:typeof held}).heldRasterRead=held
  File.prototype.arrayBuffer=async function(){
   if(this.name!=='held-raster.pdf')return native.call(this)
   held.started=true;await released
   const bytes=await native.call(this);held.finished=true;return bytes
  }
  const click=HTMLAnchorElement.prototype.click
  const observed:boolean[]=[]
  ;(window as unknown as {overlayAnchors:boolean[]}).overlayAnchors=observed
  HTMLAnchorElement.prototype.click=function(){if(this.download==='visual-raster-overlay.pdf')observed.push(this.isConnected);return click.call(this)}
 })
 const audit=await installPrivacyAudit(page,context,'compare-pdfs')
 await page.goto('compare-pdfs/')
 await expect(page.getByRole('heading',{name:'Compare PDFs',exact:true})).toBeVisible()
 await expect(page.getByRole('button',{name:'Compare PDFs',exact:true})).toBeDisabled()
 await page.waitForLoadState('networkidle')
 expect(requests).not.toContain(overlayChunk);expect(requests).not.toContain(flowChunk)
 expect(requests.filter(p=>writerPackages.includes(p)||p.includes('pdf.worker'))).toEqual([])
 const temp=await ordinaryFixture(false)
 await page.locator('input[aria-label="Choose original PDF"]').setInputFiles({name:'PRIVATE_PREVIOUS.pdf',mimeType:'application/pdf',buffer:Buffer.from(temp.bytes)})
 await page.getByRole('button',{name:'Create visual overlay (image-only; clears selected files)'}).click()
 await expect(page.getByRole('heading',{name:'Compare PDFs: visual overlay (image-only)'})).toBeFocused()
 const baseInput=page.getByLabel('Base PDF',{exact:true}),topInput=page.getByLabel('Overlay PDF',{exact:true}),prepare=page.getByRole('button',{name:'Prepare raster-only visual preview'}),downloadButton=page.getByRole('button',{name:'Download reviewed raster-only PDF'}),consent=page.getByRole('checkbox',{name:/I reviewed every page/})
 await expect(baseInput).toBeDisabled();await expect(topInput).toBeDisabled();await expect(prepare).toBeDisabled()
 await expect(page.locator('body')).not.toContainText('PRIVATE_PREVIOUS.pdf')
 const limitations=page.getByRole('region',{name:'Visual-copy limitations'})
 await expect(limitations.getByText('Raster-only output: Selectable text, vector editability, document structure, annotations, metadata and original page resources are not preserved. No editable PDF layers or color-management certification. The original files stay unchanged. It is not redaction, sanitation, a difference classifier or a vector-preserving overlay.',{exact:true})).toBeVisible()
 await expect(page.getByText('Two unlocked PDFs in; default side-by-side view with no output. Optional selectable-text report, or a separate flattened image-only overlay PDF at 96 dpi. The overlay loses selectable text, vector editability and document structure; it is not redaction.',{exact:true})).toBeVisible()
 await page.waitForLoadState('networkidle')
 expect(requests).toContain(overlayChunk);expect(requests).not.toContain(flowChunk)
 expect(requests.filter(p=>writerPackages.includes(p)||p.includes('pdf.worker'))).toEqual([])
 const baseline=await audit.snapshot()
 await page.getByRole('checkbox',{name:/I understand/}).check()
 await expect(baseInput).toBeEnabled()
 const topTemp=await ordinaryFixture(true)
 await baseInput.setInputFiles({name:'held-raster.pdf',mimeType:'application/pdf',buffer:Buffer.from(temp.bytes)})
 await topInput.setInputFiles({name:'PRIVATE_TOP.pdf',mimeType:'application/pdf',buffer:Buffer.from(topTemp.bytes)})
 await prepare.click()
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {heldRasterRead:{started:boolean}}).heldRasterRead.started)).toBe(true)
 await page.getByRole('button',{name:'Cancel',exact:true}).click()
 await expect(page.getByText('Cancelled. No output prepared.',{exact:true})).toBeVisible()
 await page.evaluate(()=>window.dispatchEvent(new Event('release-raster-read')))
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {heldRasterRead:{finished:boolean}}).heldRasterRead.finished)).toBe(true)
 await expect(page.getByRole('region',{name:'Verified visual copy'})).toHaveCount(0)
 // Verify the actual review, two populated pickers and live output URL existed,
 // then that lifecycle cleanup was synchronous, before the event call returns.
 async function verifyLiveLifecycle(event:'pagehide'|'pageshow'){
  const observed=await page.evaluate(event=>{
   const snapshot=()=>({
    review:Boolean(document.querySelector('[aria-label="Verified visual copy"]')),
    files:Array.from(document.querySelectorAll<HTMLInputElement>('input[type=file]')).reduce((n,i)=>n+(i.files?.length??0),0),
    urls:window.privacyAudit.urls.size,
    canvases:document.querySelectorAll('.raster-overlay-canvas').length,
    consentInputs:document.querySelectorAll('[aria-label="Verified visual copy"] input[type=checkbox]').length,
    disabled:Array.from(document.querySelectorAll<HTMLInputElement>('input[type=file]')).every(i=>i.disabled)
   })
   const before=snapshot()
   window.dispatchEvent(new PageTransitionEvent(event,{persisted:true}))
   return {before,after:snapshot()}
  },event)
  expect(observed.before.review).toBe(true);expect(observed.before.files).toBe(2);expect(observed.before.urls).toBeGreaterThan(0)
  expect(observed.before.canvases).toBe(1);expect(observed.before.consentInputs).toBe(1)
  expect(observed.after).toEqual({review:false,files:0,urls:0,canvases:0,consentInputs:0,disabled:true})
  await audit.assertClean();await audit.assertPrivate(baseline)
 }
 const hash=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex')
 for(const mode of ['original','tinted','image'] as const){
  const base=await ordinaryFixture(false,mode==='tinted',4,mode==='image'),top=await ordinaryFixture(true,mode==='tinted',4,mode==='image'),before=[hash(base.bytes),hash(top.bytes)]
  await baseInput.setInputFiles({name:'PRIVATE_BASE.pdf',mimeType:'application/pdf',buffer:Buffer.from(base.bytes)})
  await topInput.setInputFiles({name:'PRIVATE_TOP.pdf',mimeType:'application/pdf',buffer:Buffer.from(top.bytes)})
  await expect(downloadButton).toHaveCount(0)
  await page.getByLabel('Scale relative to fit').fill('50');await page.getByLabel('Horizontal offset').fill('10');await page.getByLabel('Vertical offset').fill('5')
  await page.getByLabel('Base color channel').selectOption(mode==='tinted'?'blue':'original')
  await page.getByLabel('Overlay color channel').selectOption(mode==='tinted'?'red':'original')
  await prepare.click()
  await expect(page.getByRole('heading',{name:'Review exact raster-only PDF'})).toBeFocused({timeout:40000})
  const samples=[[25,155,100,115],[25,25,75,95],[230,25,175,70],[155,230,120,165]]
  for(let i=1;i<=4;i++){
   if(i>1)await page.getByLabel('Preview page').selectOption(String(i))
   await expect(page.getByText(i+'/4 pages previewed.')).toBeVisible({timeout:30000})
   const canvas=page.getByRole('img',{name:'Rendered raster-only PDF page '+i})
   await expect(canvas).toBeVisible();await expect(canvas).toHaveAttribute('data-preview-ready','true')
   const pixels=await canvas.evaluate((el,p)=>{
    const g=(el as HTMLCanvasElement).getContext('2d')!
    return [Array.from(g.getImageData(p[0],p[1],1,1).data),Array.from(g.getImageData(p[2],p[3],1,1).data)]
   },samples[i-1])
   const want=[[0,0,255,255],[255,127,127,255]]
   for(let p=0;p<2;p++)for(let c=0;c<4;c++)expect(Math.abs(pixels[p][c]-want[p][c])).toBeLessThanOrEqual(10)
   await expect(downloadButton).toBeDisabled()
   if(i<4)await expect(consent).toBeDisabled()
  }
  await expect(consent).toBeEnabled();await consent.check();await expect(downloadButton).toBeEnabled()
  // Revisiting a page revokes consent until that page is actually decoded again.
  await page.getByLabel('Preview page').selectOption('1');await expect(consent).not.toBeChecked();await expect(downloadButton).toBeDisabled()
  await expect(page.getByRole('img',{name:'Rendered raster-only PDF page 1'})).toHaveAttribute('data-preview-ready','true')
  await consent.check()
  const dir=await mkdtemp(join(tmpdir(),'visual-overlay-proof-'))
  try{
   await writeFile(join(dir,'base.pdf'),base.bytes);await writeFile(join(dir,'top.pdf'),top.bytes)
   const [download]=await Promise.all([page.waitForEvent('download'),downloadButton.click()])
   expect(download.suggestedFilename()).toBe('visual-raster-overlay.pdf');await download.saveAs(join(dir,'result.pdf'))
   execFileSync('python3',[resolve('e2e/helpers/verifyRasterOverlay.py'),dir,mode,...before],{stdio:'pipe'})
   expect([hash(base.bytes),hash(top.bytes)]).toEqual(before)
  }finally{await rm(dir,{recursive:true,force:true})}
  await expect(downloadButton).toBeDisabled()
  await expect(page.getByText('Download requested. Check your browser’s downloads.',{exact:true})).toBeVisible()
  if(mode==='original'){
   // Defensive persisted pageshow cleanup, with a live result and download URL.
   await verifyLiveLifecycle('pageshow')
   await page.getByRole('checkbox',{name:/I understand/}).check()
  }
 }
 expect(requests).toContain(flowChunk)
 expect(await page.evaluate(()=>(window as unknown as {overlayAnchors:boolean[]}).overlayAnchors)).toEqual([true,true,true])
 // pagehide while the final reviewed result and its download URL still exist.
 await verifyLiveLifecycle('pagehide')
 await page.getByRole('checkbox',{name:/I understand/}).check()
 const plainBase=await ordinaryFixture(false),plainTop=await ordinaryFixture(true)
 await baseInput.setInputFiles({name:'PRIVATE_BASE.pdf',mimeType:'application/pdf',buffer:Buffer.from(plainBase.bytes)})
 await topInput.setInputFiles({name:'PRIVATE_TOP.pdf',mimeType:'application/pdf',buffer:Buffer.from(plainTop.bytes)})
 await page.getByLabel('Horizontal offset').fill('500');await prepare.click()
 await expect(page.getByRole('alert')).toContainText('outside');await expect(downloadButton).toHaveCount(0)
 const onePage=await ordinaryFixture(true,false,1)
 await topInput.setInputFiles({name:'one-page.pdf',mimeType:'application/pdf',buffer:Buffer.from(onePage.bytes)})
 await page.getByLabel('Horizontal offset').fill('0');await prepare.click()
 await expect(page.getByRole('alert')).toContainText('matching page counts');await expect(downloadButton).toHaveCount(0)
 const form=await formFixture()
 await baseInput.setInputFiles({name:'ordinary-form.pdf',mimeType:'application/pdf',buffer:Buffer.from(form.bytes)})
 await prepare.click()
 await expect(page.getByRole('alert')).toContainText('ordinary static PDFs');await expect(downloadButton).toHaveCount(0)
 await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')))
 await expect(baseInput).toBeDisabled();await expect(downloadButton).toHaveCount(0)
 await audit.assertClean();await audit.assertPrivate(baseline)
 await page.getByRole('button',{name:'Return to visual comparison (clears files)'}).click()
 await expect(page.getByRole('heading',{name:'Compare PDFs',exact:true})).toBeVisible()
 await expect(page.getByRole('button',{name:'Choose original PDF'})).toBeFocused()
 await expect(page.getByRole('button',{name:'Compare PDFs',exact:true})).toBeDisabled()
 await expect(page.locator('body')).not.toContainText('PRIVATE_')
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('explicit overlay mapping reuses and reorders mixed rotated source pages in actual downloaded output',async({page,context})=>{
 test.setTimeout(120_000)
 const audit=await installPrivacyAudit(page,context,'compare-pdfs')
 await page.goto('compare-pdfs/')
 await page.getByRole('button',{name:'Create visual overlay (image-only; clears selected files)'}).click()
 await page.getByRole('checkbox',{name:/I understand/}).check()
 const baseline=await audit.snapshot()
 const base=await ordinaryFixture(false),top=await ordinaryFixture(true,false,2)
 const hash=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex')
 const before=[hash(base.bytes),hash(top.bytes)]
 const baseInput=page.getByLabel('Base PDF',{exact:true}),topInput=page.getByLabel('Overlay PDF',{exact:true}),prepare=page.getByRole('button',{name:'Prepare raster-only visual preview'}),downloadButton=page.getByRole('button',{name:'Download reviewed raster-only PDF'})
 const mapping=page.getByLabel('Overlay page mapping (optional)')
 await baseInput.setInputFiles({name:'mapped-base.pdf',mimeType:'application/pdf',buffer:Buffer.from(base.bytes)})
 await topInput.setInputFiles({name:'mapped-top.pdf',mimeType:'application/pdf',buffer:Buffer.from(top.bytes)})
 await mapping.fill('2,1,3,1');await prepare.click()
 await expect(page.getByRole('alert')).toContainText('one overlay page number for each base page')
 await expect(downloadButton).toHaveCount(0)
 await mapping.fill('2, 1, 2, 1');await page.getByLabel('Scale relative to fit').fill('50')
 await prepare.click()
 await expect(page.getByRole('heading',{name:'Review exact raster-only PDF'})).toBeFocused({timeout:40000})
 for(let i=1;i<=4;i++){
  if(i>1)await page.getByLabel('Preview page').selectOption(String(i))
  await expect(page.getByText('Base page '+i+' → overlay page '+(i%2?2:1)+'.',{exact:true})).toBeVisible()
  await expect(page.getByRole('img',{name:'Rendered raster-only PDF page '+i})).toHaveAttribute('data-preview-ready','true',{timeout:30000})
  await expect(page.getByText(i+'/4 pages previewed.')).toBeVisible()
 }
 await page.getByRole('checkbox',{name:/I reviewed every page/}).check()
 const dir=await mkdtemp(join(tmpdir(),'mapped-overlay-proof-'))
 try{
  await writeFile(join(dir,'base.pdf'),base.bytes);await writeFile(join(dir,'top.pdf'),top.bytes)
  const [download]=await Promise.all([page.waitForEvent('download'),downloadButton.click()])
  await download.saveAs(join(dir,'result.pdf'))
  execFileSync('python3',[resolve('e2e/helpers/verifyMappedOverlay.py'),dir,...before],{stdio:'pipe'})
  expect([hash(base.bytes),hash(top.bytes)]).toEqual(before)
 }finally{await rm(dir,{recursive:true,force:true})}
 await mapping.fill('1, 2, 1, 2');await expect(downloadButton).toHaveCount(0)
 await topInput.setInputFiles({name:'new-top.pdf',mimeType:'application/pdf',buffer:Buffer.from(top.bytes)})
 await expect(mapping).toHaveValue('')
 await page.getByRole('button',{name:'Start over'}).click()
 await audit.assertClean();await audit.assertPrivate(baseline)
})
