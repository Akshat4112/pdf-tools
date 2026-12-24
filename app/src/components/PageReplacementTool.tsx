import {useCallback,useEffect,useRef,useState} from 'react'
import {flushSync} from 'react-dom'
import {assertRenderedImages,openDocument} from '../engines/pdfjs'
import {FileSession} from '../session/fileSession'
import {sanitizeFileName} from '../security/fileNames'
import {usePanelHeading} from './usePanelHeading'
import {REPLACEMENT_LIMITS,startPageReplacement,type ReplacementPlan} from '../tools/pageReplacementFlow'
import type {VerifiedOutput} from '../outputs/verify'
import './PageReplacementTool.css'

export default function PageReplacementTool({onBack,onExit}:{onBack():void;onExit?:()=>void}){
 const heading=usePanelHeading(),basePicker=useRef<HTMLInputElement>(null),donorPicker=useRef<HTMLInputElement>(null),reviewHeading=useRef<HTMLHeadingElement>(null)
 const [base,setBase]=useState<File|null>(null),[donor,setDonor]=useState<File|null>(null),[mapping,setMapping]=useState(''),[review,setReview]=useState<ReplacementPlan|null>(null),[confirmed,setConfirmed]=useState(false),[output,setOutput]=useState<VerifiedOutput|null>(null)
 const [busy,setBusy]=useState(false),[status,setStatus]=useState('Choose both PDFs and enter the physical page mapping.'),[error,setError]=useState(''),[page,setPage]=useState(1),[seen,setSeen]=useState<number[]>([]),[ready,setReady]=useState(false),[downloadConsent,setDownloadConsent]=useState(false)
 const [session]=useState(()=>new FileSession()),generation=useRef(0),job=useRef<ReturnType<typeof startPageReplacement>|null>(null),preview=useRef<{stop():void;ready:boolean}|null>(null),canvas=useRef<HTMLCanvasElement>(null)
 const stopPreview=useCallback(()=>{const active=preview.current;preview.current=null;active?.stop()},[])
 const dispose=useCallback(()=>{generation.current++;const active=job.current;job.current=null;active?.cancel();stopPreview();session.resetSession()},[session,stopPreview])
 const invalidate=useCallback(()=>{dispose();setReview(null);setConfirmed(false);setOutput(null);setSeen([]);setPage(1);setReady(false);setDownloadConsent(false);setBusy(false);setError('')},[dispose])
 const reset=useCallback(()=>{invalidate();setBase(null);setDonor(null);setMapping('');if(basePicker.current)basePicker.current.value='';if(donorPicker.current)donorPicker.current.value='';setStatus('Choose both PDFs and enter the physical page mapping.')},[invalidate])
 useEffect(()=>{const hide=()=>flushSync(reset),show=(e:PageTransitionEvent)=>{if(e.persisted)flushSync(reset)};window.addEventListener('pagehide',hide);window.addEventListener('pageshow',show);return()=>{window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',show);dispose()}},[reset,dispose])
 useEffect(()=>{if(review||output)reviewHeading.current?.focus()},[review,output])
 function choose(which:'base'|'donor',file:File|null){invalidate();(which==='base'?setBase:setDonor)(file);setStatus('Selection changed. Review a new mapping.')}
 function cancel(){invalidate();setStatus('Cancelled. No PDF prepared.')}
 async function run(create:boolean){
  if(!base||!donor||busy||!mapping.trim()||(create&&(!review||!confirmed)))return
  const reviewed=create?review!:undefined
  invalidate();const epoch=generation.current;setBusy(true);setStatus(create?'Replacing and verifying the reviewed physical slots…':'Checking both PDFs and the mapping…')
  try{if(!base.size||!donor.size||base.size+donor.size>REPLACEMENT_LIMITS.bytes)throw Error('limit')
   const read=async(f:File)=>({displayName:sanitizeFileName(f.name),bytes:new Uint8Array(await f.arrayBuffer())})
   const target=await read(base);if(epoch!==generation.current)return
   const donorFile=await read(donor);if(epoch!==generation.current)return
   const next=startPageReplacement({target,donor:donorFile,mapping,reviewedPlan:reviewed});job.current=next;session.jobs.track(next);await next.completion
   if(epoch!==generation.current||job.current!==next)return
   if(next.result?.output){setOutput(next.result.output);setReview(next.result.plan);setStatus('Verified copy prepared. Preview every saved page before download.')}
   else if(next.result){setReview(next.result.plan);setStatus('Mapping reviewed. Confirm the replacement only if it is correct.')}
   else if(next.state==='cancelled')setStatus('Cancelled. No PDF prepared.')
   else{setError(next.error?.code==='E-INPUT-04'?'Both PDFs must meet the stated limits. No copy was prepared.':next.error?.code==='E-OUT-01'?'Page or navigation readback did not match. No download was prepared.':'The PDFs or mapping are outside the supported subset. Check the stated limitations, mapping and source files. No copy was prepared.');setStatus('No PDF prepared.')}
  }catch{if(epoch===generation.current){setError('Could not read the selected PDFs within the source limit. No copy was prepared.');setStatus('No PDF prepared.')}}finally{if(epoch===generation.current)setBusy(false)}
 }
 useEffect(()=>{
  if(!output)return
  const controller=new AbortController(),element=canvas.current;let cancelRender:(()=>void)|undefined,deadline:ReturnType<typeof setTimeout>|undefined,stopped=false
  const stop=()=>{if(stopped)return;stopped=true;if(deadline)clearTimeout(deadline);try{cancelRender?.()}catch{/* Already disposed. */}controller.abort();if(element){element.width=0;element.height=0}}
  const owner={stop,ready:false};preview.current=owner
  // A failed saved-page render invalidates the entire prepared copy, including
  // previously visited pages and any object URL. Retain the source selection
  // and mapping only; a fresh review and confirmation are required.
  const failPreview=(message:string)=>{if(preview.current!==owner||controller.signal.aborted)return;invalidate();setStatus('No PDF prepared. Review the mapping again.');setError(message)}
  deadline=setTimeout(()=>failPreview('Preview timed out. Review the mapping and create a fresh verified copy to retry.'),30_000)
  void (async()=>{
   const doc=await openDocument(output.bytes,{strict:true,quiet:true,signal:controller.signal,maxPages:REPLACEMENT_LIMITS.pages,maxBytes:REPLACEMENT_LIMITS.output,maxCanvasBytes:4_000_000})
   try{const p=await doc.getPage(page);try{if(preview.current!==owner||controller.signal.aborted)return;if(!element)throw Error('Canvas unavailable');const initial=p.getViewport({scale:1}),viewport=p.getViewport({scale:Math.min(1,640/Math.max(initial.width,initial.height))});element.width=Math.ceil(viewport.width);element.height=Math.ceil(viewport.height);const context=element.getContext('2d',{willReadFrequently:true});if(!context)throw Error('Canvas unavailable');const render=p.render({canvas:element,canvasContext:context,viewport,background:'#fff'});cancelRender=render.cancel?.bind(render);await render.promise;await assertRenderedImages(p,()=>controller.signal.aborted);if(preview.current===owner&&!controller.signal.aborted){owner.ready=true;setReady(true);setSeen(old=>old.includes(page)?old:[...old,page]);setError('')}}finally{p.cleanup()}}finally{await doc.destroy()}
  })().catch(()=>failPreview('Saved page preview failed. No download is available; review the mapping and create a fresh verified copy to retry.')).finally(()=>{if(deadline)clearTimeout(deadline)})
  return()=>{if(preview.current===owner)preview.current=null;stop()}
 },[output,page,invalidate])
 const allReviewed=Boolean(output&&review&&ready&&seen.length===review.targetPages)
 function download(){if(!output?.verified||!allReviewed||!downloadConsent||!preview.current?.ready)return;const stored=session.listOutputs()[0]??session.addOutput(output.name,output.mimeType,output.bytes),a=document.createElement('a');a.href=session.objectUrlFor(stored.id);a.download=stored.name;a.hidden=true;document.body.appendChild(a);try{a.click()}finally{a.remove()}setDownloadConsent(false);setStatus('Download requested. Check your browser’s downloads.')}
 const geometry=(g:ReplacementPlan['rows'][number]['original'])=>`${g.crop[2]} × ${g.crop[3]} pt crop, rotation ${g.rotation}°`
 return <div className="tool-screen page-replacement-tool" lang="en"><header className="tool-header"><h1 ref={heading} tabIndex={-1} className="tool-heading">Replace physical PDF pages</h1><p className="tool-subtitle">Create a separate local copy, keeping supported target page labels and direct full-page bookmarks and links at their original physical slots.</p></header>
 <section className="panel" aria-label="Replacement limitations"><p><strong>Not redaction or sanitization:</strong> replaced page content or resources may remain recoverable in the PDF. The original files stay unchanged. Do not use this to remove sensitive content.</p><p>Only small unsigned ordinary text/vector PDFs with standard Type1 fonts, simple page labels, and direct full-page local bookmark/link destinations. No scanned or image pages, custom fonts, forms, named/coordinate destinations, links on replaced slots, donor navigation, or unsupported declared structures. No exhaustive hidden-data or general fidelity claim. Two PDFs totaling 8 MiB, at most 8 pages each, visible side at most 900 pt.</p></section>
 <section className="panel" aria-label="Replacement source and mapping"><h2 className="panel-title">Choose two PDFs and mapping</h2><fieldset disabled={busy} className="replacement-fields"><label>Target PDF <input ref={basePicker} type="file" accept=".pdf,application/pdf" onChange={e=>choose('base',e.target.files?.[0]??null)}/></label><label>Donor PDF <input ref={donorPicker} type="file" accept=".pdf,application/pdf" onChange={e=>choose('donor',e.target.files?.[0]??null)}/></label><label>Target slot : donor page (one per line)<textarea rows={5} value={mapping} maxLength={256} placeholder="2:2\n4:1" onChange={e=>{invalidate();setMapping(e.target.value);setStatus('Mapping changed. Review again.')}}/></label><p className="panel-hint">Use physical page numbers, not printed labels. Each slot and donor page may be selected once. Target page count and order stay unchanged. Unlisted slots stay unchanged.</p><button className="btn-primary" type="button" disabled={!base||!donor||!mapping.trim()||busy} onClick={()=>void run(false)}>Review replacement mapping</button></fieldset><p role="status">{status}</p>{error?<p role="alert" className="panel-hint">{error}</p>:null}{busy?<button type="button" className="btn-ghost" onClick={cancel}>Cancel</button>:null}</section>
 {review&&!output?<section className="panel" aria-label="Reviewed physical replacement mapping"><h2 ref={reviewHeading} tabIndex={-1} className="panel-title">Review exact physical slots</h2><p>{review.targetPages} target pages; {review.bookmarks} supported bookmarks and {review.links} supported links retained.</p><ol>{review.rows.map(r=><li key={r.slot}>Target slot {r.slot} (label {r.label}) ← donor page {r.donor}. Original: {geometry(r.original)}; replacement: {geometry(r.replacement)}. Incoming bookmarks {r.bookmarks}; incoming links {r.links}.</li>)}</ol><p>Links and outlines refer to the unchanged physical slot, not the old page content. Review the saved output before sharing.</p><label className="replacement-check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I reviewed the mapping and understand that old content may remain recoverable.</label><button type="button" className="btn-primary" disabled={!confirmed||busy} onClick={()=>void run(true)}>Create verified replacement copy</button></section>:null}
 {output&&review?<section className="panel" aria-label="Verified replacement copy"><h2 ref={reviewHeading} tabIndex={-1} className="panel-title">Review saved replacement PDF</h2><label>Preview saved page <select value={page} onChange={e=>{stopPreview();setReady(false);setDownloadConsent(false);setPage(Number(e.target.value))}}>{Array.from({length:review.targetPages},(_,i)=><option key={i} value={i+1}>{i+1}</option>)}</select></label><canvas key={page} ref={canvas} role="img" aria-label={`Rendered replacement PDF page ${page}`} data-preview-ready={ready?'true':undefined} className="replacement-canvas"/><p>{seen.length}/{review.targetPages} pages previewed.</p><label className="replacement-check"><input type="checkbox" checked={downloadConsent} disabled={!allReviewed} onChange={e=>setDownloadConsent(e.target.checked)}/>I reviewed every saved page and want to download the copy.</label><button className="btn-primary" type="button" disabled={!allReviewed||!downloadConsent} onClick={download}>Download reviewed replacement PDF</button></section>:null}
 <div className="panel-actions"><button className="btn-ghost" type="button" onClick={reset}>Start over</button><button className="btn-ghost" type="button" onClick={onBack}>Return to ordinary Organize (clears files)</button>{onExit?<button className="btn-ghost" type="button" onClick={onExit}>All tools</button>:null}</div></div>
}
