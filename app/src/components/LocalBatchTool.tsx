import {useCallback,useEffect,useRef,useState} from 'react'
import {flushSync} from 'react-dom'
import {assertRenderedImages,openDocument,type PdfjsPage} from '../engines/pdfjs'
import {FileSession} from '../session/fileSession'
import {defaultRecipe,LIMITS,parseRecipe,presetText,type Recipe,type Review,type Status} from '../tools/localBatchPlan'
import type {Final} from '../tools/localBatchRecipe'
import {usePanelHeading} from './usePanelHeading'
import './LocalBatchTool.css'

type ReviewOwner={evidence:Review;signal:AbortSignal;resolve(yes:boolean):void;reject():void}
const stepName=(kind:Review['kind'])=>kind==='crop'?'Crop':'Preserve compression'
const defaults=()=>presetText(defaultRecipe())
function requestDownload(href:string,name:string){
 const a=document.createElement('a');a.href=href;a.download=name;a.hidden=true;document.body.appendChild(a)
 try{a.click()}finally{a.remove()}
}
function BatchReview({owner,onDecision,onUnavailable}:{owner:ReviewOwner;onDecision(yes:boolean):void;onUnavailable():void}){
 const heading=usePanelHeading(),canvases=useRef<Array<HTMLCanvasElement|null>>([]),[ready,setReady]=useState(false)
 const unavailable=useRef(onUnavailable);useEffect(()=>{unavailable.current=onUnavailable},[onUnavailable])
 useEffect(()=>{
  const controller=new AbortController(),targets=canvases.current.slice(),signal=controller.signal
  let task:ReturnType<PdfjsPage['render']>|undefined,stopped=false
  const stop=()=>{if(stopped)return;stopped=true;controller.abort();try{task?.cancel?.()}catch{/* Already disposed. */}for(const c of targets){if(c)c.width=c.height=0}}
  const onAbort=()=>stop()
  owner.signal.addEventListener('abort',onAbort,{once:true});if(owner.signal.aborted)stop()
  const timer=setTimeout(()=>{if(!stopped){stop();unavailable.current()}},15_000)
  void(async()=>{
   const doc=await openDocument(owner.evidence.bytes,{strict:true,quiet:true,signal,maxBytes:LIMITS.bytes,maxPages:LIMITS.pagesPerFile,maxCanvasBytes:320*320*4})
   try{
    if(doc.numPages!==owner.evidence.pages)throw Error('Page count unavailable')
    for(let i=1;i<=doc.numPages;i++){
     if(signal.aborted)return
     const page=await doc.getPage(i)
     try{
      const c=targets[i-1];if(signal.aborted||!c)return
      const base=page.getViewport({scale:1}),v=page.getViewport({scale:Math.min(1,320/Math.max(base.width,base.height))})
      c.width=Math.ceil(v.width);c.height=Math.ceil(v.height)
      const g=c.getContext('2d',{willReadFrequently:true});if(!g)throw Error('Canvas unavailable')
      task=page.render({canvas:c,canvasContext:g,viewport:v,background:'#fff'});await task.promise
      if(signal.aborted)return
      await assertRenderedImages(page,()=>signal.aborted);if(signal.aborted)return
     }finally{page.cleanup()}
    }
    if(!signal.aborted)setReady(true)
   }finally{await doc.destroy()}
  })().catch(()=>{if(!signal.aborted){stop();unavailable.current()}}).finally(()=>clearTimeout(timer))
  return()=>{clearTimeout(timer);owner.signal.removeEventListener('abort',onAbort);stop()}
 },[owner])
 const e=owner.evidence
 return <section className="panel" aria-label="Review exact step output">
  <h2 className="panel-title" ref={heading} tabIndex={-1}>Review exact step output</h2>
  <p>File {e.slot}, step {e.step}: {stepName(e.kind)}. {e.inputBytes} → {e.outputBytes} bytes.</p>
  {e.previousKept&&<p>No size reduction. Previous step bytes kept.</p>}
  <div className="local-batch-previews">{Array.from({length:e.pages},(_,i)=><figure key={i}>
    <figcaption>Page {i+1}</figcaption><canvas className="batch-review-canvas" ref={el=>{canvases.current[i]=el}} role="img" width={0} height={0} aria-label={'Step output page '+(i+1)} data-ready={ready?'true':undefined}/>
  </figure>)}</div>
  <p role="status">{ready?'All '+e.pages+' output-page thumbnails ready. Inspect appearance before accepting; reduced-resolution previews are not full fidelity proof.':'Rendering every actual output page…'}</p>
  <div className="panel-actions"><button className="btn-primary" disabled={!ready} onClick={()=>onDecision(true)}>Accept reviewed step</button><button className="btn-ghost" onClick={()=>onDecision(false)}>Reject file</button></div>
 </section>
}

export default function LocalBatchTool({onBack,onExit}:{onBack():void;onExit():void}){
 const heading=usePanelHeading(),input=useRef<HTMLInputElement>(null),startButton=useRef<HTMLButtonElement>(null),cancelButton=useRef<HTMLButtonElement>(null),resultsHeading=useRef<HTMLHeadingElement>(null)
 const [files,setFiles]=useState<File[]>([]),[recipe,setRecipe]=useState<Recipe|null>(()=>defaultRecipe()),[draft,setDraft]=useState(defaults)
 const [message,setMessage]=useState('Choose 2–4 PDFs, then review each verified step.'),[presetStatus,setPresetStatus]=useState('Default options validated.'),[running,setRunning]=useState(false),[stopping,setStopping]=useState(false)
 const [statuses,setStatuses]=useState<Status[]>([]),[review,setReview]=useState<ReviewOwner|null>(null),[outputs,setOutputs]=useState<Final[]>([])
 const [session]=useState(()=>new FileSession()),generation=useRef(0),active=useRef<AbortController|null>(null),decision=useRef<ReviewOwner|null>(null),presetUrl=useRef<string|null>(null)
 const dispose=useCallback(()=>{
  generation.current++;const owner=active.current;active.current=null;owner?.abort()
  const current=decision.current;decision.current=null;current?.resolve(false)
  session.resetSession();if(presetUrl.current){URL.revokeObjectURL(presetUrl.current);presetUrl.current=null}
 },[session])
 const clearBatch=useCallback(()=>{dispose();setRunning(false);setStopping(false);setReview(null);setStatuses([]);setOutputs([])},[dispose])
 const clearWorkspace=useCallback(()=>{
  clearBatch();setFiles([]);if(input.current)input.current.value=''
  setDraft(defaults());setRecipe(defaultRecipe());setPresetStatus('Default options validated.');setMessage('Workspace cleared.')
 },[clearBatch])
 useEffect(()=>{
  const hide=()=>flushSync(clearWorkspace),show=(event:PageTransitionEvent)=>{if(event.persisted)flushSync(clearWorkspace)}
  window.addEventListener('pagehide',hide);window.addEventListener('pageshow',show)
  return()=>{window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',show);dispose()}
 },[clearWorkspace,dispose])
 useEffect(()=>{if(running)cancelButton.current?.focus()},[running])
 useEffect(()=>{if(outputs.length)resultsHeading.current?.focus()},[outputs])
 function choose(next:File[]){
  clearBatch()
  if(next.length>LIMITS.files||next.some(f=>!f.size)||next.reduce((n,f)=>n+f.size,0)>LIMITS.bytes){
   setFiles([]);if(input.current)input.current.value='';setMessage('Choose 2–4 nonempty PDFs, no more than 8 MiB total.');return
  }
  setFiles(next);setMessage('Source selection changed; previous outputs discarded.')
 }
 function changeDraft(next:string){clearBatch();setDraft(next);setRecipe(null);setPresetStatus('Unvalidated options; validate before starting.')}
 function quickOrder(order:string){
  const crop=recipe?.steps.find(s=>s.kind==='crop')??defaultRecipe().steps[0]
  const compress={kind:'preserve-compress'} as const
  const steps=order==='crop-first'?[crop,compress]:order==='compress-first'?[compress,crop]:order==='crop-only'?[crop]:[compress]
  const next=parseRecipe(JSON.stringify({version:1,steps}))
  clearBatch();setRecipe(next);setDraft(presetText(next));setPresetStatus('Validated options only.')
 }
 function validatePreset(){
  clearBatch()
  try{const parsed=parseRecipe(draft);setRecipe(parsed);setDraft(presetText(parsed));setPresetStatus('Validated options only.')}
  catch{setRecipe(null);setDraft('');setPresetStatus('Preset refused. Only supported options are accepted; unknown data cleared.')}
 }
 function exportPreset(){
  if(!recipe||running)return
  if(presetUrl.current)URL.revokeObjectURL(presetUrl.current)
  presetUrl.current=URL.createObjectURL(new Blob([presetText(recipe)],{type:'application/json'}))
  requestDownload(presetUrl.current,'local-batch-preset.json')
  setPresetStatus('Options-only preset download requested.')
 }
 function settle(yes:boolean,unavailable=false){
  const current=decision.current;if(!current)return
  decision.current=null;setReview(null)
  if(unavailable)current.reject();else current.resolve(yes)
 }
 function cancel(){active.current?.abort();settle(false);setStopping(true);setMessage('Stopping batch; incomplete files will not be offered.')}
 async function start(){
  if(!recipe||active.current||files.length<2||files.length>LIMITS.files||files.reduce((n,f)=>n+f.size,0)>LIMITS.bytes)return
  clearBatch();const epoch=generation.current,owner=new AbortController();active.current=owner;setRunning(true);setMessage('Reading selected PDFs locally…')
  const check=()=>{if(epoch!==generation.current||owner.signal.aborted)throw Error('Stopped')}
  let completed=0
  try{
   const {runRecipe}=await import('../tools/localBatchRecipe');check()
   const selected=[] as {bytes:Uint8Array}[]
   for(const f of files){check();const bytes=new Uint8Array(await f.arrayBuffer());check();selected.push({bytes})}
   const finished=await runRecipe(selected,recipe,{
    signal:owner.signal,
    onStatus:s=>{if(epoch===generation.current)setStatuses(prev=>[...prev.filter(x=>x.slot!==s.slot),s].sort((a,b)=>a.slot-b.slot))},
    review:e=>new Promise<boolean>((resolve,reject)=>{
     check();const next={evidence:e,signal:owner.signal,resolve,reject:()=>reject(Error('Review unavailable'))}
     decision.current=next;setReview(next)
    })
   })
   if(epoch!==generation.current)return
   completed=finished.length;setOutputs(finished);setMessage(owner.signal.aborted?'Batch cancelled. Only already completed reviewed files are available.':'Batch finished. Check per-file status.')
  }catch{if(epoch===generation.current)setMessage(owner.signal.aborted?'Batch cancelled. No incomplete output offered.':'Batch could not start or complete within supported limits.')}
  finally{if(epoch===generation.current){active.current=null;decision.current=null;setReview(null);setRunning(false);setStopping(false);if(!completed)requestAnimationFrame(()=>startButton.current?.focus())}}
 }
 function download(entry:Final){
  const out=entry.output;if(!out.verified)return
  const stored=session.listOutputs().find(x=>x.name===out.name)??session.addOutput(out.name,out.mimeType,out.bytes)
  requestDownload(session.objectUrlFor(stored.id),stored.name);setMessage('Download requested. Check your browser’s downloads.')
 }
 const total=files.reduce((n,f)=>n+f.size,0),ready=Boolean(recipe&&files.length>=2&&files.length<=LIMITS.files&&total<=LIMITS.bytes&&!running)
 return <div className="tool-screen local-batch-tool" lang="en">
  <header className="tool-header"><h1 className="tool-heading" ref={heading} tabIndex={-1}>Local batch recipes</h1><p className="tool-subtitle">Review ordered crop and preserve-compress steps on separate PDFs, locally.</p></header>
  <section className="panel" aria-label="Batch limitations">
   <p><strong>Cropping is not redaction.</strong> Cropped content and hidden data may remain. Preserve compression may keep the preceding step unchanged. No general fidelity or hidden-resource guarantee.</p>
   <p>Only ordinary unsigned static PDFs with supported declared structures: 2–4 files, 8 MiB total, at most 4 pages per file and 12 source pages, up to 12 MiB across final copies. No Bates numbering, raster compression, watch folder or upload. Presets save options only; no document data is stored by this tool.</p>
  </section>
  <section className="panel" aria-label="Preset options">
   <h2 className="panel-title">Preset options only</h2>
   <p>Use the default recipe, choose another order, or edit the reusable options below. Crop uses all visible pages and whole-number margins from 0 to 72 points.</p>
   <label className="batch-field">Recipe order<select disabled={running} value={!recipe?'':recipe.steps.length===1?(recipe.steps[0].kind==='crop'?'crop-only':'compress-only'):(recipe.steps[0].kind==='crop'?'crop-first':'compress-first')} onChange={e=>quickOrder(e.target.value)}>
    {!recipe&&<option value="" disabled>Choose a recipe</option>}<option value="crop-first">Crop → preserve compression</option><option value="compress-first">Preserve compression → crop</option><option value="crop-only">Crop only</option><option value="compress-only">Preserve compression only</option>
   </select></label>
   <label className="batch-field">Recipe JSON (no files, names or document data)<textarea rows={9} maxLength={1024} autoComplete="off" spellCheck={false} value={draft} disabled={running} onChange={e=>changeDraft(e.target.value)}/></label>
   <div className="panel-actions"><button className="btn-ghost" disabled={running} onClick={validatePreset}>Validate and use recipe</button><button className="btn-ghost" disabled={!recipe||running} onClick={exportPreset}>Export options-only preset</button></div>
   {recipe&&<ol aria-label="Planned steps">{recipe.steps.map((s,i)=><li key={i}>{stepName(s.kind)}{s.kind==='crop'?' · top '+s.margins.top+', right '+s.margins.right+', bottom '+s.margins.bottom+', left '+s.margins.left+' pt':''}</li>)}</ol>}
   <p role="status">{presetStatus}</p>
  </section>
  <section className="panel" aria-label="Source and per-file status">
   <h2 className="panel-title">Choose source PDFs</h2>
   <label className="batch-field">Choose 2–4 PDFs in intended order<input ref={input} type="file" accept=".pdf,application/pdf" multiple onChange={e=>choose(Array.from(e.target.files??[]))}/></label>
   <p>{files.length} selected · {total} bytes. File numbers follow the selection order. Reject a step to skip that file. Cancel discards the in-progress file and stops pending files. Only fully reviewed completed outputs can be downloaded.</p>
   <div className="panel-actions"><button className="btn-primary" ref={startButton} disabled={!ready} onClick={()=>void start()}>Start reviewed batch</button>
    {running&&<button ref={cancelButton} className="btn-ghost" disabled={stopping} onClick={cancel}>Cancel batch</button>}
    <button className="btn-ghost" onClick={()=>{clearWorkspace();input.current?.focus()}}>Clear workspace</button>
    <button className="btn-ghost" onClick={onBack}>Return to Crop PDF (clears files)</button><button className="btn-ghost" onClick={onExit}>All tools</button></div>
   <p role="status">{message}</p>
   <ol className="batch-status" aria-label="Per-file status">{statuses.map(s=><li key={s.slot}>File {s.slot}: {s.phase}{s.step?' · step '+s.step:''}{s.reason?' · '+s.reason:''}</li>)}</ol>
  </section>
  {review&&<BatchReview key={review.evidence.slot+':'+review.evidence.step} owner={review} onDecision={yes=>settle(yes)} onUnavailable={()=>settle(false,true)}/>}
  {outputs.length>0&&<section className="panel" aria-label="Completed reviewed files"><h2 className="panel-title" ref={resultsHeading} tabIndex={-1}>Completed reviewed files</h2>
   <p>Each output is separately downloadable. Files not fully reviewed have no download.</p>
   {outputs.map(o=><div className="panel-actions" key={o.slot}><button className="btn-primary" onClick={()=>download(o)}>Download file {o.slot} reviewed PDF</button><span>{o.output.actualBytes} bytes</span></div>)}
  </section>}
 </div>
}
