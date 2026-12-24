/** Bounded selectable-text comparison; used by the separately chosen local text workspace and isolated research harness. */
import { openDocument, type PdfjsDocument, type PdfjsPage } from '../engines/pdfjs'
import { CancelledError } from '../jobs/orchestrator'
import { verifyOutput } from '../outputs/verify'
import { QUOTAS, toolError } from '../registry'
import { validateFile } from '../validation/validate'
import { COMPARE_LIMITS } from './compareFlow'

export const TEXT_COMPARE_LIMITS = {
  maxBytes: COMPARE_LIMITS.maxBytes, maxPages: COMPARE_LIMITS.maxPages,
  pageChars: 64_000, pageItems: 10_000, totalChars: 1_000_000, totalItems: 80_000,
  pageChunks: 512, totalChunks: 2048, excerptCodePoints: 160, reportBytes: 256_000,
} as const
type Unsupported = 'no-selectable-text' | 'unsupported-extraction' | 'inspection-limit'
type PageText = {page:number; text:string} | {page:number; status:Unsupported}
type Match = {before:number; after:number; positionChanged:boolean}
type Ambiguous = {before:number[]; after:number[]}
type Span = {commonPrefix:number; commonSuffix:number; beforeChanged:number; afterChanged:number}
type Change = {before:number; after:number; span:Span}
type Unmatched = {page:number; status:'unmatched-selectable-text'|Unsupported}
interface Summary {
  schemaVersion:1; interpretation:'exact-extracted-text-only'; partial:boolean
  pages:{before:number;after:number}; matches:Match[]; ambiguous:Ambiguous[]
  changeCandidates:Change[]; unmatchedBefore:Unmatched[]; unmatchedAfter:Unmatched[]
  scope:readonly string[]
}
const scope = [
  'This is exact equality of supported PDF.js extracted character sequences, not semantic, visual, reading-order, or complete document equivalence.',
  'Only unique equal sequences among inspected supported pages are paired. A changed page number can be caused by insertion, deletion or a move; it does not prove which.',
  'Repeated sequences are unaligned even if page numbers match. Unmatched pages are not proven additions or deletions.',
  'Changed-span candidates are single unmatched pages within the same adjacent matched anchors; spans use a common prefix and suffix, not a complete edit script.',
  'No OCR, form-field, annotation, metadata, image, layout, font or visible-text-only comparison. Empty extraction can indicate blank, scanned, image-only or unsupported content; use the existing rendered comparison.',
  'Partial reports omit unavailable text and counts are not exhaustive. Reports include page positions and changed character counts even without excerpts.',
] as const
function check(signal:AbortSignal){if(signal.aborted)throw new CancelledError()}
type Budget={chars:number;items:number;chunks:number}
/** Interrupt pending file/page/reader promises even if teardown cannot settle them. */
async function interruptible<T>(pending:Promise<T>,signal:AbortSignal):Promise<T>{
  let rejectAbort:(error:CancelledError)=>void=()=>{}
  const cancelled=new Promise<never>((_,reject)=>{rejectAbort=reject})
  const abort=()=>rejectAbort(new CancelledError())
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()
  try{return await Promise.race([pending,cancelled])}finally{signal.removeEventListener('abort',abort)}
}
const unavailable=(page:number,status:Unsupported):PageText=>({page,status})
const hasText=(p:PageText):p is {page:number;text:string}=>'text' in p
async function readPage(p:PdfjsPage,page:number,owner:AbortController,total:Budget):Promise<PageText>{
  const signal=owner.signal,limits=TEXT_COMPARE_LIMITS
  if(total.chars>=limits.totalChars||total.items>=limits.totalItems)return unavailable(page,'inspection-limit')
  let reader:ReturnType<ReturnType<PdfjsPage['streamTextContent']>['getReader']>|undefined
  let chars=0,items=0,chunks=0,status:Unsupported|undefined
  const parts:string[]=[]
  try{
    check(signal); reader=p.streamTextContent().getReader()
    while(true){
      check(signal);const {done,value}=await interruptible(reader.read(),signal);check(signal)
      if(done)break
      // Refuse the entire job on excessive worker chunks, including discarded
      // chunks. This bounds drain work as well as retained evidence.
      if(++chunks>limits.pageChunks||++total.chunks>limits.totalChunks){owner.abort();check(signal)}
      // Do not cancel a PDF.js reader while chunks are in flight: the pinned
      // implementation can enqueue into a closed controller. Once bounded
      // evidence is refused, discard subsequent chunks under the whole-job
      // deadline; the owner destroys the parser on actual cancellation.
      if(status)continue
      if(!value||!Array.isArray(value.items)){status='unsupported-extraction';parts.length=0;continue}
      for(const raw of value.items){
        check(signal);items++;total.items++
        if(items>limits.pageItems||total.items>limits.totalItems){status='inspection-limit';parts.length=0;break}
        const item=raw as {str?:unknown;hasEOL?:unknown}
        if(!item||typeof item.str!=='string'||typeof item.hasEOL!=='boolean'){status='unsupported-extraction';parts.length=0;break}
        const size=item.str.length+(item.hasEOL?1:0)
        chars+=size;total.chars+=size
        if(chars>limits.pageChars||total.chars>limits.totalChars){status='inspection-limit';parts.length=0;break}
        if(/[\u0000\uFFFD]/u.test(item.str)){status='unsupported-extraction';parts.length=0;break}
        parts.push(item.str,item.hasEOL?'\n':'')
      }
    }
    if(status)return unavailable(page,status)
    const text=parts.join('')
    return text.trim()?{page,text}:unavailable(page,'no-selectable-text')
  }catch{check(signal);return unavailable(page,'unsupported-extraction')}
  finally{reader?.releaseLock()}
}
function groups(pages:PageText[]){
  const map=new Map<string,number[]>()
  for(const p of pages)if(hasText(p)){const seq=map.get(p.text)??[];seq.push(p.page);map.set(p.text,seq)}
  return map
}
function changedSpan(before:string,after:string){
  const a=Array.from(before),b=Array.from(after)
  let prefix=0,suffix=0
  while(prefix<Math.min(a.length,b.length)&&a[prefix]===b[prefix])prefix++
  while(suffix<Math.min(a.length,b.length)-prefix&&a[a.length-1-suffix]===b[b.length-1-suffix])suffix++
  const ac=a.length-prefix-suffix,bc=b.length-prefix-suffix,cap=TEXT_COMPARE_LIMITS.excerptCodePoints
  return {span:{commonPrefix:prefix,commonSuffix:suffix,beforeChanged:ac,afterChanged:bc}, excerpts:{
    before:a.slice(prefix,prefix+Math.min(ac,cap)).join(''),after:b.slice(prefix,prefix+Math.min(bc,cap)).join(''),
    beforeTruncated:ac>cap,afterTruncated:bc>cap,
  }}
}
function align(before:PageText[],after:PageText[],signal:AbortSignal){
  check(signal)
  const left=groups(before),right=groups(after),matches:Match[]=[],ambiguous:Ambiguous[]=[]
  const usedBefore=new Set<number>(),usedAfter=new Set<number>()
  for(const [text,pages] of left){
    check(signal);const others=right.get(text)??[]
    if(pages.length===1&&others.length===1){matches.push({before:pages[0],after:others[0],positionChanged:pages[0]!==others[0]});usedBefore.add(pages[0]);usedAfter.add(others[0])}
    else if(pages.length>1||others.length>1){ambiguous.push({before:pages,after:others});pages.forEach(p=>usedBefore.add(p));others.forEach(p=>usedAfter.add(p))}
  }
  for(const [text,pages] of right)if(!left.has(text)&&pages.length>1){ambiguous.push({before:[],after:pages});pages.forEach(p=>usedAfter.add(p))}
  const changeCandidates:Change[]=[],excerptList:Array<{before:number;after:number;excerpts:ReturnType<typeof changedSpan>['excerpts']}>=[]
  // Single gap between immediately adjacent exact unique anchors only. Start/end
  // boundaries are anchors too. Crossing anchor order never creates a candidate.
  const sorted=[{before:0,after:0},...matches,{before:before.length+1,after:after.length+1}]
  for(let i=1;i<sorted.length;i++){
    check(signal);const low=sorted[i-1],high=sorted[i]
    if(high.before-low.before!==2||high.after-low.after!==2)continue
    const a=before[low.before],b=after[low.after]
    if(!a||!b||!hasText(a)||!hasText(b)||usedBefore.has(a.page)||usedAfter.has(b.page))continue
    const {span,excerpts}=changedSpan(a.text,b.text)
    changeCandidates.push({before:a.page,after:b.page,span});excerptList.push({before:a.page,after:b.page,excerpts})
    usedBefore.add(a.page);usedAfter.add(b.page)
  }
  const unmatched=(pages:PageText[],used:Set<number>):Unmatched[]=>pages.filter(p=>!used.has(p.page)).map(p=>({page:p.page,status:hasText(p)?'unmatched-selectable-text':p.status}))
  const summary:Summary={schemaVersion:1,interpretation:'exact-extracted-text-only',
    partial:[...before,...after].some(p=>!hasText(p)),pages:{before:before.length,after:after.length},
    matches,ambiguous,changeCandidates,unmatchedBefore:unmatched(before,usedBefore),unmatchedAfter:unmatched(after,usedAfter),scope}
  // A fresh object returned by JSON parse prevents caller mutation of the closed
  // over report. Only bounded excerpts of changed spans are retained, never sources.
  left.clear();right.clear();before.length=0;after.length=0
  return {summary:JSON.parse(JSON.stringify(summary)) as Summary,
    async prepareReport(consent:{confirmLocalDownload:true;includeChangedExcerpts:boolean}){
      if(consent?.confirmLocalDownload!==true||typeof consent.includeChangedExcerpts!=='boolean')
        throw toolError('E-CONFIG-01','Explicit local report consent is required.','fix-field')
      check(signal);const report={...summary,includesChangedExcerpts:consent.includeChangedExcerpts,
        ...(consent.includeChangedExcerpts?{changedExcerpts:excerptList}:{})}
      const bytes=new TextEncoder().encode(JSON.stringify(report,null,2)+'\n')
      if(bytes.length>TEXT_COMPARE_LIMITS.reportBytes)throw toolError('E-OUT-01','Report exceeds the local output limit.','reduce-scope')
      const output=await verifyOutput({name:'pdf-text-comparison.txt',mimeType:'text/plain',bytes});check(signal);return output
    }}
}
async function load(file:File,signal:AbortSignal){
  if(file.size>TEXT_COMPARE_LIMITS.maxBytes)throw toolError('E-INPUT-04','Choose a PDF no larger than 25 MiB.','show-limits')
  const bytes=new Uint8Array(await interruptible(file.arrayBuffer(),signal));check(signal)
  validateFile(file.name,bytes,'pdf',{maxBytes:TEXT_COMPARE_LIMITS.maxBytes})
  return openDocument(bytes,{maxPages:TEXT_COMPARE_LIMITS.maxPages,maxBytes:TEXT_COMPARE_LIMITS.maxBytes,strict:true,quiet:true,signal})
}
export async function compareSelectableTextPrototype(before:File,after:File,signal:AbortSignal,onProgress:(done:number,total:number)=>void=()=>{}){
  const owner=new AbortController(),abort=()=>owner.abort()
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()
  const deadline=setTimeout(abort,QUOTAS.jobTimeoutMs)
  let a:PdfjsDocument|undefined,b:PdfjsDocument|undefined
  try{
    a=await load(before,owner.signal);b=await load(after,owner.signal)
    const total=a.numPages+b.numPages,budget:Budget={chars:0,items:0,chunks:0};let done=0
    const scan=async(doc:PdfjsDocument)=>{
      const pages:PageText[]=[]
      for(let i=1;i<=doc.numPages;i++){
        check(owner.signal);const p=await interruptible(doc.getPage(i),owner.signal)
        try{pages.push(await readPage(p,i,owner,budget))}
        finally{p.cleanup()}
        check(owner.signal);onProgress(++done,total)
      }
      return pages
    }
    onProgress(0,total);const left=await scan(a),right=await scan(b)
    check(owner.signal);return align(left,right,signal)
  }catch(error){check(owner.signal);const e=error as ReturnType<typeof toolError>;if(typeof e?.code==='string'&&e.code.startsWith('E-'))throw e
    throw toolError('E-PROC-01','Text comparison could not be completed.','retry-job')
  }finally{clearTimeout(deadline);signal.removeEventListener('abort',abort);await Promise.allSettled([a?.destroy(),b?.destroy()])}
}
