/** Bounded local recipe over existing guarded crop and preserve-compress engines. */
import * as pdfLib from 'pdf-lib'
const {PDFArray,PDFName}=pdfLib
import { loadWritable } from '../engines/pdflib'
import { openDocument } from '../engines/pdfjs'
import { CancelledError, type Job } from '../jobs/orchestrator'
import type { VerifiedOutput } from '../outputs/verify'
import { startCrop } from './cropFlow'
import { startCompression } from './compressFlow'
import { validateFile } from '../validation/validate'
import { assertDeleteCopySupported, assertPageCopyGraph } from '../engines/pageCopyGuard'
import {LIMITS,parseRecipe,type Recipe,type Input,type Phase,type Status,type Review} from './localBatchPlan'
export type Final={slot:number;output:VerifiedOutput}

const check=(signal:AbortSignal)=>{if(signal.aborted)throw new CancelledError()}
async function abortable<T>(callback:()=>Promise<T>,signal:AbortSignal):Promise<T>{
 check(signal);let reject:(err:CancelledError)=>void=()=>{};const stop=new Promise<never>((_,r)=>{reject=r}),cancel=()=>reject(new CancelledError())
 signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel()
 try{return await Promise.race([callback(),stop])}finally{signal.removeEventListener('abort',cancel)}
}
async function finish<I,O>(job:Job<I,O>,signal:AbortSignal):Promise<O>{
 const cancel=()=>job.cancel();signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel()
 try{await job.completion;check(signal);if(job.state!=='done'||!job.result)throw new Error('Operation refused.');return job.result}
 finally{signal.removeEventListener('abort',cancel)}
}
async function inspect(bytes:Uint8Array,signal:AbortSignal){
 validateFile('batch-source.pdf',bytes,'pdf',{maxBytes:LIMITS.bytes});check(signal)
 const source=await loadWritable(bytes,{updateMetadata:false});check(signal)
 const count=source.getPageCount();if(count<1||count>LIMITS.pagesPerFile||source.context.enumerateIndirectObjects().length>12_000)throw new Error('Unsupported source limits')
 // Narrow ordinary static scope. Preserve the existing shared rewrite guard;
 // detected unsupported catalog/page declarations are refused independently of
 // engine options. This is not exhaustive hidden-resource detection.
 if(source.catalog.keys().some(k=>!['/Type','/Pages'].includes(k.toString()))||source.getPages().some(p=>{
   const annots=p.node.get(PDFName.of('Annots')),resolved=annots&&source.context.lookup(annots)
   return !!annots&&(!(resolved instanceof PDFArray)||resolved.size()>0)||p.node.keys().some(k=>!['/Type','/Parent','/Resources','/MediaBox','/CropBox','/BleedBox','/TrimBox','/ArtBox','/Rotate','/Contents','/Annots'].includes(k.toString()))
 }))throw new Error('Unsupported source declarations')
 // Keep this recipe a conservative subset even though neither operation copies
 // source pages into another document. Use existing graph checks, not a bypass.
 assertDeleteCopySupported(source,pdfLib);assertPageCopyGraph(source,source.getPageIndices(),pdfLib);check(signal)
 const doc=await openDocument(bytes,{strict:true,quiet:true,signal,maxBytes:LIMITS.bytes,maxPages:LIMITS.pagesPerFile})
 try{
  if(!doc.numPages||doc.numPages!==source.getPageCount())throw new Error('Page count unavailable')
  for(let n=1;n<=doc.numPages;n++){check(signal);const p=await doc.getPage(n);try{const v=p.getViewport({scale:1});if(![0,90,180,270].includes(p.rotate)||![v.width,v.height].every(x=>Number.isFinite(x)&&x>=1&&x<=LIMITS.points))throw new Error('Unsupported geometry')}finally{p.cleanup()}}
  return doc.numPages
 }finally{await doc.destroy()}
}
export async function runRecipe(files:readonly Input[],recipe:Recipe,events:{signal:AbortSignal;onStatus(status:Status):void;review(preview:Review):Promise<boolean>}):Promise<Final[]>{
 const options=parseRecipe(JSON.stringify(recipe));const {signal,onStatus,review}=events
 if(files.length<2||files.length>LIMITS.files||files.some(f=>!(f.bytes instanceof Uint8Array)||!f.bytes.length)||files.reduce((n,f)=>n+f.bytes.byteLength,0)>LIMITS.bytes)throw new Error('Choose 2–4 PDFs, at most 8 MiB total.')
 check(signal);const final:Final[]=[],states:Phase[]=files.map(()=> 'pending');let inspectedPages=0,outputBytes=0
 const report=(slot:number,phase:Phase,extra:Partial<Pick<Status,'step'|'reason'>>={})=>{states[slot-1]=phase;onStatus({slot,phase,...extra})}
 for(let i=0;i<files.length;i++)report(i+1,'pending')
 for(let i=0;i<files.length;i++){
  if(signal.aborted)break
  const slot=i+1;if(inspectedPages>=LIMITS.pages){report(slot,'failed',{reason:'size-or-page-limit'});continue}let current:Uint8Array=files[i].bytes.slice(),pages:number,canFinish=true,last:VerifiedOutput|undefined
  report(slot,'processing')
  try{pages=await inspect(current,signal);inspectedPages+=pages;if(inspectedPages>LIMITS.pages){report(slot,'failed',{reason:'size-or-page-limit'});continue}}
  catch{if(signal.aborted)break;report(slot,'failed',{reason:'unsupported-or-unreadable'});continue}
  for(const [index,operation] of options.steps.entries()){
   if(signal.aborted){canFinish=false;break}
   const step=index+1,inputBytes=current.byteLength,file={displayName:`batch-${slot}.pdf`,bytes:current}
   report(slot,'processing',{step});let output:VerifiedOutput,previousKept=false
   try{
    if(operation.kind==='crop')output=await finish(startCrop({file,margins:operation.margins}),signal)
    else{const result=await finish(startCompression({file,options:{mode:'preserve'}}),signal);output=result.output;previousKept=result.originalKept}
    check(signal);if(!output.verified||output.bytes.length>LIMITS.bytes||await inspect(output.bytes,signal)!==pages)throw new Error('Step verification or limit')
   }catch{canFinish=false;if(!signal.aborted)report(slot,'failed',{step,reason:'operation-refused'});break}
   report(slot,'review',{step})
   try{
    // A reviewer can see only a bounded copy of the exact step output; UI
    // cannot mutate the bytes carried into the next operation.
    const accept=await abortable(()=>review({slot,step,kind:operation.kind,bytes:output.bytes.slice(),inputBytes,outputBytes:output.bytes.byteLength,previousKept,pages}),signal)
    check(signal);if(accept!==true){report(slot,'rejected',{step});canFinish=false;break}
   }catch{canFinish=false;if(!signal.aborted)report(slot,'failed',{step,reason:'review-unavailable'});break}
   current=output.bytes;last=output
  }
  if(signal.aborted)break
  if(!canFinish||!last)continue
  if(outputBytes+last.bytes.byteLength>LIMITS.outputBytes){report(slot,'failed',{reason:'size-or-page-limit'});continue}
  outputBytes+=last.bytes.byteLength;final.push({slot,output:{...last,name:`batch-${String(slot).padStart(2,'0')}-reviewed.pdf`}});report(slot,'done')
 }
 if(signal.aborted)for(let i=0;i<states.length;i++)if(['pending','processing','review'].includes(states[i]))report(i+1,'cancelled')
 return final
}
