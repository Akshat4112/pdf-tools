import { describe,expect,it,vi } from 'vitest'
import * as pdfjs from '../engines/pdfjs'
import type { PdfjsDocument,PdfjsPage } from '../engines/pdfjs'
import { PDFDocument,StandardFonts } from 'pdf-lib'
import { compareSelectableTextPrototype,TEXT_COMPARE_LIMITS } from '../tools/textComparePrototype'
import { CancelledError } from '../jobs/orchestrator'

const PIXEL='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg=='
async function fixture(pages:(string|{image:true}|{large:true})[],title='PRIVATE_METADATA'){
  const pdf=await PDFDocument.create();pdf.setTitle(title)
  const font=await pdf.embedFont(StandardFonts.Helvetica)
  for(const entry of pages){
    const p=pdf.addPage([600,800])
    if(typeof entry==='string'){if(entry)p.drawText(entry,{font,x:30,y:750,size:Math.min(12,500/font.widthOfTextAtSize(entry,1))})}
    else if('image' in entry){p.drawImage(await pdf.embedPng(PIXEL),{x:10,y:10,width:100,height:100})}
    else{for(let i=0;i<1400;i++)p.drawText('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',{font,x:12,y:30+(i%40)*15,size:7})}
  }
  const bytes=await pdf.save(),copy=bytes.slice()
  return {file:new File([new Uint8Array(bytes)],'PRIVATE_FILENAME.pdf',{type:'application/pdf'}),bytes,copy}
}
async function run(a:Awaited<ReturnType<typeof fixture>>,b:Awaited<ReturnType<typeof fixture>>,controller=new AbortController()){
  const result=await compareSelectableTextPrototype(a.file,b.file,controller.signal)
  expect(new Uint8Array(await a.file.arrayBuffer())).toEqual(a.copy);expect(new Uint8Array(await b.file.arrayBuffer())).toEqual(b.copy)
  return result
}
describe('Unintegrated local selectable-text comparison prototype',()=>{
  it('aligns unique identical extracted strings across insertion and reorder, not semantics',async()=>{
    const a=await fixture(['ALPHA PRIVATE_UNCHANGED','BETA','GAMMA']),b=await fixture(['GAMMA','INSERT DELTA','ALPHA PRIVATE_UNCHANGED','BETA'])
    const {summary}=await run(a,b)
    expect(summary.matches).toEqual([{before:1,after:3,positionChanged:true},{before:2,after:4,positionChanged:true},{before:3,after:1,positionChanged:true}])
    expect(summary.unmatchedAfter).toEqual([{page:2,status:'unmatched-selectable-text'}])
    expect(summary.changeCandidates).toEqual([]);expect(summary.partial).toBe(false)
    expect(JSON.stringify(summary)).not.toContain('PRIVATE_')
  })
  it('never pairs repeated content and marks image-only or blank pages unavailable',async()=>{
    const a=await fixture(['DUP','DUP',{image:true},'Unique']),b=await fixture(['DUP','Unique','DUP',''])
    const {summary}=await run(a,b)
    expect(summary.ambiguous).toEqual([{before:[1,2],after:[1,3]}])
    expect(summary.matches).toEqual([{before:4,after:2,positionChanged:true}])
    expect(summary.unmatchedBefore).toEqual([{page:3,status:'no-selectable-text'}])
    expect(summary.unmatchedAfter).toEqual([{page:4,status:'no-selectable-text'}])
    expect(summary.partial).toBe(true)
  })
  it('compares a metadata-only control without exporting either metadata or filename',async()=>{
    const a=await fixture(['PRIVATE_IDENTICAL'],'PRIVATE_OLD_TITLE'),b=await fixture(['PRIVATE_IDENTICAL'],'PRIVATE_NEW_TITLE')
    const r=await run(a,b)
    expect(r.summary.matches).toEqual([{before:1,after:1,positionChanged:false}])
    const out=await r.prepareReport({confirmLocalDownload:true,includeChangedExcerpts:false})
    expect(out.name).toBe('pdf-text-comparison.txt');expect(out.verified).toBe(true)
    const raw=new TextDecoder().decode(out.bytes),parsed=JSON.parse(raw)
    expect(parsed.matches).toEqual(r.summary.matches);expect(raw).not.toContain('PRIVATE_')
    expect(parsed.includesChangedExcerpts).toBe(false);expect(parsed).not.toHaveProperty('changedExcerpts')
  })
  it('reports one bounded changed-span candidate with explicit separate excerpt permission',async()=>{
    const a=await fixture(['ANCHOR A','Private pre OLD_SECRET tail','ANCHOR B'])
    const b=await fixture(['ANCHOR A','Private pre NEW_SECRET tail','ANCHOR B'])
    const r=await run(a,b)
    expect(r.summary.changeCandidates).toEqual([{before:2,after:2,span:{commonPrefix:12,commonSuffix:12,beforeChanged:3,afterChanged:3}}])
    await expect(r.prepareReport({confirmLocalDownload:false,includeChangedExcerpts:true} as never)).rejects.toMatchObject({code:'E-CONFIG-01'})
    const summary=await r.prepareReport({confirmLocalDownload:true,includeChangedExcerpts:false}),detail=await r.prepareReport({confirmLocalDownload:true,includeChangedExcerpts:true})
    const raw=new TextDecoder().decode(summary.bytes),json=JSON.parse(new TextDecoder().decode(detail.bytes))
    expect(raw).not.toMatch(/Private|OLD|NEW|SECRET|PRIVATE_/)
    expect(json.changedExcerpts).toEqual([{before:2,after:2,excerpts:{before:'OLD',after:'NEW',beforeTruncated:false,afterTruncated:false}}])
    expect(JSON.stringify(json)).not.toMatch(/Private pre|SECRET|PRIVATE_FILENAME|PRIVATE_METADATA/)
    expect(detail.bytes.length).toBeLessThan(TEXT_COMPARE_LIMITS.reportBytes)
  })
  it('does not guess multi-page unmatched changes; caps actual large page extraction and report excerpts',async()=>{
    const a=await fixture(['same','first A','second A','end',{large:true}]),b=await fixture(['same','first B','second B','end','small'])
    const r=await run(a,b);expect(r.summary.changeCandidates).toEqual([])
    expect(r.summary.unmatchedBefore).toContainEqual({page:5,status:'inspection-limit'})
    expect(r.summary.partial).toBe(true)
    const c=await fixture(['A'.repeat(260)]),d=await fixture(['B'.repeat(260)])
    const long=await run(c,d)
    const parsed=JSON.parse(new TextDecoder().decode((await long.prepareReport({confirmLocalDownload:true,includeChangedExcerpts:true})).bytes))
    expect(parsed.changedExcerpts[0].excerpts.before).toHaveLength(160)
    expect(parsed.changedExcerpts[0].excerpts.beforeTruncated).toBe(true)
  })
  it('cancels the whole operation on discarded worker-chunk cap and on a pending reader',async()=>{
    const a=await fixture(['one']),b=await fixture(['two'])
    const destroy=vi.fn(async()=>{}),cleanup=vi.fn()
    let stream=new ReadableStream<{items:Array<{str:string;hasEOL:boolean}>}>({
      pull(controller){controller.enqueue({items:[{str:'x'.repeat(TEXT_COMPARE_LIMITS.pageChars+1),hasEOL:false}]})}
    })
    const doc={numPages:1,getPage:async()=>({cleanup,streamTextContent:()=>stream}) as unknown as PdfjsPage,destroy} as unknown as PdfjsDocument
    const spy=vi.spyOn(pdfjs,'openDocument').mockResolvedValue(doc)
    try{
      await expect(compareSelectableTextPrototype(a.file,b.file,new AbortController().signal)).rejects.toBeInstanceOf(CancelledError)
      expect(destroy).toHaveBeenCalledTimes(2)
      stream=new ReadableStream({start(){ /* intentionally no chunk: blocked worker */ }})
      const active=new AbortController()
      const pending=compareSelectableTextPrototype(a.file,b.file,active.signal)
      setTimeout(()=>active.abort(),20)
      await expect(pending).rejects.toBeInstanceOf(CancelledError)
      expect(destroy).toHaveBeenCalledTimes(4);expect(cleanup).toHaveBeenCalledTimes(2)
    }finally{spy.mockRestore()}
  })
  it('cancels extraction without publishing a result, refuses page limits and invalid input, and invalidates report on abort',async()=>{
    const a=await fixture(['one','two']),b=await fixture(['one','two'])
    const c=new AbortController()
    await expect(compareSelectableTextPrototype(a.file,b.file,c.signal,(done)=>{if(done===1)c.abort()})).rejects.toBeInstanceOf(CancelledError)
    const big=await fixture(Array.from({length:41},()=>''));await expect(run(big,a)).rejects.toMatchObject({code:'E-INPUT-04'})
    const invalid=new File(['not PDF'],'invalid.pdf',{type:'application/pdf'})
    await expect(compareSelectableTextPrototype(invalid,a.file,new AbortController().signal)).rejects.toMatchObject({code:'E-INPUT-03'})
    const signal=new AbortController(),r=await run(a,b,signal);signal.abort()
    await expect(r.prepareReport({confirmLocalDownload:true,includeChangedExcerpts:false})).rejects.toBeInstanceOf(CancelledError)
  })
})
