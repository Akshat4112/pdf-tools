/** Local-only research. The current public PDF Reader is not changed. */
import {openDocument,type PdfjsDocument,type PdfjsPage} from '../../src/engines/pdfjs'
import {CancelledError} from '../../src/jobs/orchestrator'
import {validateFile} from '../../src/validation/validate'
import {isOwnedSynthetic} from './syntheticSources'

export const LIMITS={files:4,bytes:8*1024*1024,pagesPerFile:6,totalPages:24,pageChars:32_768,totalChars:240_000,pageItems:5000,totalItems:30_000,pageChunks:256,totalChunks:1536,queryPoints:64,contextPoints:32,matchesPerPage:5,matches:48,ms:25_000} as const
export class ReadingLimit extends Error{constructor(){super('Inspection stopped at the local research limit; no partial output retained.')}}
type Unknown='no-selectable-text'|'unsupported-extraction'
type PageRead={text:string}|{status:Unknown}
type Budget={chars:number;items:number;chunks:number}
type Hit={file:number;page:number;before:string;match:string;after:string;beforeMore:boolean;afterMore:boolean}
export interface SearchResult{hits:Hit[];unavailable:Array<{file:number;page?:number;status:Unknown|'unreadable-file'}>;inspectedPages:number;truncated:boolean}
const check=(signal:AbortSignal)=>{if(signal.aborted)throw new CancelledError()}
const limit=(owner:AbortController):never=>{owner.abort();throw new ReadingLimit()}
const budget=():Budget=>({chars:0,items:0,chunks:0})
const invalidText=/[\u0000\uFFFD\uD800-\uDFFF]/u
async function interruptible<T>(pending:Promise<T>,signal:AbortSignal):Promise<T>{
 let reject:(e:CancelledError)=>void=()=>{};const stopped=new Promise<never>((_,r)=>{reject=r}),abort=()=>reject(new CancelledError())
 signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()
 try{return await Promise.race([pending,stopped])}finally{signal.removeEventListener('abort',abort)}
}
async function owned<T>(signal:AbortSignal,run:(owner:AbortController)=>Promise<T>){
 const controller=new AbortController(),abort=()=>controller.abort();signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();let timed=false
 const timer=setTimeout(()=>{timed=true;controller.abort()},LIMITS.ms)
 try{check(controller.signal);const value=await run(controller);check(controller.signal);return value}
 catch(error){if(timed&&!signal.aborted)throw new ReadingLimit();throw error}
 finally{clearTimeout(timer);signal.removeEventListener('abort',abort);controller.abort()}
}
async function load(file:File,owner:AbortController){
 check(owner.signal);if(!isOwnedSynthetic(file))throw new Error('Choose only a project-owned synthetic fixture.');if(file.size<1||file.size>LIMITS.bytes)throw new ReadingLimit()
 const bytes=new Uint8Array(await interruptible(file.arrayBuffer(),owner.signal));check(owner.signal)
 validateFile(file.name,bytes,'pdf',{maxBytes:LIMITS.bytes})
 try{return await openDocument(bytes,{strict:true,quiet:true,signal:owner.signal,maxBytes:LIMITS.bytes,maxPages:LIMITS.pagesPerFile})}
 catch(error){check(owner.signal);if((error as {code?:unknown})?.code==='E-INPUT-04')throw new ReadingLimit();throw error}
}
async function read(p:PdfjsPage,owner:AbortController,total:Budget):Promise<PageRead>{
 const signal=owner.signal;let reader:ReturnType<ReturnType<PdfjsPage['streamTextContent']>['getReader']>|undefined
 const parts:string[]=[];let chars=0,items=0,chunks=0,unavailable=false
 try{
  check(signal);reader=p.streamTextContent().getReader()
  for(;;){
   const next=await interruptible(reader.read(),signal);check(signal);if(next.done)break
   if(++chunks>LIMITS.pageChunks||++total.chunks>LIMITS.totalChunks)limit(owner)
   if(!next.value||!Array.isArray(next.value.items)){unavailable=true;parts.length=0;continue}
   for(const raw of next.value.items){
    check(signal);if(++items>LIMITS.pageItems||++total.items>LIMITS.totalItems)limit(owner)
    const item=raw as {str?:unknown;hasEOL?:unknown}
    if(!item||typeof item.str!=='string'){unavailable=true;parts.length=0;continue}
    // Count even discarded text after a bad item; no unbounded drain/search.
    const size=item.str.length+(item.hasEOL===true?1:0);chars+=size;total.chars+=size
    if(chars>LIMITS.pageChars||total.chars>LIMITS.totalChars)limit(owner)
    if(typeof item.hasEOL!=='boolean'||invalidText.test(item.str)){unavailable=true;parts.length=0;continue}
    if(!unavailable)parts.push(item.str,item.hasEOL?'\n':'')
   }
  }
  if(unavailable)return {status:'unsupported-extraction'}
  const text=parts.join('');return text.trim()?{text}:{status:'no-selectable-text'}
 }catch(error){if(error instanceof ReadingLimit)throw error;check(signal);return {status:'unsupported-extraction'}}
 finally{try{reader?.releaseLock()}catch(error){if(!signal.aborted)throw error}}
}
async function pageRead(doc:PdfjsDocument,page:number,owner:AbortController,total:Budget):Promise<PageRead>{
 let p:PdfjsPage|undefined
 try{p=await interruptible(doc.getPage(page),owner.signal);check(owner.signal);return await read(p,owner,total)}
 catch(error){if(error instanceof ReadingLimit)throw error;check(owner.signal);return {status:'unsupported-extraction'}}
 finally{p?.cleanup()}
}
export async function readReflowPage(file:File,page:number,signal:AbortSignal){
 if(!isOwnedSynthetic(file))throw new Error('Choose only a project-owned synthetic fixture.')
 if(!Number.isSafeInteger(page)||page<1||page>LIMITS.pagesPerFile)throw new Error('Choose a supported source page.')
 return owned(signal,async(owner)=>{const doc=await load(file,owner);try{if(page>doc.numPages)throw new Error('Choose an existing page.');const result=await pageRead(doc,page,owner,budget());return {page,pages:doc.numPages,...result}}finally{await doc.destroy()}})
}
export function queryText(value:string){if(typeof value!=='string'||value.length>LIMITS.queryPoints*2||!value.trim()||Array.from(value).length>LIMITS.queryPoints||invalidText.test(value)||/[\r\n]/.test(value))throw new Error('Enter 1–64 nonblank literal characters.');return value}
function addPageHits(text:string,query:string,file:number,page:number,result:SearchResult,signal:AbortSignal){
 let offset=0,local=0
 for(;;){check(signal);const at=text.indexOf(query,offset);if(at===-1)break
  if(local>=LIMITS.matchesPerPage||result.hits.length>=LIMITS.matches){result.truncated=true;break}
  // Code point-aware contexts around the exact, case-sensitive match. Do not
  // normalize ligatures, diacritics, spaces, EOLs, or reading order.
  const before=Array.from(text.slice(0,at)),after=Array.from(text.slice(at+query.length))
  result.hits.push({file,page,before:before.slice(-LIMITS.contextPoints).join(''),match:query,after:after.slice(0,LIMITS.contextPoints).join(''),beforeMore:before.length>LIMITS.contextPoints,afterMore:after.length>LIMITS.contextPoints})
  local++;offset=at+query.length
 }
}
export async function searchSelectedFiles(files:readonly File[],query:string,signal:AbortSignal,onProgress:(file:number,page:number,pages:number)=>void=()=>{}):Promise<SearchResult>{
 const literal=queryText(query)
 if(files.some(f=>!isOwnedSynthetic(f)))throw new Error('Choose only project-owned synthetic fixtures.')
 if(files.length<2||files.length>LIMITS.files||files.reduce((n,f)=>n+f.size,0)>LIMITS.bytes)throw new ReadingLimit()
 return owned(signal,async(owner)=>{
  const result:SearchResult={hits:[],unavailable:[],inspectedPages:0,truncated:false},total=budget();let pageCount=0
  for(const [index,file] of files.entries()){
   check(owner.signal);const slot=index+1;let doc:PdfjsDocument
   try{doc=await load(file,owner)}catch(error){if(error instanceof ReadingLimit)throw error;check(owner.signal);result.unavailable.push({file:slot,status:'unreadable-file'});continue}
   try{
    pageCount+=doc.numPages;if(pageCount>LIMITS.totalPages)limit(owner)
    for(let page=1;page<=doc.numPages;page++){
     check(owner.signal);const evidence=await pageRead(doc,page,owner,total);check(owner.signal);result.inspectedPages++
     if('text' in evidence)addPageHits(evidence.text,literal,slot,page,result,owner.signal)
     else result.unavailable.push({file:slot,page,status:evidence.status})
     onProgress(slot,page,doc.numPages)
    }
   }finally{await doc.destroy()}
  }
  check(owner.signal);return result
 })
}
