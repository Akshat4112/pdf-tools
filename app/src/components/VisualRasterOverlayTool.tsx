import {useCallback,useEffect,useRef,useState} from 'react'
import {flushSync} from 'react-dom'
import {assertRenderedImages,openDocument} from '../engines/pdfjs'
import {sanitizeFileName} from '../security/fileNames'
import {FileSession} from '../session/fileSession'
import {usePanelHeading} from './usePanelHeading'
import {defaults,limits,type Options,type Channel} from '../tools/rasterOverlayPlan'
import './VisualRasterOverlayTool.css'

type Prepared=Awaited<ReturnType<typeof import('../tools/rasterOverlayFlow').rasterOverlay>>
export default function VisualRasterOverlayTool({onBack,onExit}:{onBack():void;onExit():void}){
 const heading=usePanelHeading(),reviewHeading=useRef<HTMLHeadingElement>(null),ackInput=useRef<HTMLInputElement>(null),prepareButton=useRef<HTMLButtonElement>(null),cancelButton=useRef<HTMLButtonElement>(null)
 const [ack,setAck]=useState(false),[base,setBase]=useState<File|null>(null),[top,setTop]=useState<File|null>(null)
 const [options,setOptions]=useState<Options>(defaults),[result,setResult]=useState<Prepared|null>(null)
 const [page,setPage]=useState(1),[rendered,setRendered]=useState<number[]>([]),[previewReady,setPreviewReady]=useState(false),[downloadConsent,setDownloadConsent]=useState(false)
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('Read the visual-copy limitations first.')
 const [session]=useState(()=>new FileSession())
 const generation=useRef(0),job=useRef<AbortController|null>(null),preview=useRef<{controller:AbortController;stop():void}|null>(null),canvas=useRef<HTMLCanvasElement>(null),baseInput=useRef<HTMLInputElement>(null),topInput=useRef<HTMLInputElement>(null)
 const stopPreview=useCallback(()=>{const active=preview.current;preview.current=null;active?.stop()},[])
 const dispose=useCallback(()=>{generation.current++;const current=job.current;job.current=null;current?.abort();stopPreview();session.resetSession()},[session,stopPreview])
 const invalidate=useCallback(()=>{dispose();setBusy(false);setError('');setResult(null);setRendered([]);setPage(1);setPreviewReady(false);setDownloadConsent(false)},[dispose])
 const clearFiles=useCallback(()=>{invalidate();setBase(null);setTop(null);if(baseInput.current)baseInput.current.value='';if(topInput.current)topInput.current.value=''},[invalidate])
 const reset=useCallback(()=>{clearFiles();setOptions(defaults);setAck(false);setStatus('Read the visual-copy limitations first.')},[clearFiles])
 function cancel(){invalidate();setStatus('Cancelled. No output prepared.');requestAnimationFrame(()=>prepareButton.current?.focus())}
 function change(patch:Partial<Options>){invalidate();setOptions(o=>({...o,...patch}));setStatus('Settings changed. Prepare a new visual preview.')}
 function choose(which:'base'|'top',file:File|null){invalidate();(which==='base'?setBase:setTop)(file);setOptions(o=>({...o,pageMapping:''}));setStatus('Selection changed. Prepare a new visual preview.')}
 useEffect(()=>{
  // The bfcache snapshot must not retain old file inputs, review DOM or URLs.
  // Flush the reset before pagehide returns; also discard a persisted restored view.
  const hide=()=>flushSync(reset)
  const show=(event:PageTransitionEvent)=>{if(event.persisted)flushSync(reset)}
  window.addEventListener('pagehide',hide);window.addEventListener('pageshow',show)
  return()=>{window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',show);dispose()}
 },[reset,dispose])
 useEffect(()=>{if(result)reviewHeading.current?.focus()},[result])
 useEffect(()=>{if(busy)cancelButton.current?.focus()},[busy])
 useEffect(()=>{
  if(!result)return
  const controller=new AbortController(),element=canvas.current
  let cancelRender:(()=>void)|undefined,deadline:ReturnType<typeof setTimeout>|undefined,stopped=false
  const stop=()=>{
   if(stopped)return
   stopped=true
   if(deadline)clearTimeout(deadline)
   try{cancelRender?.()}catch{/* A stopped render may already be disposed. */}
   controller.abort()
   if(element){element.width=0;element.height=0}
  }
  const owner={controller,stop};preview.current=owner
  deadline=setTimeout(()=>{
   if(preview.current!==owner)return
   preview.current=null;stop();setPreviewReady(false);setDownloadConsent(false);setError('Preview timed out. No download is available.')
  },30_000)
  void (async()=>{
   const doc=await openDocument(result.output.bytes,{strict:true,quiet:true,signal:controller.signal,maxPages:limits.pages,maxBytes:limits.outputBytes,maxCanvasBytes:limits.pixels*4})
   try{const p=await doc.getPage(page)
    try{
     if(!element||preview.current!==owner||controller.signal.aborted)return
     const initial=p.getViewport({scale:1}),viewport=p.getViewport({scale:Math.min(1,640/Math.max(initial.width,initial.height))})
     element.width=Math.ceil(viewport.width);element.height=Math.ceil(viewport.height)
     // The rendered review canvas is also sampled for visible pixel readback.
     // Request the readback-oriented context on its first creation.
     const context=element.getContext('2d',{willReadFrequently:true});if(!context)throw new Error('Canvas unavailable')
     const render=p.render({canvas:element,canvasContext:context,viewport,background:'#fff'});cancelRender=render.cancel?.bind(render)
     await render.promise
     if(controller.signal.aborted)return
     await assertRenderedImages(p,()=>controller.signal.aborted)
     if(preview.current===owner&&!controller.signal.aborted){setError('');setRendered(prev=>prev.includes(page)?prev:[...prev,page]);setPreviewReady(true)}
    }finally{p.cleanup()}
   }finally{await doc.destroy()}
  })().catch(()=>{if(preview.current===owner&&!controller.signal.aborted)setError('Preview could not be decoded. Download remains unavailable until every page is previewed.')}).finally(()=>{if(deadline)clearTimeout(deadline)})
  return()=>{if(preview.current===owner)preview.current=null;stop()}
 },[result,page])
 async function prepare(){
  if(!ack||!base||!top)return
  invalidate();const epoch=generation.current,controller=new AbortController();job.current=controller;setBusy(true);setStatus('Checking both ordinary PDFs and preparing the raster-only visual copy…')
  const timer=setTimeout(()=>{if(epoch===generation.current){invalidate();setStatus('Visual copy timed out. Use smaller or simpler PDFs.');requestAnimationFrame(()=>prepareButton.current?.focus())}},30_000)
  let explain=(_e:unknown)=>'The visual overlay could not be prepared. Choose smaller ordinary PDFs or retry.'
  try{
   if(base.size+top.size>limits.combinedBytes||!base.size||!top.size){if(epoch===generation.current){setError('Choose two nonempty PDFs totaling at most 10 MiB.');setStatus('No output prepared.')}return}
   // The writer is loaded only after explicit opt-in and preparation of selected files.
   const flow=await import('../tools/rasterOverlayFlow');explain=flow.rasterOverlayMessage
   controller.signal.throwIfAborted()
   const read=async(file:File)=>({displayName:sanitizeFileName(file.name),bytes:new Uint8Array(await file.arrayBuffer())})
   const first=await read(base);controller.signal.throwIfAborted()
   const second=await read(top);controller.signal.throwIfAborted()
   const prepared=await flow.rasterOverlay(first,second,options,controller.signal)
   if(epoch===generation.current){setResult(prepared);setStatus('Visual copy verified. Preview every page before download.')}
  }catch(e){if(epoch===generation.current&&!controller.signal.aborted){setError(explain(e));setStatus('No output prepared. Adjust settings or retry.')}}
  finally{clearTimeout(timer);if(epoch===generation.current)setBusy(false)}
 }
 const allReviewed=Boolean(result&&rendered.length===result.plan.length&&previewReady)
 function download(){
  if(!result?.output.verified||!allReviewed||!downloadConsent)return
  const out=result.output,stored=session.listOutputs()[0]??session.addOutput(out.name,out.mimeType,out.bytes)
  const a=document.createElement('a');a.href=session.objectUrlFor(stored.id);a.download=stored.name;document.body.appendChild(a)
  try{a.click()}finally{a.remove()}
  setDownloadConsent(false);setStatus('Download requested. Check your browser’s downloads.')
 }
 return <div className="tool-screen raster-overlay-tool" lang="en">
  <header className="tool-header"><h1 className="tool-heading" tabIndex={-1} ref={heading}>Compare PDFs: visual overlay (image-only)</h1><p className="tool-subtitle">Pair pages of two ordinary static PDFs and create a separate, flattened 96 dpi image-only PDF.</p></header>
  <section className="panel" aria-label="Visual-copy limitations">
   <p><strong>Raster-only output:</strong> Selectable text, vector editability, document structure, annotations, metadata and original page resources are not preserved. No editable PDF layers or color-management certification. The original files stay unchanged. It is not redaction, sanitation, a difference classifier or a vector-preserving overlay.</p>
   <p>Only 1–4 pages in each PDF, 10 MiB combined, ordinary physical pages and bounded render memory. Detected unsupported declared structures, signed/encrypted/interactive files, annotations, advanced resources and out-of-bounds placements are refused. Color channels are optional luminance-based red/blue visual ink tints; white becomes transparent in a tinted layer, not a faithful recoloring. White artwork in original-color mode may obscure the base. Inspect every actual output page.</p>
   <label className="raster-overlay-check"><input ref={ackInput} type="checkbox" checked={ack} onChange={e=>{clearFiles();setAck(e.target.checked);setStatus(e.target.checked?'Choose the two ordinary PDFs.':'Read the visual-copy limitations first.')}}/>I understand this is a raster-only visual copy and loses selectable text and vector editability.</label>
  </section>
  <section className="panel" aria-label="Visual overlay source and settings">
   <h2 className="panel-title">Choose two PDFs and align their pages</h2>
   <label className="raster-overlay-field">Base PDF <input ref={baseInput} disabled={!ack} type="file" accept=".pdf,application/pdf" onChange={e=>choose('base',e.target.files?.[0]??null)}/></label>
   {base&&<p>Base PDF chosen ({base.size} bytes).</p>}
   <label className="raster-overlay-field">Overlay PDF <input ref={topInput} disabled={!ack} type="file" accept=".pdf,application/pdf" onChange={e=>choose('top',e.target.files?.[0]??null)}/></label>
   {top&&<p>Overlay PDF chosen ({top.size} bytes).</p>}
   <div className="raster-overlay-settings">
    <label>Overlay page mapping (optional) <input type="text" maxLength={64} value={options.pageMapping??''} placeholder="2, 1, 2, 1" aria-describedby="overlay-page-mapping-help" onChange={e=>change({pageMapping:e.target.value})}/></label>
    <p id="overlay-page-mapping-help">Leave blank for matching page counts in order. Or list one overlay page number per base page, separated by commas (e.g. 2, 1, 2, 1). Repeats are allowed. All base pages stay in order; choosing a new source clears the mapping.</p>
    <label>Alignment <select value={options.alignment} onChange={e=>change({alignment:e.target.value as Options['alignment']})}><option value="center">Fit centered</option><option value="top-left">Fit top left</option></select></label>
    <label>Opacity (5–100%) <input type="number" min="5" max="100" value={Number.isFinite(options.opacity*100)?options.opacity*100:''} onChange={e=>change({opacity:e.target.valueAsNumber/100})}/></label>
    <label>Scale relative to fit (10–100%) <input type="number" min="10" max="100" value={Number.isFinite(options.scale*100)?options.scale*100:''} onChange={e=>change({scale:e.target.valueAsNumber/100})}/></label>
    <label>Horizontal offset (points right) <input type="number" value={Number.isFinite(options.dx)?options.dx:''} onChange={e=>change({dx:e.target.valueAsNumber})}/></label>
    <label>Vertical offset (points down) <input type="number" value={Number.isFinite(options.dy)?options.dy:''} onChange={e=>change({dy:e.target.valueAsNumber})}/></label>
    <label>Base color channel <select value={options.baseColor} onChange={e=>change({baseColor:e.target.value as Channel})}><option>original</option><option>red</option><option>blue</option></select></label>
    <label>Overlay color channel <select value={options.topColor} onChange={e=>change({topColor:e.target.value as Channel})}><option>original</option><option>red</option><option>blue</option></select></label>
   </div>
   <div className="panel-actions"><button className="btn-primary" ref={prepareButton} disabled={!ack||!base||!top||busy} onClick={()=>void prepare()}>Prepare raster-only visual preview</button>
    {busy&&<button ref={cancelButton} className="btn-ghost" onClick={cancel}>Cancel</button>}
    <button className="btn-ghost" onClick={()=>{reset();ackInput.current?.focus()}}>Start over</button>
    <button className="btn-ghost" onClick={onBack}>Return to visual comparison (clears files)</button><button className="btn-ghost" onClick={onExit}>All tools</button>
   </div>
   <p role="status">{status}</p>
   {error&&<p role="alert" className="warning">{error}</p>}
  </section>
  {result&&<section className="panel" aria-label="Verified visual copy"><h2 className="panel-title" ref={reviewHeading} tabIndex={-1}>Review exact raster-only PDF</h2><label>Preview page <select value={page} onChange={e=>{stopPreview();setPreviewReady(false);setDownloadConsent(false);setPage(Number(e.target.value))}}>{result.plan.map((_,i)=><option key={i} value={i+1}>{i+1}</option>)}</select></label>
   <p>Base page {page} → overlay page {result.plan[page-1].overlayPage}.</p>
   <p>Overlay position from bottom left: {result.plan[page-1].x.toFixed(2)}, {result.plan[page-1].y.toFixed(2)} pt. Size: {result.plan[page-1].w.toFixed(2)} × {result.plan[page-1].h.toFixed(2)} pt; opacity {Math.round(options.opacity*100)}%.</p>
   <canvas key={page} ref={canvas} role="img" aria-label={'Rendered raster-only PDF page '+page} data-preview-ready={previewReady?'true':undefined} className="raster-overlay-canvas"/>
   <p>{rendered.length}/{result.plan.length} pages previewed.</p>
   <p>Download creates an image-only PDF. Selectable text and vector editability are lost.</p>
   <label className="raster-overlay-check"><input type="checkbox" disabled={!allReviewed} checked={downloadConsent} onChange={e=>setDownloadConsent(e.target.checked)}/>I reviewed every page and want to download the image-only PDF.</label>
   <button className="btn-primary" disabled={!allReviewed||!downloadConsent} onClick={download}>Download reviewed raster-only PDF</button>
  </section>}
 </div>
}
