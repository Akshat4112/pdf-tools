import { useEffect, useRef, useState } from 'react'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import { CancelledPanel, FailurePanel, PreviewPanel, ProcessingPanel, ResultPanel } from './ToolScreens'
import { phaseFromJobState } from './screenPhase'
import { FileSession } from '../session/fileSession'
import { LABEL_STYLES, previewPageLabels, type PageLabelSection, type PageLabelStyle } from '../tools/pageLabelPlan'
import { inspectPageLabels, startPageLabels, type PageLabelInput } from '../tools/pageLabelFlow'
import type { Job, JobProgress, JobState } from '../jobs/orchestrator'
import type { ToolError } from '../registry'
import type { VerifiedOutput } from '../outputs/verify'

export default function PageLabelsTool({ onExit }: { onExit(): void }) {
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [source, setSource] = useState<{ id: number; count?: number; sections?: PageLabelSection[]; error?: ToolError } | null>(null)
  const [sections, setSections] = useState<PageLabelSection[]>([])
  const [session] = useState(() => new FileSession())
  const [state, setState] = useState<JobState | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction:0 })
  const [result, setResult] = useState<VerifiedOutput>()
  const [outputError, setOutputError] = useState<ToolError>()
  const job = useRef<Job<PageLabelInput,VerifiedOutput> | null>(null)
  const selected = files.find(file=>!file.error)
  const loaded = selected && source?.id === selected.id ? source : undefined
  const count = loaded?.count
  const phase = phaseFromJobState(state)
  useEffect(()=>()=>{ job.current = null; session.resetSession() },[session])
  function adjust() {
    job.current = null
    session.resetSession()
    setState(null); setProgress({fraction:0}); setResult(undefined); setOutputError(undefined)
  }
  function changeFiles(next:WorkspaceFile[]) { adjust(); setFiles(next); setSource(null); setSections([]) }
  const reset = () => changeFiles([])
  useEffect(()=>{
    if(!selected) return
    const controller = new AbortController()
    void inspectPageLabels({ displayName:selected.displayName, bytes:selected.bytes },controller.signal)
      .then(value => {
        if(controller.signal.aborted) return
        setSource({ id:selected.id,...value }); setSections(value.sections)
      })
      .catch((error:ToolError) => { if(!controller.signal.aborted) setSource({ id:selected.id,error }) })
    return ()=>controller.abort()
  },[selected])

  let labels: string[] | undefined, formError: string | undefined
  try { if(count) labels = previewPageLabels(sections,count) }
  catch(error) { formError = (error as Error).message }
  const last = sections.at(-1)?.page ?? 1
  const canAdd = Boolean(count && last < count && !formError)
  function change(index:number, update:Partial<PageLabelSection>) {
    setSections(current=>current.map((row,i)=>i===index?{...row,...update}:row))
  }
  function run() {
    if(!selected || !labels)return
    adjust()
    const next = startPageLabels({ file:{ displayName:selected.displayName, bytes:selected.bytes }, sections }, {
      onProgress:value=>{ if(job.current===next)setProgress(value) },
      onState:value=>{ if(job.current===next)setState(value) },
    })
    job.current=next;session.jobs.track(next);setState(next.state)
    void next.completion.then(()=>{
      if(job.current!==next)return
      if(next.result)setResult(next.result)
      if(next.error)setOutputError(next.error)
    })
  }
  function download(output:VerifiedOutput) {
    if(!output.verified)return
    const stored = session.listOutputs().find(item=>item.name===output.name) ?? session.addOutput(output.name,output.mimeType,output.bytes)
    const anchor=document.createElement('a');anchor.href=session.objectUrlFor(stored.id);anchor.download=stored.name;anchor.click()
  }
  return <div className="tool-screen">
    <header className="tool-header">
      <h1 className="tool-heading">PDF page labels</h1>
      <p className="tool-subtitle">Set the page names shown by compatible PDF readers. Labels do not print numbers or change page content.</p>
    </header>
    {phase==='configure'?<>
      <FileSelection expected="pdf" multiple={false} files={files} onChange={changeFiles}/>
      {selected && !loaded?<p role="status">Reading the PDF and its page labels…</p>:null}
      {loaded?.error?<p role="alert">{loaded.error.message}</p>:null}
      {count?<section className="panel" aria-label="Page label sections">
        <h2 className="panel-title">Choose page label sections</h2>
        <p className="panel-hint">Use each section’s physical page position. For example, label the first three pages i, ii, iii and restart at 1 on page 4. A separate copy is saved; signed PDFs are not supported.</p>
        {sections.map((section,index)=><fieldset key={index} className="panel">
          <legend>Section {index+1}</legend>
          <div className="overlay-settings">
            <label>First source page<input type="number" min="1" max={count} value={section.page||''} disabled={index===0} onChange={e=>change(index,{page:Number(e.target.value)})}/></label>
            <label>Label style<select value={section.style} onChange={e=>change(index,{style:e.target.value as PageLabelStyle})}>{LABEL_STYLES.map(([value,name])=><option key={value} value={value}>{name}</option>)}</select></label>
            <label>Starting value<input type="number" min="1" value={section.start||''} disabled={section.style==='prefix'} onChange={e=>change(index,{start:Number(e.target.value)})}/></label>
            <label>Prefix (optional unless prefix-only)<input value={section.prefix} maxLength={32} onChange={e=>change(index,{prefix:e.target.value})}/></label>
          </div>
          {index>0?<button type="button" className="btn-ghost" onClick={()=>setSections(rows=>rows.filter((_,i)=>i!==index))}>Remove section {index+1}</button>:null}
        </fieldset>)}
        <div className="panel-actions"><button type="button" className="btn-ghost" disabled={!canAdd}
          onClick={()=>setSections(rows=>[...rows,{page:last+1,style:'D',start:1,prefix:''}])}>Add a section</button></div>
        {formError?<p role="status">{formError}</p>:null}
        {labels?<details open={count<=12}><summary>Preview page labels ({count} pages)</summary>
          <ol>{labels.map((label,i)=><li key={i}>Source page {i+1}: <bdi>{label}</bdi></li>)}</ol>
        </details>:null}
      </section>:null}
      <PreviewPanel title="Save the labeled copy" summary={labels?`Verify and save a separate PDF with ${labels.length} page labels.`:'Choose a PDF and valid label settings.'}
        actionLabel="Save labeled PDF" onConfirm={run} onCancel={onExit} disabled={!labels} disabledReason="A PDF and valid page label settings are required."/>
    </>:null}
    {phase==='processing'?<ProcessingPanel label="Writing and verifying page labels" progress={progress} onCancel={()=>job.current?.cancel()}/>:null}
    {phase==='result'&&result?<ResultPanel outputs={[result]} onDownload={download} onRetry={adjust} retryLabel="Adjust labels" onReset={reset} onContinue={onExit}/>:null}
    {phase==='failed'&&outputError?<FailurePanel error={outputError} onRetry={adjust} onReset={reset}/>:null}
    {phase==='cancelled'?<CancelledPanel onReset={reset} onAdjust={adjust}/>:null}
  </div>
}
