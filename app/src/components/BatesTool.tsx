import { useEffect,useRef,useState } from 'react'
import { FileSelection,type WorkspaceFile } from './FileSelection'
import { FailurePanel,ProcessingPanel,ResultPanel } from './ToolScreens'
import { FileSession } from '../session/fileSession'
import { batesDefaults,BATES_LIMITS,type BatesEntry,type BatesOptions } from '../tools/batesPlan'
import { startBates,type BatesInput,type BatesResult } from '../tools/batesFlow'
import type { Job,JobProgress } from '../jobs/orchestrator'
import type { ToolError } from '../registry'
import type { VerifiedOutput } from '../outputs/verify'

export default function BatesTool({onExit}:{onExit():void}){
  const [files,setFiles]=useState<WorkspaceFile[]>([]),[options,setOptions]=useState(batesDefaults),[review,setReview]=useState<BatesEntry[]|null>(null)
  const [result,setResult]=useState<VerifiedOutput|null>(null),[error,setError]=useState<ToolError|null>(null),[busy,setBusy]=useState(false),[progress,setProgress]=useState<JobProgress>({fraction:0})
  const [session]=useState(()=>new FileSession()),job=useRef<Job<BatesInput,BatesResult>|null>(null),active=useRef(true)
  useEffect(()=>{active.current=true;return()=>{active.current=false;job.current?.cancel();job.current=null;session.resetSession()}},[session])
  function invalidate(){const old=job.current;job.current=null;old?.cancel();session.resetSession();setReview(null);setResult(null);setError(null);setBusy(false)}
  function reset(){invalidate();setFiles([]);setOptions(batesDefaults())}
  function changeFiles(next:WorkspaceFile[]){invalidate();setFiles(next)}
  function change(next:Partial<BatesOptions>){invalidate();setOptions(prev=>({...prev,...next}))}
  const eligible=files.length>=2&&files.length<=BATES_LIMITS.files&&!files.some(file=>file.error)&&files.reduce((n,f)=>n+f.bytes.byteLength,0)<=BATES_LIMITS.bytes
  function run(reviewOnly:boolean){
    if(!eligible||busy||(!reviewOnly&&!review))return
    const prior=job.current;job.current=null;prior?.cancel();session.resetSession();setError(null);setResult(null);setBusy(true);setProgress({fraction:0})
    const next=startBates({files:files.map(file=>({displayName:file.displayName,bytes:file.bytes})),options,reviewOnly},{onProgress:p=>{if(active.current&&job.current===next)setProgress(p)}})
    job.current=next;session.jobs.track(next)
    void next.completion.then(()=>{if(!active.current||job.current!==next)return;setBusy(false);if(next.result){setReview(next.result.plan);setResult(next.result.output??null)}else if(next.error)setError(next.error)})
  }
  function download(output:VerifiedOutput){if(!output.verified)return;const item=session.listOutputs().find(item=>item.name===output.name)??session.addOutput(output.name,output.mimeType,output.bytes);const a=document.createElement('a');a.href=session.objectUrlFor(item.id);a.download=item.name;a.click()}
  return <div className="tool-screen">
    <header className="tool-header"><h1 className="tool-heading">Batch Bates numbering</h1><p className="tool-subtitle">A continuous, searchable identifier on every page of your ordered PDF batch.</p></header>
    {busy?<ProcessingPanel label="Reviewing and verifying the Bates batch" progress={progress} onCancel={()=>job.current?.cancel()}/>:result?<ResultPanel outputs={[result]} onDownload={download} onRetry={invalidate} retryLabel="Adjust batch settings" onReset={reset} onContinue={onExit}/>:<>
      <FileSelection expected="pdf" multiple files={files} onChange={changeFiles} maxFiles={BATES_LIMITS.files} maxTotalBytes={BATES_LIMITS.bytes}/>
      <section className="panel" aria-label="Bates settings"><h2 className="panel-title">Sequence and placement</h2>
      <p className="panel-hint">2–20 static unsigned PDFs, at most 50 MiB and 300 pages combined. Use the file order controls above to choose the numbering order.</p>
      <div className="overlay-settings">
        <label htmlFor="bates-prefix">Prefix<input id="bates-prefix" value={options.prefix} maxLength={24} onChange={event=>change({prefix:event.target.value})}/></label>
        <label htmlFor="bates-suffix">Suffix<input id="bates-suffix" value={options.suffix} maxLength={24} onChange={event=>change({suffix:event.target.value})}/></label>
        {([['start','Starting number',1,999999999],['padding','Zero padding (digits)',1,9],['fontSize','Font size (pt)',8,48],['margin','Margin (pt)',0,144]] as const).map(([key,label,min,max])=><label key={key} htmlFor={'bates-'+key}>{label}<input id={'bates-'+key} type="number" min={min} max={max} value={Number.isNaN(options[key])?'':options[key]} onChange={event=>change({[key]:event.target.value===''?NaN:Number(event.target.value)})}/></label>)}
        <label htmlFor="bates-position">Position<select id="bates-position" value={options.position} onChange={event=>change({position:event.target.value as BatesOptions['position']})}>{['bottom-left','bottom-center','bottom-right','top-left','top-center','top-right'].map(p=><option key={p}>{p}</option>)}</select></label>
      </div>
      <p className="panel-hint">Prefix and suffix support ASCII letters, numbers, dots, underscores and hyphens. The sequence stops rather than overflowing the selected digit count. Review detects matching identifiers in searchable text of this batch; it cannot detect identifiers in images, hidden text the reader cannot extract, or other documents. This is not a legal numbering or redaction certification. Existing form, annotation, layer and detected signature structures are refused; page labels are not edited.</p>
      <button type="button" className="btn-primary" disabled={!eligible} onClick={()=>run(true)}>Review Bates sequence</button>
      </section>
      {error?<FailurePanel error={error} onRetry={invalidate} onReset={reset}/>:null}
      {review?<section className="panel" aria-label="Bates sequence preview" style={{overflowWrap:'anywhere'}}><h2 className="panel-title">Review ordered identifiers</h2><p>{review.reduce((n,e)=>n+e.pages,0)} pages, {review.length} separate numbered copies in one ZIP. No source file is modified.</p>
        <ol>{review.map(entry=><li key={entry.index}><p><strong>{entry.name}</strong> · {entry.pages} pages · {entry.labels[0]} to {entry.labels.at(-1)}</p><details><summary>Show every page identifier</summary><ol>{entry.labels.map(label=><li key={label}>{label}</li>)}</ol></details><p>Output: {entry.outputName}</p></li>)}</ol>
        <p className="panel-hint">Check the identifier order and placement setting. Each generated copy is independently checked for page geometry and searchable stamp before any ZIP is offered. Inspect the downloaded pages for overlap with existing artwork.</p>
        <button type="button" className="btn-primary" onClick={()=>run(false)}>Create verified Bates ZIP</button>
      </section>:null}
    </>}
  </div>
}
