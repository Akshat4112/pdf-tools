/** Gated, local research harness. Never imported by the public application. */
import { compareSelectableTextPrototype } from '../../src/tools/textComparePrototype'
import { CancelledError } from '../../src/jobs/orchestrator'
import type { VerifiedOutput } from '../../src/outputs/verify'
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T
const before=el<HTMLInputElement>('before'),after=el<HTMLInputElement>('after')
const run=el<HTMLButtonElement>('run'),cancel=el<HTMLButtonElement>('cancel'),reset=el<HTMLButtonElement>('reset')
const status=el<HTMLParagraphElement>('status'),progress=el<HTMLProgressElement>('progress')
const outcome=el<HTMLElement>('outcome'),outcomeHeading=el<HTMLHeadingElement>('outcome-heading'),summary=el<HTMLPreElement>('summary')
const excerpts=el<HTMLInputElement>('excerpts'),prepareConsent=el<HTMLInputElement>('prepare-consent'),prepare=el<HTMLButtonElement>('prepare')
const review=el<HTMLElement>('review'),reviewHeading=el<HTMLHeadingElement>('review-heading'),report=el<HTMLPreElement>('report')
const downloadConsent=el<HTMLInputElement>('download-consent'),download=el<HTMLButtonElement>('download'),discard=el<HTMLButtonElement>('discard')
let active:AbortController|undefined,result:Awaited<ReturnType<typeof compareSelectableTextPrototype>>|undefined
let output:VerifiedOutput|undefined,url:string|undefined,revision=0,reviewRevision=0
function clearReview(){
  reviewRevision++;if(url){URL.revokeObjectURL(url);url=undefined}output=undefined
  report.textContent='';review.hidden=true;downloadConsent.checked=false;download.disabled=true
}
function clear(){
  revision++;active?.abort();active=undefined;result=undefined;clearReview()
  summary.textContent='';outcome.hidden=true;progress.hidden=true;cancel.hidden=true
  excerpts.checked=false;prepareConsent.checked=false;prepare.disabled=true
  run.disabled=!(before.files?.length&&after.files?.length)
}
before.addEventListener('change',()=>{clear();status.textContent='Original source changed; previous findings discarded.'})
after.addEventListener('change',()=>{clear();status.textContent='Revised source changed; previous findings discarded.'})
reset.addEventListener('click',()=>{before.value='';after.value='';clear();status.textContent='Sources and reports cleared.';before.focus()})
cancel.addEventListener('click',()=>{clear();status.textContent='Comparison cancelled; no report retained.';run.focus()})
run.addEventListener('click',async()=>{
  const a=before.files?.[0],b=after.files?.[0];if(!a||!b)return
  clear();const current=++revision,owner=active=new AbortController()
  run.disabled=true;cancel.hidden=false;progress.hidden=false;progress.value=0;status.textContent='Comparing local selectable text…';cancel.focus()
  try{
    const next=await compareSelectableTextPrototype(a,b,owner.signal,(done,total)=>{if(current===revision){progress.max=total;progress.value=done;status.textContent='Inspected '+done+' of '+total+' page positions.'}})
    if(current!==revision||owner.signal.aborted)return
    result=next;summary.textContent=JSON.stringify(next.summary,null,2);outcome.hidden=false
    status.textContent=next.summary.partial?'Partial text comparison; unavailable pages are not compared.':'Supported extracted-text comparison complete.'
    outcomeHeading.focus()
  }catch(error){
    if(current!==revision)return
    status.textContent=error instanceof CancelledError?'Comparison cancelled; no report retained.':'Comparison unavailable; choose supported PDFs.'
    run.disabled=false;run.focus()
  }finally{if(current===revision){progress.hidden=true;cancel.hidden=true;run.disabled=false}}
})
for(const field of [excerpts,prepareConsent])field.addEventListener('change',()=>{clearReview();prepare.disabled=!result||!prepareConsent.checked})
prepare.addEventListener('click',async()=>{
  if(!result||!prepareConsent.checked)return
  clearReview();const sourceRevision=revision,current=++reviewRevision;prepare.disabled=true
  try{
    const next=await result.prepareReport({confirmLocalDownload:true,includeChangedExcerpts:excerpts.checked})
    if(sourceRevision!==revision||current!==reviewRevision)return
    output=next;report.textContent=new TextDecoder('utf-8',{fatal:true}).decode(next.bytes);review.hidden=false
    status.textContent='Report prepared for review only. No download made.';reviewHeading.focus()
  }catch{if(sourceRevision===revision&&current===reviewRevision)status.textContent='Report could not be prepared.'}
  finally{if(sourceRevision===revision&&current===reviewRevision)prepare.disabled=!prepareConsent.checked}
})
downloadConsent.addEventListener('change',()=>{download.disabled=!output||!downloadConsent.checked})
discard.addEventListener('click',()=>{clearReview();status.textContent='Report review discarded.';prepare.focus()})
download.addEventListener('click',()=>{
  if(!output?.verified||!downloadConsent.checked||review.hidden)return
  if(url)URL.revokeObjectURL(url)
  url=URL.createObjectURL(new Blob([new Uint8Array(output.bytes)],{type:output.mimeType}))
  const local=document.createElement('a');local.href=url;local.download=output.name;local.click()
  downloadConsent.checked=false;download.disabled=true;status.textContent='Reviewed local report downloaded.'
})
window.addEventListener('pagehide',clear)
