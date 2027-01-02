import { openReviewSession } from './localSession'
import { REVIEW_LIMITS } from './reviewPlan'
const element = <T extends HTMLElement>(id:string) => document.getElementById(id) as T
const source=element<HTMLInputElement>('source'),controls=element<HTMLFieldSetElement>('controls'),status=element('status'),notes=element('notes'),confirm=element<HTMLInputElement>('confirm')
let session:Awaited<ReturnType<typeof openReviewSession>>|undefined,revision=0,sequence=0
function refresh(){
 notes.replaceChildren();confirm.checked=false
 if(!session)return
 for(const entry of session.snapshot().entries){
  const row=document.createElement('li');row.textContent=`Page ${entry.page+1}: ${entry.author}: ${entry.contents} `
  const remove=document.createElement('button');remove.type='button';remove.textContent='Remove note and its replies'
  remove.onclick=()=>{if(session&&window.confirm('Remove this draft note from the next copy? Already downloaded files are unchanged.')){session.removeThread(entry.id,true);refresh()}}
  row.append(remove);notes.append(row)
 }
}
source.onchange=async()=>{
 const run=++revision;session=undefined;controls.disabled=true;refresh();const file=source.files?.[0];status.textContent='No document selected'
 if(!file)return
 try{if(file.size>REVIEW_LIMITS.sourceBytes)throw new Error();const selected=await openReviewSession(new Uint8Array(await file.arrayBuffer()));if(run!==revision)return;session=selected;sequence=0;controls.disabled=false;status.textContent=`${selected.snapshot().pages} page(s), ready for synthetic review`;element<HTMLInputElement>('page').max=String(selected.snapshot().pages)}catch{if(run===revision)status.textContent='Could not admit this PDF; choose a small ordinary unannotated original.'}
}
element<HTMLButtonElement>('add').onclick=()=>{
 try{if(!session)return;for(const id of ['page','x','y','author','contents'])if(!element<HTMLInputElement|HTMLTextAreaElement>(id).reportValidity())return;session.add({kind:'note',id:`note-${++sequence}`,page:element<HTMLInputElement>('page').valueAsNumber-1,x:element<HTMLInputElement>('x').valueAsNumber,y:element<HTMLInputElement>('y').valueAsNumber,author:element<HTMLInputElement>('author').value,contents:element<HTMLTextAreaElement>('contents').value});refresh();status.textContent='Draft note added.'}catch{status.textContent='Note outside the supported bounds; draft unchanged.'}
}
element<HTMLButtonElement>('save').onclick=async()=>{
 const active=session,run=revision
 if(!active||!confirm.checked){status.textContent='Confirm creation of a separate PDF copy first.';return}
 controls.disabled=true;confirm.checked=false
 try{const bytes=await active.prepareCopy(true);if(run!==revision)return;const url=URL.createObjectURL(new Blob([Uint8Array.from(bytes)],{type:'application/pdf'}));const a=document.createElement('a');a.href=url;a.download='reviewed-copy.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),30_000);status.textContent='Review copy prepared; verify it in an independent PDF viewer.'}catch{if(run===revision)status.textContent='Copy could not be verified and was not downloaded.'}finally{if(run===revision)controls.disabled=false}
}
