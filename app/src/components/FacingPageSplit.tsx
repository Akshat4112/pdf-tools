import { useEffect, useRef, useState } from 'react'
import { openDocument, type PdfjsDocument, type PdfjsPage } from '../engines/pdfjs'
import { FileSession } from '../session/fileSession'
import { cropDisplaySize, type CropPage } from '../tools/cropPlan'
import { facingPlan, inspectFacingSource, startFacingSplit, type FacingInput, type FacingSettings, type FacingPart } from '../tools/facingPageSplit'
import type { Job, JobProgress, JobState } from '../jobs/orchestrator'
import { toolError, type ToolError } from '../registry'
import type { VerifiedOutput } from '../outputs/verify'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import { CancelledPanel, FailurePanel, PreviewPanel, ProcessingPanel, ResultPanel } from './ToolScreens'
import { phaseFromJobState } from './screenPhase'
import { usePanelHeading } from './usePanelHeading'

const WARNING='Visual crop only. Each new page still contains the original spread’s hidden content, including the other half and gutter. Hidden content may be recovered. This is not redaction.'
const DEFAULT:FacingSettings={divider:50,gutter:0,order:'left-right'}
function FacingPreview({ bytes, pageNumber, geometry, settings, valid, onReady }: { bytes:Uint8Array;pageNumber:number;geometry:CropPage;settings:FacingSettings;valid:boolean;onReady(ready:boolean):void }){
  const canvas=useRef<HTMLCanvasElement>(null)
  const [status,setStatus]=useState('Rendering spread preview…')
  const [ready,setReady]=useState(false)
  const {width,height}=cropDisplaySize(geometry)
  useEffect(()=>{
    const controller=new AbortController(), target=canvas.current
    let doc:PdfjsDocument|undefined,page:PdfjsPage|undefined
    let task:ReturnType<PdfjsPage['render']>|undefined
    void(async()=>{
      try{
        doc=await openDocument(bytes,{strict:true,signal:controller.signal,maxCanvasBytes:8_000_000})
        if(controller.signal.aborted||!target)return
        page=await doc.getPage(pageNumber)
        if(controller.signal.aborted)return
        const viewport=page.getViewport({scale:Math.min(600/width,750/height)})
        target.width=Math.max(1,Math.round(viewport.width));target.height=Math.max(1,Math.round(viewport.height))
        const context=target.getContext('2d')
        if(!context)throw Error('Canvas unavailable')
        task=page.render({canvas:target,canvasContext:context,viewport,background:'#ffffff'})
        await task.promise
        if(!controller.signal.aborted){setReady(true);setStatus('Spread preview ready');onReady(true)}
      }catch{if(!controller.signal.aborted){setStatus('The preview could not be rendered. Choose another scan or retry.');onReady(false)}}
      finally{page?.cleanup();await doc?.destroy().catch(()=>{})}
    })()
    return()=>{task?.cancel?.();controller.abort();if(target){target.width=0;target.height=0}}
  // onReady is the parent state setter; more settings do not re-render PDF pixels.
  },[bytes,pageNumber,width,height,onReady])
  return <>
    <div className="crop-preview-frame">
      <canvas ref={canvas} aria-label={`Source spread ${pageNumber} with the split divider outlined`} role="img"/>
      {ready&&valid?<span data-testid="facing-gutter" aria-hidden="true" style={{
        position:'absolute',top:0,bottom:0,left:`${settings.divider-settings.gutter/2}%`,width:`${settings.gutter}%`,
        borderInlineStart:'2px solid #08796d',borderInlineEnd:settings.gutter?'2px solid #08796d':undefined,background:'rgb(0 0 0 / 45%)',pointerEvents:'none',boxSizing:'border-box',
      }}/>:null}
    </div>
    <p className="panel-hint" role="status">{status}</p>
  </>
}

export function FacingPageSplit({onExit,onBack}:{onExit():void;onBack():void}){
  const [files,setFiles]=useState<WorkspaceFile[]>([])
  const [settings,setSettings]=useState<FacingSettings>(DEFAULT)
  const [previewPage,setPreviewPage]=useState(1)
  const [previewReady,setPreviewReady]=useState(false)
  const [source,setSource]=useState<{id:number;pages?:CropPage[];error?:ToolError}|null>(null)
  const [state,setState]=useState<JobState|null>(null)
  const [progress,setProgress]=useState<JobProgress>({fraction:0})
  const [result,setResult]=useState<VerifiedOutput|null>(null)
  const [failure,setFailure]=useState<ToolError|null>(null)
  const [session]=useState(()=>new FileSession())
  const job=useRef<Job<FacingInput,VerifiedOutput>|null>(null)
  const selected=files.find(file=>!file.error)
  const current=selected&&source?.id===selected.id?source:null
  const pages=current?.pages, page=pages?.[previewPage-1]
  const phase=phaseFromJobState(state)
  const heading=usePanelHeading()
  useEffect(()=>()=>{job.current=null;session.resetSession()},[session])
  function adjust(){
    job.current=null;session.resetSession();setState(null);setResult(null);setFailure(null);setProgress({fraction:0});setPreviewReady(false)
  }
  function changeFiles(next:WorkspaceFile[]){
    adjust();setFiles(next);setSource(null);setPreviewPage(1);setSettings(DEFAULT)
  }
  const reset=()=>changeFiles([])
  useEffect(()=>{
    if(!selected)return
    const controller=new AbortController()
    void inspectFacingSource(selected.bytes,controller.signal).then(pages=>{
      if(!controller.signal.aborted)setSource({id:selected.id,pages})
    }).catch((error:ToolError)=>{
      if(!controller.signal.aborted)setSource({id:selected.id,error:error?.code?.startsWith('E-')?error:toolError('E-INPUT-03','The scan could not be inspected. Choose a different PDF.','retry-file')})
    })
    return()=>controller.abort()
  },[selected])
  let plan:FacingPart[]|undefined,configurationError:ToolError|undefined
  if(pages){try{plan=facingPlan(pages,settings)}catch(error){configurationError=error as ToolError}}
  const canRun=Boolean(selected&&plan&&previewReady)
  const dims=plan?.filter(part=>part.sourcePage===previewPage).map(part=>{
    const {width,height}=cropDisplaySize(part.geometry)
    return `${part.side==='left'?'Left':'Right'}: ${Number(width.toFixed(2))} × ${Number(height.toFixed(2))} pt`
  })
  function run(){
    if(!selected||!plan||!previewReady)return
    adjust()
    const next=startFacingSplit({file:{displayName:selected.displayName,bytes:selected.bytes},settings},{
      onProgress:value=>{if(job.current===next)setProgress(value)},
      onState:value=>{if(job.current===next)setState(value)},
    })
    job.current=next;session.jobs.track(next);setState(next.state)
    void next.completion.then(()=>{
      if(job.current!==next)return
      if(next.result)setResult(next.result)
      if(next.error)setFailure(next.error)
    })
  }
  function download(output:VerifiedOutput){
    if(!output.verified)return
    const file=session.listOutputs().find(item=>item.name===output.name)??session.addOutput(output.name,output.mimeType,output.bytes)
    const link=document.createElement('a');link.href=session.objectUrlFor(file.id);link.download=file.name;link.click()
  }
  return <div className="tool-screen">
    <header className="tool-header">
      <h1 ref={heading} tabIndex={-1} className="tool-heading">Split facing-page scans</h1>
      <p className="tool-subtitle">Create two visible PDF pages from each scan spread on your device. Up to 150 source spreads.</p>
    </header>
    <p className="panel-hint" role="note">{WARNING}</p>
    {phase==='configure'?<>
      {!files.length?<button type="button" className="btn-ghost" onClick={onBack}>Back to crop margins</button>:null}
      <FileSelection expected="pdf" multiple={false} files={files} onChange={changeFiles}/>
      {selected&&!current?<p role="status">Reading PDF spreads…</p>:null}
      {current?.error?<p role="alert">{current.error.message}</p>:null}
      {selected&&page&&pages?<>
        <section className="panel" aria-label="Facing-page settings">
          <h2 className="panel-title">Divider and reading order</h2>
          <div className="overlay-settings crop-settings">
            <label>Divider position (% from left)<input type="number" min="0.1" max="99.9" step="any" aria-invalid={Boolean(configurationError)} value={Number.isNaN(settings.divider)?'':settings.divider}
              onChange={event=>setSettings(previous=>({...previous,divider:event.target.valueAsNumber}))}/></label>
            <label>Gutter width (% of spread)<input type="number" min="0" max="99" step="any" aria-invalid={Boolean(configurationError)} value={Number.isNaN(settings.gutter)?'':settings.gutter}
              onChange={event=>setSettings(previous=>({...previous,gutter:event.target.valueAsNumber}))}/></label>
            <label>Reading order<select value={settings.order} onChange={event=>setSettings(previous=>({...previous,order:event.target.value==='right-left'?'right-left':'left-right'}))}>
              <option value="left-right">Left then right</option><option value="right-left">Right then left</option>
            </select></label>
          </div>
          <p className="panel-hint">Divider and symmetric gutter are measured across each spread’s visible, rotated width. The same percentages apply to all source spreads. Two output pages per spread; maximum 150 source spreads. Plain unsigned scans only.</p>
          {configurationError?<p role="status">{configurationError.message}</p>:null}
        </section>
        <section className="panel" aria-label="Facing-page preview">
          <h2 className="panel-title">Review the split</h2>
          <div className="overlay-settings crop-settings"><label>Preview spread<select value={previewPage} onChange={event=>{setPreviewReady(false);setPreviewPage(Number(event.target.value))}}>
            {pages.map((_,i)=><option key={i} value={i+1}>Spread {i+1}</option>)}
          </select></label></div>
          <p className="panel-hint" role="status">{dims?dims.join(' · '):'Enter valid divider and gutter values.'}</p>
          <FacingPreview key={`${selected.id}:${previewPage}`} bytes={selected.bytes} pageNumber={previewPage} geometry={page} settings={settings} valid={Boolean(plan)} onReady={setPreviewReady}/>
        </section>
      </>:null}
      <PreviewPanel title="Create two pages per spread" summary={plan?`Create ${plan.length} visible pages from ${pages?.length} spreads, ${settings.order==='left-right'?'left then right':'right then left'}.`:'Choose a supported scan and set the split.'}
        actionLabel="Split facing pages" onConfirm={run} onCancel={onExit} disabled={!canRun} disabledReason="A PDF, valid split settings and a rendered preview are required."/>
    </>:null}
    {phase==='processing'?<ProcessingPanel label="Splitting and checking spreads" progress={progress} onCancel={()=>job.current?.cancel()}/>:null}
    {phase==='result'&&result?<ResultPanel outputs={[result]} onDownload={download} onRetry={adjust} retryLabel="Adjust settings" onReset={reset} onContinue={onExit} downloadNote={WARNING}/>:null}
    {phase==='failed'&&failure?<FailurePanel error={failure} onRetry={adjust} onReset={reset}/>:null}
    {phase==='cancelled'?<CancelledPanel onReset={reset} onAdjust={adjust}/>:null}
  </div>
}
