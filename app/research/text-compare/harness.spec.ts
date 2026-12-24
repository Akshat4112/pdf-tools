import { test,expect,type Page } from '@playwright/test'
import { PDFDocument,StandardFonts } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
const harness='/research/text-compare/'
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
  await page.getByLabel(which,{exact:true}).setInputFiles({name:'PRIVATE_FILE.pdf',mimeType:'application/pdf',buffer:bytes})
}
async function instrument(page:Page){
  const remote:string[]=[],errors:string[]=[]
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin==='http://127.0.0.1:4193'||['blob:','data:'].includes(url.protocol))return route.continue()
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
        const button=document.getElementById('cancel') as HTMLButtonElement|null
        if(button&&!button.hidden){
          state.pendingAbort=true
          if(state.action==='reset')document.getElementById('reset')?.click()
          else if(state.action==='replace'){
            const input=document.getElementById('after') as HTMLInputElement,selected=input.files?.[0]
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
test('explicit review, consent, exact report download, discard, source replacement and reset',async({page})=>{
  const {remote,errors}=await instrument(page),downloads:string[]=[]
  page.on('download',d=>downloads.push(d.suggestedFilename()))
  await page.goto(harness)
  const a=await fixture(['ANCHOR A','Private pre OLD_SECRET tail','ANCHOR B'])
  const b=await fixture(['ANCHOR A','Private pre NEW_SECRET tail','ANCHOR B'])
  await setSource(page,'Original PDF',a);await setSource(page,'Revised PDF',b)
  await page.getByRole('button',{name:'Compare selectable text'}).press('Enter')
  await expect(page.getByRole('heading',{name:'Local comparison findings'})).toBeFocused()
  await expect(page.getByRole('status')).toContainText('Supported extracted-text comparison complete')
  await expect(page.getByLabel('Comparison summary',{exact:true})).not.toContainText('PRIVATE_')
  await expect(page.getByRole('button',{name:'Review report'})).toBeDisabled()
  await page.getByLabel('I want to prepare a local report for review').check()
  await page.getByRole('button',{name:'Review report'}).click()
  await expect(page.getByRole('heading',{name:'Review exact report before download'})).toBeFocused()
  const defaultReport=await page.getByLabel('Exact report preview').textContent()
  expect(JSON.parse(defaultReport!).includesChangedExcerpts).toBe(false);expect(defaultReport).not.toMatch(/PRIVATE_|OLD_SECRET|NEW_SECRET/)
  expect(downloads).toEqual([]);await expect(page.getByRole('button',{name:'Download reviewed report'})).toBeDisabled()
  await page.getByLabel('Include bounded changed-text excerpts',{exact:false}).check()
  await expect(page.getByRole('heading',{name:'Review exact report before download'})).toBeHidden()
  await page.getByRole('button',{name:'Review report'}).click()
  const viewed=await page.getByLabel('Exact report preview').textContent(),parsed=JSON.parse(viewed!)
  expect(parsed.changedExcerpts[0].excerpts).toEqual({before:'OLD',after:'NEW',beforeTruncated:false,afterTruncated:false})
  expect(viewed).not.toMatch(/SECRET|PRIVATE_|Private pre/)
  expect(downloads).toEqual([])
  await page.getByLabel('I reviewed this report and want to download it locally').check()
  const [file]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download reviewed report'}).press('Enter')])
  expect(file.suggestedFilename()).toBe('pdf-text-comparison.txt')
  expect(await readFile((await file.path())!,'utf8')).toBe(viewed)
  await expect(page.getByRole('button',{name:'Download reviewed report'})).toBeDisabled()
  await page.getByRole('button',{name:'Discard review'}).click();await expect(page.getByRole('button',{name:'Review report'})).toBeFocused()
  await expect(page.getByRole('heading',{name:'Review exact report before download'})).toBeHidden()
  await page.getByRole('button',{name:'Review report'}).click()
  await page.getByLabel('I reviewed this report and want to download it locally').check()
  await setSource(page,'Revised PDF',a)
  await expect(page.getByRole('heading',{name:'Local comparison findings'})).toBeHidden()
  expect(await page.getByLabel('Exact report preview').textContent()).toBe('')
  await page.getByRole('button',{name:'Compare selectable text'}).click()
  await expect(page.getByRole('heading',{name:'Local comparison findings'})).toBeVisible()
  expect(JSON.parse((await page.getByLabel('Comparison summary').textContent())!).changeCandidates).toEqual([])
  await page.getByRole('button',{name:'Start over'}).click();await expect(page.getByLabel('Original PDF',{exact:true})).toBeFocused()
  await expect(page.getByRole('button',{name:'Compare selectable text'})).toBeDisabled()
  await expect(page.getByRole('heading',{name:'Local comparison findings'})).toBeHidden()
  await expect.poll(async()=> (await workers(page)).active).toBe(0)
  expect((await workers(page)).created).toBeGreaterThanOrEqual(4)
  expect(remote).toEqual([]);expect(errors).toEqual([]);expect(downloads).toEqual(['pdf-text-comparison.txt'])
})
test('actual browser cancels during a real pending extraction stream and recovers',async({page})=>{
  const {remote,errors}=await instrument(page);let downloaded=false;page.on('download',()=>downloaded=true)
  await page.goto(harness)
  const big=await fixture(['large synthetic source'],true),small=await fixture(['healthy local source'])
  await setSource(page,'Original PDF',big);await setSource(page,'Revised PDF',small)
  await page.evaluate(()=>{(window as unknown as {__researchRead:{armed:boolean}}).__researchRead.armed=true})
  await page.getByRole('button',{name:'Compare selectable text'}).click()
  await expect(page.getByRole('status')).toContainText('Comparison cancelled; no report retained.')
  const read=await page.evaluate(()=> (window as unknown as {__researchRead:{actualChunks:number;pendingAbort:boolean}}).__researchRead)
  expect(read.actualChunks).toBeGreaterThan(0);expect(read.pendingAbort).toBe(true)
  await expect(page.getByRole('button',{name:'Compare selectable text'})).toBeFocused()
  await expect(page.getByRole('heading',{name:'Local comparison findings'})).toBeHidden()
  expect(downloaded).toBe(false)
  await expect.poll(async()=> (await workers(page)).active).toBe(0)
  const stopped=await workers(page);expect(stopped.created).toBeGreaterThanOrEqual(2);expect(stopped.terminated).toBe(stopped.created)
  await page.evaluate(()=>{(window as unknown as {__researchRead:{armed:boolean}}).__researchRead.armed=false})
  await setSource(page,'Original PDF',small);await page.getByRole('button',{name:'Compare selectable text'}).click()
  await expect(page.getByRole('heading',{name:'Local comparison findings'})).toBeVisible()
  expect(JSON.parse((await page.getByLabel('Comparison summary').textContent())!).matches).toEqual([{before:1,after:1,positionChanged:false}])
  await expect.poll(async()=> (await workers(page)).active).toBe(0)
  expect(remote).toEqual([]);expect(errors).toEqual([])
})

test('source replacement and reset during the same real pending reader prevent stale reports',async({page})=>{
  const {remote,errors}=await instrument(page)
  await page.goto(harness)
  const big=await fixture(['large synthetic source'],true),small=await fixture(['healthy local source'])
  await setSource(page,'Original PDF',big);await setSource(page,'Revised PDF',small)
  const arm=async(action:'replace'|'reset')=>page.evaluate(action=>{
    const state=(window as unknown as {__researchRead:{armed:boolean;pendingAbort:boolean;actualChunks:number;action:string}}).__researchRead
    state.armed=true;state.pendingAbort=false;state.actualChunks=0;state.action=action
  },action)
  await arm('replace');await page.getByRole('button',{name:'Compare selectable text'}).click()
  await expect(page.getByRole('status')).toContainText('Revised source changed; previous findings discarded.')
  await expect(page.getByRole('heading',{name:'Local comparison findings'})).toBeHidden()
  await expect.poll(async()=> (await workers(page)).active).toBe(0)
  expect(await page.evaluate(()=> (window as unknown as {__researchRead:{pendingAbort:boolean}}).__researchRead.pendingAbort)).toBe(true)
  await arm('reset');await page.getByRole('button',{name:'Compare selectable text'}).click()
  await expect(page.getByRole('status')).toContainText('Sources and reports cleared.')
  await expect(page.getByLabel('Original PDF',{exact:true})).toBeFocused()
  await expect(page.getByRole('button',{name:'Compare selectable text'})).toBeDisabled()
  await expect(page.getByRole('heading',{name:'Local comparison findings'})).toBeHidden()
  await expect.poll(async()=> (await workers(page)).active).toBe(0)
  const evidence=await page.evaluate(()=> (window as unknown as {__researchRead:{pendingAbort:boolean;actualChunks:number}}).__researchRead)
  expect(evidence.pendingAbort).toBe(true);expect(evidence.actualChunks).toBeGreaterThan(0)
  expect(remote).toEqual([]);expect(errors).toEqual([])
})
