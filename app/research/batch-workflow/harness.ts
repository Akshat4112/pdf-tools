import {assertRenderedImages,openDocument,type PdfjsPage} from '../../src/engines/pdfjs'
import {CancelledError} from '../../src/jobs/orchestrator'
import {FileSession} from '../../src/session/fileSession'
import {LIMITS,defaultRecipe,parseRecipe,presetText,runRecipe,type Recipe,type Review,type Status} from './recipe'
const element=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T
const preset=element<HTMLTextAreaElement>('preset'),apply=element<HTMLButtonElement>('apply'),presetDownload=element<HTMLButtonElement>('preset-download'),recipeStatus=element<HTMLParagraphElement>('recipe-status')
const source=element<HTMLInputElement>('source'),run=element<HTMLButtonElement>('run'),cancel=element<HTMLButtonElement>('cancel'),reset=element<HTMLButtonElement>('reset'),status=element<HTMLParagraphElement>('status'),statuses=element<HTMLOListElement>('statuses')
const reviewBox=element<HTMLElement>('review'),reviewHeading=element<HTMLHeadingElement>('review-heading'),reviewNotes=element<HTMLParagraphElement>('review-notes'),pictures=element<HTMLElement>('pictures'),approve=element<HTMLButtonElement>('approve'),reject=element<HTMLButtonElement>('reject')
const results=element<HTMLElement>('results'),resultsHeading=element<HTMLHeadingElement>('results-heading'),downloads=element<HTMLElement>('downloads')
const session=new FileSession();let active:AbortController|undefined,revision=0,recipe:Recipe|undefined=defaultRecipe(),decision:((accepted:boolean)=>void)|undefined,presetUrl:string|undefined
const states=new Map<number,Status>();preset.value=presetText(recipe);recipeStatus.textContent='Default crop then preserve-compress recipe validated.';presetDownload.disabled=false
const fmt=(x:number)=>String(Math.round(x*100)/100)
function updateRun(){run.disabled=!!active||!recipe||!source.files||source.files.length<2||source.files.length>LIMITS.files}
function clearReview(){decision?.(false);decision=undefined;for(const c of pictures.querySelectorAll('canvas')){c.width=0;c.height=0}pictures.replaceChildren();reviewNotes.textContent='';reviewBox.hidden=true;approve.disabled=true;reject.disabled=true;cancel.hidden=!active}
function clearBatch(){revision++;const owner=active;active=undefined;owner?.abort();clearReview();session.resetSession();if(presetUrl){URL.revokeObjectURL(presetUrl);presetUrl=undefined}states.clear();statuses.replaceChildren();downloads.replaceChildren();results.hidden=true;cancel.hidden=true;presetDownload.disabled=!recipe;updateRun()}
function renderStatus(next:Status){states.set(next.slot,next);statuses.replaceChildren(...[...states.values()].sort((a,b)=>a.slot-b.slot).map(s=>{const li=document.createElement('li');li.textContent=`File ${s.slot}: ${s.phase}${s.step?' · step '+s.step:''}${s.reason?' · '+s.reason:''}`;return li}))}
source.addEventListener('change',()=>{clearBatch();status.textContent='Source selection changed; previous outputs discarded.'})
reset.addEventListener('click',()=>{clearBatch();source.value='';preset.value=presetText(defaultRecipe());recipe=defaultRecipe();recipeStatus.textContent='Default recipe restored.';presetDownload.disabled=false;updateRun();status.textContent='Workspace cleared.';source.focus()})
preset.addEventListener('input',()=>{clearBatch();recipe=undefined;recipeStatus.textContent='Unvalidated options; validate before starting.';presetDownload.disabled=true;updateRun()})
apply.addEventListener('click',()=>{clearBatch();try{recipe=parseRecipe(preset.value);preset.value=presetText(recipe);recipeStatus.textContent='Validated options only: '+recipe.steps.map(s=>s.kind).join(' → ');presetDownload.disabled=false}catch{recipe=undefined;preset.value='';recipeStatus.textContent='Preset refused. Only supported options are accepted; unknown data cleared.';presetDownload.disabled=true}updateRun()})
presetDownload.addEventListener('click',()=>{if(!recipe||active)return;if(presetUrl)URL.revokeObjectURL(presetUrl);presetUrl=URL.createObjectURL(new Blob([presetText(recipe)],{type:'application/json'}));const a=document.createElement('a');a.href=presetUrl;a.download='local-batch-preset.json';a.click()})
cancel.addEventListener('click',()=>{active?.abort();clearReview();status.textContent='Stopping batch; incomplete files will not be offered.';cancel.disabled=true})
approve.addEventListener('click',()=>{decision?.(true);decision=undefined;clearReview()})
reject.addEventListener('click',()=>{decision?.(false);decision=undefined;clearReview()})
async function renderPreview(evidence:Review,owner:AbortController,epoch:number):Promise<boolean>{
 const controller=new AbortController(),abort=()=>controller.abort(),timer=setTimeout(abort,15_000);owner.signal.addEventListener('abort',abort,{once:true});if(owner.signal.aborted)abort()
 const check=()=>{if(epoch!==revision||controller.signal.aborted)throw new CancelledError()}
 let task:ReturnType<PdfjsPage['render']>|undefined;const abortRender=()=>task?.cancel?.();controller.signal.addEventListener('abort',abortRender,{once:true})
 try{
  check();clearReview();reviewBox.hidden=false;reviewHeading.focus();reviewNotes.textContent=`File ${evidence.slot}, step ${evidence.step}: ${evidence.kind}. ${evidence.inputBytes} → ${evidence.outputBytes} bytes. ${evidence.previousKept?'Previous step bytes kept; no smaller copy.':''} Rendering actual output…`
  const doc=await openDocument(evidence.bytes,{strict:true,quiet:true,signal:controller.signal,maxPages:LIMITS.pagesPerFile,maxBytes:LIMITS.bytes,maxCanvasBytes:4_000_000})
  try{if(doc.numPages!==evidence.pages)throw Error('Preview page count');for(let n=1;n<=doc.numPages;n++){check();const p=await doc.getPage(n);try{const base=p.getViewport({scale:1}),view=p.getViewport({scale:Math.min(1,320/Math.max(base.width,base.height))});check();const fig=document.createElement('figure'),canvas=document.createElement('canvas'),caption=document.createElement('figcaption');caption.textContent=`Page ${n}: ${fmt(base.width)} × ${fmt(base.height)} pt · ${p.rotate}°`;canvas.setAttribute('role','img');canvas.setAttribute('aria-label',`Step output page ${n}`);canvas.width=Math.ceil(view.width);canvas.height=Math.ceil(view.height);const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error('Canvas unavailable');fig.append(canvas,caption);pictures.append(fig);task=p.render({canvas,canvasContext:ctx,viewport:view,background:'#fff'});await task.promise;await assertRenderedImages(p,()=>controller.signal.aborted);check();canvas.dataset.ready='true'}finally{p.cleanup()}}}finally{await doc.destroy()}
  check();reviewNotes.textContent=`File ${evidence.slot}, step ${evidence.step}: ${evidence.kind}. ${evidence.inputBytes} → ${evidence.outputBytes} bytes. ${evidence.previousKept?'Previous step bytes kept; no smaller copy. ':''}All ${evidence.pages} output-page thumbnails ready. Inspect appearance before accepting; reduced-resolution previews are not full fidelity proof.`
  clearTimeout(timer);approve.disabled=false;reject.disabled=false;return await new Promise<boolean>(resolve=>{decision=resolve})
 }finally{clearTimeout(timer);owner.signal.removeEventListener('abort',abort);controller.signal.removeEventListener('abort',abortRender);if(epoch===revision)clearReview()}
}
run.addEventListener('click',async()=>{
 if(active||!recipe||!source.files)return;const files=Array.from(source.files),options=recipe
 if(files.length<2||files.length>LIMITS.files||files.reduce((n,f)=>n+f.size,0)>LIMITS.bytes){status.textContent='Choose 2–4 PDFs, at most 8 MiB total.';return}
 clearBatch();const epoch=revision,owner=active=new AbortController();cancel.hidden=false;cancel.disabled=false;run.disabled=true;presetDownload.disabled=true;status.textContent='Reading selected PDFs locally…';cancel.focus()
 try{
  const inputs=[];for(const f of files){const bytes=new Uint8Array(await f.arrayBuffer());if(epoch!==revision||owner.signal.aborted)throw new CancelledError();inputs.push({bytes})}
  const output=await runRecipe(inputs,options,{signal:owner.signal,onStatus:s=>{if(epoch===revision)renderStatus(s)},review:e=>renderPreview(e,owner,epoch)})
  if(epoch!==revision)return
  for(const entry of output){const out=entry.output;if(!out.verified)continue;const b=document.createElement('button');b.textContent=`Download file ${entry.slot} reviewed PDF`;b.onclick=()=>{const stored=session.listOutputs().find(x=>x.name===out.name)??session.addOutput(out.name,out.mimeType,out.bytes);const a=document.createElement('a');a.href=session.objectUrlFor(stored.id);a.download=stored.name;a.click()};downloads.append(b)}
  results.hidden=output.length===0;status.textContent=owner.signal.aborted?'Batch cancelled. Only already completed reviewed files are available.':'Batch finished. Check per-file status.';if(output.length)resultsHeading.focus();else run.focus()
 }catch{if(epoch===revision)status.textContent=owner.signal.aborted?'Batch cancelled. No incomplete output offered.':'Batch could not start or complete within supported limits.'}
 finally{if(epoch===revision){active=undefined;cancel.hidden=true;cancel.disabled=false;clearReview();presetDownload.disabled=!recipe;updateRun();if(results.hidden)run.focus()}}
})
window.addEventListener('pagehide',()=>{clearBatch();source.value='';preset.value='';recipe=undefined;presetDownload.disabled=true;updateRun()});updateRun()
