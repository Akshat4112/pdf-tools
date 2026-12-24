import { test,expect,type Page } from '@playwright/test'
import { PDFDocument,StandardFonts } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
import { installPrivacyAudit } from './helpers/privacyAudit'
const harness='compare-pdfs/'
async function fixture(pages:string[],large=false){
  const pdf=await PDFDocument.create();pdf.setTitle('PRIVATE_META')
  const font=await pdf.embedFont(StandardFonts.Helvetica)
  for(const entry of pages){
    const p=pdf.addPage([600,800])
    p.drawText(entry,{font,x:30,y:750,size:12})
    if(large)for(let i=0;i<2400;i++)p.drawText('Local synthetic stream chunk '+i,{font,x:30,y:20+(i%45)*16,size:8})
  }
  return Buffer.from(await pdf.save())
}
async function setSource(page:Page,which:'Original PDF'|'Revised PDF',bytes:Buffer){
  await page.getByLabel('Choose '+which[0].toLowerCase()+which.slice(1),{exact:true}).setInputFiles({name:'PRIVATE_FILE.pdf',mimeType:'application/pdf',buffer:bytes})
}
async function instrument(page:Page){
  const remote:string[]=[],errors:string[]=[]
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin==='http://127.0.0.1:4178'||['blob:','data:'].includes(url.protocol))return route.continue()
    remote.push(url.origin);return route.abort()
  })
  page.on('pageerror',error=>errors.push(error.message))
  await page.addInitScript(()=>{
    const w=window as typeof window & {__researchWorkers:{created:number;terminated:number;active:number};__researchRead:{armed:boolean;actualChunks:number;pendingAbort:boolean;action?:'cancel'|'replace'|'reset'}}
    w.__researchWorkers={created:0,terminated:0,active:0}
    w.__researchRead={armed:false,actualChunks:0,pendingAbort:false}
    const NativeWorker=window.Worker,ended=new WeakSet<Worker>()
    window.Worker=class extends NativeWorker{
      constructor(url:string|URL,options?:WorkerOptions){super(url,options);w.__researchWorkers.created++;w.__researchWorkers.active++}
      override terminate(){if(!ended.has(this)){ended.add(this);w.__researchWorkers.terminated++;w.__researchWorkers.active--}super.terminate()}
    }
    // Observe the REAL native ReadableStream reader's promises, not a mock.
    // Once a real PDF.js text chunk has arrived, abort on a subsequent read
    // whose real promise has not settled by the next microtask.
    const proto=ReadableStreamDefaultReader.prototype,original=proto.read,textReaders=new WeakSet<ReadableStreamDefaultReader<unknown>>()
    proto.read=function(this:ReadableStreamDefaultReader<unknown>){
      const pending=original.call(this),state=w.__researchRead
      let settled=false
      void pending.then(value=>{
        settled=true
        const chunk=value.value as {items?:Array<{str?:unknown}>}|undefined
        if(!value.done&&Array.isArray(chunk?.items)&&chunk.items.some(item=>typeof item.str==='string')){state.actualChunks++;textReaders.add(this)}
      },()=>{settled=true})
      if(state.armed&&textReaders.has(this)&&!state.pendingAbort)queueMicrotask(()=>{
        if(settled||!state.armed||state.pendingAbort)return
        const button=[...document.querySelectorAll('button')].find(x=>x.textContent==='Cancel')
        if(button&&!button.hidden){
          state.pendingAbort=true
          if(state.action==='reset')[...document.querySelectorAll('button')].find(x=>x.textContent==='Clear files')?.click()
          else if(state.action==='replace'){
            const input=document.querySelectorAll<HTMLInputElement>('input[type=file]')[1],selected=input.files?.[0]
            if(selected){const selection=new DataTransfer();selection.items.add(new File([selected],'SYNTHETIC_REPLACEMENT.pdf',{type:'application/pdf'}));input.files=selection.files;input.dispatchEvent(new Event('change',{bubbles:true}))}
          }else button.click()
        }
      })
      return pending
    }
  })
  return {remote,errors}
}
const workers=(page:Page)=>page.evaluate(()=> (window as unknown as {__researchWorkers:{created:number;terminated:number;active:number}}).__researchWorkers)

const switchMode=async(page:Page)=>{await page.goto(harness);await page.getByRole('button',{name:'Switch to selectable-text comparison (clears selected files)'}).click();await expect(page.getByRole('heading',{name:'Compare PDFs: selectable text'})).toBeFocused()}
const run=(page:Page)=>page.getByRole('button',{name:'Compare selectable text',exact:true})
const findings=(page:Page)=>page.getByRole('heading',{name:'Selectable-text findings',exact:true})
const prepare=(page:Page)=>page.getByRole('button',{name:'Prepare report',exact:true})
const downloadButton=(page:Page)=>page.getByRole('button',{name:'Download reviewed report',exact:true})
test('actual public comparison, summary-first consent and exact independently parsed report',async({page,context})=>{
  const audit=await installPrivacyAudit(page,context,'compare-pdfs')
  const downloads:string[]=[];page.on('download',d=>downloads.push(d.suggestedFilename()))
  await switchMode(page)
  const baseline=await audit.snapshot()
  const a=await fixture(['ANCHOR A','Private pre OLD_SECRET tail','ANCHOR B']),b=await fixture(['ANCHOR A','Private pre NEW_SECRET tail','ANCHOR B'])
  await setSource(page,'Original PDF',a);await setSource(page,'Revised PDF',b);await run(page).press('Enter')
  await expect(findings(page)).toBeFocused();await expect(page.getByText('Changed-span candidates (1)')).toBeVisible()
  await expect(page.getByRole('region',{name:'Selectable-text findings'})).not.toContainText(/PRIVATE_|OLD_SECRET|NEW_SECRET/)
  await expect(prepare(page)).toBeDisabled();await page.getByLabel('Prepare a local report for review').check();await prepare(page).click()
  await expect(page.getByRole('heading',{name:'Review exact report before downloading'})).toBeFocused()
  const preview=page.getByLabel('Exact report text'),plain=(await preview.textContent())!
  const base=JSON.parse(plain);expect(base.includesChangedExcerpts).toBe(false);expect(base.matches).toEqual([{before:1,after:1,positionChanged:false},{before:3,after:3,positionChanged:false}]);expect(base.changeCandidates[0].span.beforeChanged).toBe(3);expect(plain).not.toMatch(/PRIVATE_|OLD_SECRET|NEW_SECRET/)
  expect(downloads).toEqual([]);await expect(downloadButton(page)).toBeDisabled()
  await page.getByLabel('Include bounded changed-text excerpts',{exact:false}).check();await expect(preview).toHaveCount(0);await prepare(page).click();await expect(preview).toBeVisible()
  const viewed=(await preview.textContent())!,data=JSON.parse(viewed);expect(data.changedExcerpts[0].excerpts).toEqual({before:'OLD',after:'NEW',beforeTruncated:false,afterTruncated:false});expect(viewed).not.toMatch(/SECRET|PRIVATE_|Private pre/)
  expect(downloads).toEqual([]);await page.getByLabel('I reviewed the report and want to download it to this device').check()
  const [file]=await Promise.all([page.waitForEvent('download'),downloadButton(page).press('Enter')]);expect(file.suggestedFilename()).toBe('pdf-text-comparison.txt');expect(await readFile((await file.path())!,'utf8')).toBe(viewed)
  await expect(downloadButton(page)).toBeDisabled();await page.getByRole('button',{name:'Discard report'}).click();await expect(prepare(page)).toBeFocused();await expect(preview).toHaveCount(0)
  await setSource(page,'Revised PDF',a);await expect(findings(page)).toHaveCount(0);await run(page).click();await expect(page.getByText('Changed-span candidates (0)')).toBeVisible()
  await page.getByRole('button',{name:'Clear files'}).click();await expect(page.getByLabel('Choose original PDF')).toBeFocused();await expect(run(page)).toBeDisabled();await expect(findings(page)).toHaveCount(0)
  await page.getByRole('button',{name:'Return to visual comparison (clears files)'}).click();await expect(page.getByRole('button',{name:'Choose original PDF'})).toBeFocused();await expect(page.getByRole('button',{name:'Compare PDFs',exact:true})).toBeDisabled()
  expect(downloads).toEqual(['pdf-text-comparison.txt']);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await audit.assertPrivate(baseline);await audit.assertClean()
})
test('actual browser cancels, replaces and resets in a real pending extraction stream',async({page})=>{
  const {remote,errors}=await instrument(page);let downloaded=false;page.on('download',()=>downloaded=true)
  await switchMode(page);const big=await fixture(['large synthetic source'],true),small=await fixture(['healthy local source'])
  await setSource(page,'Original PDF',big);await setSource(page,'Revised PDF',small)
  const arm=async(action:'cancel'|'replace'|'reset')=>page.evaluate(action=>{const state=(window as unknown as {__researchRead:{armed:boolean;pendingAbort:boolean;actualChunks:number;action:string}}).__researchRead;Object.assign(state,{armed:true,pendingAbort:false,actualChunks:0,action})},action)
  for(const action of ['cancel','replace','reset'] as const){
    await arm(action);await run(page).click();await expect(page.getByRole('status').filter({hasText:action==='cancel'?'Comparison cancelled; no report retained.':action==='replace'?'Source changed; previous findings and report discarded.':'Sources and reports cleared.'})).toBeVisible()
    await expect(findings(page)).toHaveCount(0);await expect.poll(async()=> (await workers(page)).active).toBe(0)
    const read=await page.evaluate(()=> (window as unknown as {__researchRead:{actualChunks:number;pendingAbort:boolean}}).__researchRead);expect(read.actualChunks).toBeGreaterThan(0);expect(read.pendingAbort).toBe(true)
  }
  await expect(run(page)).toBeDisabled();await expect(page.getByLabel('Choose original PDF')).toBeFocused();await page.evaluate(()=>{(window as unknown as {__researchRead:{armed:boolean}}).__researchRead.armed=false});await setSource(page,'Original PDF',small);await setSource(page,'Revised PDF',small);await run(page).click();await expect(findings(page)).toBeVisible();await expect(page.getByText('Unique equal extracted sequences (1)')).toBeVisible();await expect.poll(async()=> (await workers(page)).active).toBe(0);expect(downloaded).toBe(false);expect(remote).toEqual([]);expect(errors).toEqual([])
})

test('partial comparison leaves repeated, blank and unmatched pages unaligned',async({page})=>{
 await switchMode(page);const a=await fixture(['MATCH','REPEAT','REPEAT','','OLD TEXT']),b=await fixture(['MATCH','REPEAT','NEW TEXT'])
 await setSource(page,'Original PDF',a);await setSource(page,'Revised PDF',b);await run(page).click();await expect(findings(page)).toBeVisible()
 await expect(page.getByText('Partial comparison: unavailable pages are not compared.')).toBeVisible();await expect(page.getByText('Unique equal extracted sequences (1)')).toBeVisible();await expect(page.getByText('Repeated sequences, not aligned (1)')).toBeVisible();await expect(page.getByText('Original: 2, 3; revised: 2')).toBeVisible();await expect(page.getByText('Page 4: No selectable text (may be scanned, blank or image-only)')).toBeVisible();await expect(page.getByText('Changed-span candidates (0)')).toBeVisible();await expect(prepare(page)).toBeDisabled()
 await setSource(page,'Original PDF',await fixture(Array.from({length:41},()=> 'Over page cap')));await run(page).click();await expect(page.getByRole('alert')).toContainText('Comparison unavailable');await expect(findings(page)).toHaveCount(0)
 await setSource(page,'Original PDF',b);await run(page).click();await expect(page.getByText('Unique equal extracted sequences (3)')).toBeVisible()
})
