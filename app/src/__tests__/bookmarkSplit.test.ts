import { readFileSync } from 'node:fs'
import { describe,expect,it } from 'vitest'
import { PDFDocument,PDFHexString,PDFName,PDFRawStream,degrees } from 'pdf-lib'
import { unzipSync } from 'fflate'
import { indirectStreamLengthFixture,explicitSignatureFixture } from './rewriteSafetyFixtures'
import { inspectBookmarkSplitSource,planBookmarkSplit,startBookmarkSplit,type BookmarkSplitSource } from '../tools/bookmarkSplit'
import { openDocument } from '../engines/pdfjs'

const source=new Uint8Array(readFileSync('../fixtures/pdf/F-014-outline.pdf'))
async function inspect(bytes:Uint8Array=source){return inspectBookmarkSplitSource(bytes,new AbortController().signal)}
async function pageTexts(bytes:Uint8Array){
  const pdf=await openDocument(bytes,{strict:true,quiet:true})
  try{
    const texts:string[]=[]
    for(let i=1;i<=pdf.numPages;i++){const page=await pdf.getPage(i);texts.push((await page.getTextContent()).items.map(item=>item.str).join(' '));page.cleanup()}
    return texts
  }finally{await pdf.destroy()}
}
const N=PDFName.of
async function fixture(titles:string[],targets:number[],kind='direct'){
  const pdf=await PDFDocument.create()
  const pages=Array.from({length:4},(_,i)=>{const page=pdf.addPage([180+i*2,220+i*3]);page.setRotation(degrees(i*90));page.drawText(`Section page ${i+1}`,{x:20,y:80});return page})
  const root=pdf.context.obj({Type:'Outlines',Count:titles.length}),rootRef=pdf.context.register(root)
  const nodes=titles.map((title,i)=>pdf.context.obj({Title:PDFHexString.fromText(title),Parent:rootRef,Dest:[pages[targets[i]-1].ref,N('Fit')]}))
  const refs=nodes.map(node=>pdf.context.register(node))
  for(let i=0;i<nodes.length;i++){if(i)nodes[i].set(N('Prev'),refs[i-1]);if(i+1<nodes.length)nodes[i].set(N('Next'),refs[i+1])}
  root.set(N('First'),refs[0]);root.set(N('Last'),refs[refs.length-1]);pdf.catalog.set(N('Outlines'),rootRef)
  if(kind==='named'){nodes[0].set(N('Dest'),N('Chapter'));pdf.catalog.set(N('Dests'),pdf.context.obj({Chapter:[pages[0].ref,N('Fit')]}))}
  if(kind==='remote'){nodes[0].delete(N('Dest'));nodes[0].set(N('A'),pdf.context.obj({S:'GoToR',D:[0,N('Fit')],F:PDFHexString.fromText('other.pdf')}))}
  if(kind==='chained'){nodes[0].delete(N('Dest'));nodes[0].set(N('A'),pdf.context.obj({S:'GoTo',D:[pages[0].ref,N('Fit')],Next:{S:'JavaScript',JS:PDFHexString.fromText('unsafe')}}))}
  if(kind==='cycle')nodes[1].set(N('Next'),refs[0])
  if(kind==='annotated')pages[0].node.addAnnot(pdf.context.register(pdf.context.obj({Type:'Annot',Subtype:'Square',Rect:[20,20,50,50]})))
  return pdf.save()
}

describe('bookmark section planning',()=>{
  it('independently resolves top-level and nested local explicit destinations from the Reader fixture',async()=>{
    const result=await inspect()
    expect(result).toEqual({pageCount:6,bookmarks:[
      {title:'Part One',depth:1,page:1},{title:'Section A',depth:2,page:2},{title:'Section B',depth:2,page:3},
      {title:'Part Two',depth:1,page:4},{title:'Section C',depth:2,page:5},
    ]})
    expect(planBookmarkSplit(result,1)).toEqual([
      {name:'1-Part One.pdf',start:1,end:3},{name:'2-Part Two.pdf',start:4,end:6},
    ])
    expect(planBookmarkSplit(result,2)).toEqual([
      {name:'1-Opening-pages.pdf',start:1,end:1},{name:'2-Section A.pdf',start:2,end:2},
      {name:'3-Section B.pdf',start:3,end:4},{name:'4-Section C.pdf',start:5,end:6},
    ])
  })
  it('sanitizes hostile/duplicate headings and uses unique ordered filenames',async()=>{
    const result=await inspect(await fixture(['../../Über章','../Über章','CON','name:unsafe'],[1,2,3,4]))
    const plan=planBookmarkSplit(result,1)
    expect(plan.map(part=>part.name)).toEqual(['1-Über章.pdf','2-Über章.pdf','3-_CON.pdf','4-nameunsafe.pdf'])
    expect(plan.map(part=>[part.start,part.end])).toEqual([[1,1],[2,2],[3,3],[4,4]])
  })
  it('refuses duplicate and nonmonotonic targets, missing depth and single whole-document section',async()=>{
    for(const targets of [[1,1],[3,2]]){
      const inspected=await inspect(await fixture(['First','Second'],targets))
      expect(()=>planBookmarkSplit(inspected,1)).toThrow('duplicate, unresolved or out-of-order')
    }
    const result=await inspect()
    expect(()=>planBookmarkSplit(result,3)).toThrow('at least one entry')
    const single:BookmarkSplitSource={pageCount:5,bookmarks:[{title:'One',page:1,depth:1}]}
    expect(()=>planBookmarkSplit(single,1)).toThrow('only one PDF')
  })
  it.each(['named','remote','chained','cycle','annotated'])('fails closed on %s bookmarks or unsupported source features',async kind=>{
    await expect(inspect(await fixture(['One','Two'],[1,2],kind))).rejects.toMatchObject({code:'E-CONFIG-01',recovery:'retry-file'})
  })
  it('rejects a PDF without an outline',async()=>{
    const pdf=await PDFDocument.create();pdf.addPage()
    await expect(inspect(await pdf.save())).rejects.toMatchObject({message:'This PDF has no supported bookmarks.'})
  })
})
describe('bookmark ZIP output',()=>{
  it.each([1,2])('reopens every extracted section and verifies independent page order for depth %s',async depth=>{
    const before=source.slice(), planned=planBookmarkSplit(await inspect(),depth)
    const job=startBookmarkSplit({file:{displayName:'outline.pdf',bytes:source},depth})
    await job.completion
    expect(job.state).toBe('done')
    expect(job.result?.name).toBe('outline-bookmarks.zip')
    const entries=unzipSync(job.result!.bytes)
    expect(Object.keys(entries)).toEqual(planned.map(part=>part.name))
    const original=await pageTexts(source), actual:string[]=[]
    for(const part of planned){
      const texts=await pageTexts(entries[part.name])
      expect(texts).toEqual(original.slice(part.start-1,part.end))
      actual.push(...texts)
    }
    expect(actual).toEqual(original)
    expect(source).toEqual(before)
  })
  it('refuses ambiguous source stream lengths and orphan signature indicators before rewriting',async()=>{
    for(const bytes of [indirectStreamLengthFixture(),await explicitSignatureFixture(undefined,true)]){
      const before=bytes.slice()
      const job=startBookmarkSplit({file:{displayName:'unsafe.pdf',bytes},depth:1})
      await job.completion
      expect(job.state).toBe('failed')
      expect(job.result).toBeUndefined()
      expect(job.error?.message).toMatch(/signature indicator|cannot be safely rewritten/)
      expect(bytes).toEqual(before)
    }
  })
  it('rejects a hidden nonmember page reference before any section is copied',async()=>{
    const bytes=await fixture(['First','Second'],[1,3])
    const pdf=await PDFDocument.load(bytes,{updateMetadata:false})
    const marker='% PRIVATE_NEXT_PAGE_SYNTHETIC\n'
    const third=pdf.getPage(2)
    third.node.addContentStream(pdf.context.register(pdf.context.stream(marker)))
    // A non-annotation reference can also cause copyPages to traverse another page.
    pdf.getPage(0).node.set(N('SyntheticNestedReference'),pdf.context.obj({Nested:[third.ref]}))
    const input=await pdf.save(),before=input.slice()
    const loaded=await PDFDocument.load(input,{updateMetadata:false})
    expect(loaded.context.enumerateIndirectObjects().some(([,obj])=>obj instanceof PDFRawStream&&new TextDecoder().decode(obj.getContents()).includes(marker))).toBe(true)
    const job=startBookmarkSplit({file:{displayName:'linked.pdf',bytes:input},depth:1})
    await job.completion
    expect(job.state).toBe('failed')
    expect(job.error?.message).toContain('cannot be safely separated')
    expect(job.result).toBeUndefined()
    expect(input).toEqual(before)
  })

  it('never exposes partial archives for invalid target depth or cancellation',async()=>{
    const bytes=await fixture(['One','Two'],[1,1])
    const invalid=startBookmarkSplit({file:{displayName:'duplicate.pdf',bytes},depth:1})
    await invalid.completion
    expect(invalid.state).toBe('failed')
    expect(invalid.result).toBeUndefined()
    const cancelled=startBookmarkSplit({file:{displayName:'outline.pdf',bytes:source},depth:1},{
      onProgress:progress=>{if(progress.fraction>0)cancelled.cancel()},
    })
    await cancelled.completion
    expect(cancelled.state).toBe('cancelled')
    expect(cancelled.result).toBeUndefined()
  })
})
