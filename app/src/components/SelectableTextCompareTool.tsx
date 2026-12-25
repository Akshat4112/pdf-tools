import { useEffect, useRef, useState, type FormEvent } from 'react'
import { compareSelectableTextPrototype, TEXT_COMPARE_LIMITS } from '../tools/textComparePrototype'
import { CancelledError } from '../jobs/orchestrator'
import { FileSession } from '../session/fileSession'
import type { VerifiedOutput } from '../outputs/verify'
import { usePanelHeading } from './usePanelHeading'
import './SelectableTextCompareTool.css'

type Result = Awaited<ReturnType<typeof compareSelectableTextPrototype>>
const descriptions: Record<string, string> = {
  'unmatched-selectable-text': 'Unmatched selectable text', 'no-selectable-text': 'No selectable text (may be scanned, blank or image-only)',
  'unsupported-extraction': 'Unsupported extraction', 'inspection-limit': 'Inspection limit reached',
}
function TextFindings({result}: {result: Result}) {
  const heading = usePanelHeading(), s = result.summary
  return <section className="panel" aria-labelledby="text-compare-findings">
    <h2 id="text-compare-findings" className="panel-title" tabIndex={-1} ref={heading}>Selectable-text findings</h2>
    <p>{s.partial ? 'Partial comparison: unavailable pages are not compared.' : 'Supported extracted-text comparison complete.'}</p>
    <p>Original: {s.pages.before} pages. Revised: {s.pages.after} pages.</p>
    <h3>Unique equal extracted sequences ({s.matches.length})</h3>
    {s.matches.length > 0 && <ul>{s.matches.map(m => <li key={m.before}>Original {m.before} → revised {m.after}{m.positionChanged ? ' (different page position)' : ''}</li>)}</ul>}
    <h3>Repeated sequences, not aligned ({s.ambiguous.length})</h3>
    {s.ambiguous.length > 0 && <ul>{s.ambiguous.map((m,i) => <li key={i}>Original: {m.before.join(', ') || 'none'}; revised: {m.after.join(', ') || 'none'}</li>)}</ul>}
    <h3>Changed-span candidates ({s.changeCandidates.length})</h3>
    {s.changeCandidates.length > 0 && <ul>{s.changeCandidates.map(m => <li key={m.before}>Original {m.before} → revised {m.after}: {m.span.beforeChanged} / {m.span.afterChanged} changed code points (candidate, not a complete edit script)</li>)}</ul>}
    <h3>Unmatched original pages ({s.unmatchedBefore.length})</h3>
    {s.unmatchedBefore.length > 0 && <ul>{s.unmatchedBefore.map(m => <li key={m.page}>Page {m.page}: {descriptions[m.status]}</li>)}</ul>}
    <h3>Unmatched revised pages ({s.unmatchedAfter.length})</h3>
    {s.unmatchedAfter.length > 0 && <ul>{s.unmatchedAfter.map(m => <li key={m.page}>Page {m.page}: {descriptions[m.status]}</li>)}</ul>}
    <details><summary>What these findings mean</summary><ul>{s.scope.map(line => <li key={line}>{line}</li>)}</ul></details>
  </section>
}
export default function SelectableTextCompareTool({onBack,onExit}:{onBack():void;onExit():void}) {
  const heading = usePanelHeading()
  const [before,setBefore] = useState<File|null>(null), [after,setAfter] = useState<File|null>(null)
  const [running,setRunning] = useState(false), [progress,setProgress] = useState<{done:number;total:number}|null>(null)
  const [message,setMessage] = useState(''), [error,setError] = useState(''), [result,setResult] = useState<Result|null>(null)
  const [include,setInclude] = useState(false), [prepareConsent,setPrepareConsent] = useState(false)
  const [review,setReview] = useState<VerifiedOutput|null>(null), [preparing,setPreparing] = useState(false), [downloadConsent,setDownloadConsent] = useState(false)
  const sourceOwner = useRef<AbortController|null>(null), reviewVersion=useRef(0)
  const [session] = useState(() => new FileSession())
  const original = useRef<HTMLInputElement>(null), revised = useRef<HTMLInputElement>(null), runButton = useRef<HTMLButtonElement>(null)
  const prepareButton = useRef<HTMLButtonElement>(null), cancelButton = useRef<HTMLButtonElement>(null), reviewHeading=useRef<HTMLHeadingElement>(null)
  useEffect(() => { if(running) cancelButton.current?.focus() }, [running])
  useEffect(() => { if(review) reviewHeading.current?.focus() }, [review])
  useEffect(() => {
    const dispose = () => { const task=sourceOwner.current; sourceOwner.current=null; task?.abort(); reviewVersion.current++; session.resetSession() }
    const hide = () => { dispose();setBefore(null);setAfter(null);setResult(null);setReview(null);setRunning(false);setPreparing(false);setInclude(false);setPrepareConsent(false);setDownloadConsent(false);setProgress(null);setError('');setMessage('');if(original.current)original.current.value='';if(revised.current)revised.current.value='' }
    window.addEventListener('pagehide',hide)
    return () => {window.removeEventListener('pagehide',hide);dispose()}
  },[session])
  function clearReview(){ reviewVersion.current++; session.resetSession();setReview(null);setDownloadConsent(false);setPreparing(false) }
  function clearResult(){ const task=sourceOwner.current;sourceOwner.current=null;task?.abort();clearReview();setRunning(false);setProgress(null);setResult(null);setInclude(false);setPrepareConsent(false);setError('') }
  function replace(set:(file:File|null)=>void,file:File|null){clearResult();set(file);setMessage('Source changed; previous findings and report discarded.')}
  function reset(){clearResult();setBefore(null);setAfter(null);if(original.current)original.current.value='';if(revised.current)revised.current.value='';setMessage('Sources and reports cleared.');original.current?.focus()}
  function cancel(){clearResult();setMessage('Comparison cancelled; no report retained.');requestAnimationFrame(()=>runButton.current?.focus())}
  const oversized=[before,after].some(f => f && f.size > TEXT_COMPARE_LIMITS.maxBytes)
  async function run(event:FormEvent){
    event.preventDefault();if(!before||!after||oversized||running)return
    clearResult();const owner=new AbortController();sourceOwner.current=owner;setRunning(true);setMessage('Comparing local selectable text…')
    try{
      const next=await compareSelectableTextPrototype(before,after,owner.signal,(done,total)=>{if(sourceOwner.current===owner)setProgress({done,total})})
      if(sourceOwner.current!==owner||owner.signal.aborted)return
      setResult(next);setMessage('')
    }catch(error){if(sourceOwner.current!==owner)return;setError(error instanceof CancelledError?'Comparison stopped or exceeded an inspection limit. Try smaller PDFs.':'Comparison unavailable. Choose two supported, unlocked PDFs within the limits.');setMessage('');owner.abort();sourceOwner.current=null;setRunning(false);requestAnimationFrame(()=>runButton.current?.focus())}
    finally{if(sourceOwner.current===owner)setRunning(false)}
  }
  async function prepare(){
    const source=sourceOwner.current;if(!source||!result||!prepareConsent||preparing)return
    clearReview();setError('');const version=reviewVersion.current;setPreparing(true)
    try{const output=await result.prepareReport({confirmLocalDownload:true,includeChangedExcerpts:include});if(sourceOwner.current!==source||version!==reviewVersion.current)return;setReview(output);setMessage('Report prepared for review only. No download made.')}
    catch{if(sourceOwner.current===source&&version===reviewVersion.current)setError('The local report could not be prepared.')}
    finally{if(sourceOwner.current===source&&version===reviewVersion.current)setPreparing(false)}
  }
  function download(){if(!review?.verified||!downloadConsent)return;const stored=session.listOutputs()[0]??session.addOutput(review.name,review.mimeType,review.bytes);const a=document.createElement('a');a.href=session.objectUrlFor(stored.id);a.download=stored.name;a.click();setDownloadConsent(false);setMessage('Reviewed local report downloaded.')}
  return <div className="tool-screen" lang="en">
    <header className="tool-header"><h1 className="tool-heading" tabIndex={-1} ref={heading}>Compare PDFs: selectable text</h1><p className="tool-subtitle">Compare extracted character sequences locally, without modifying or uploading either PDF.</p></header>
    <p className="panel-hint">Not a semantic or visual comparison. No OCR, images, annotations, fonts, forms or metadata are compared. Repeats remain ambiguous; different page positions do not prove moves. Hidden text may be extracted. Use visual comparison for appearance.</p>
    <form className="panel" onSubmit={run}>
      <h2 className="panel-title">Choose two PDFs</h2><p>Unlocked PDFs, up to 25 MiB and 40 pages per file. Inspection and report size are also bounded.</p>
      <div className="compare-pdf-grid"><label>Choose original PDF<input ref={original} type="file" accept=".pdf,application/pdf" onChange={e=>replace(setBefore,e.currentTarget.files?.[0]??null)}/></label><label>Choose revised PDF<input ref={revised} type="file" accept=".pdf,application/pdf" onChange={e=>replace(setAfter,e.currentTarget.files?.[0]??null)}/></label></div>
      {oversized&&<p role="alert">Choose smaller PDFs (25 MiB per file).</p>}
      {error&&<p role="alert">{error}</p>}
      <p role="status">{message}</p>
      <div className="panel-actions"><button className="btn-primary" ref={runButton} type="submit" disabled={!before||!after||oversized||running}>Compare selectable text</button>{running&&<button ref={cancelButton} className="btn-ghost" type="button" onClick={cancel}>Cancel</button>}<button className="btn-ghost" type="button" onClick={reset}>Clear files</button><button className="btn-ghost" type="button" onClick={onBack}>Return to visual comparison (clears files)</button><button className="btn-ghost" type="button" onClick={onExit}>All tools</button></div>
      {running&&<><progress aria-label="Selectable-text comparison progress" max={progress?.total||1} value={progress?.done}/><p aria-live="polite">{progress?`Inspected ${progress.done} of ${progress.total} page positions.`:'Opening selected PDFs…'}</p></>}
    </form>
    {result&&<><TextFindings result={result}/><section className="panel text-comparison-report" aria-labelledby="text-report-prepare"><h2 id="text-report-prepare" className="panel-title">Optional local report</h2>
    <p>Summary contains page numbers and character counts, not source filenames or text excerpts. Changed excerpts may reveal confidential or hidden document text. They are excluded by default.</p>
    <label><input type="checkbox" checked={include} onChange={e=>{clearReview();setInclude(e.currentTarget.checked);setMessage('Report options changed; previous review discarded.')}}/> Include bounded changed-text excerpts (may be sensitive)</label>
    <label><input type="checkbox" checked={prepareConsent} onChange={e=>{clearReview();setPrepareConsent(e.currentTarget.checked);setMessage('Report options changed; previous review discarded.')}}/> Prepare a local report for review</label>
    <button ref={prepareButton} className="btn-ghost" type="button" disabled={!prepareConsent||preparing} onClick={()=>void prepare()}>Prepare report</button>
    {review&&<section aria-labelledby="text-report-review"><h3 id="text-report-review" tabIndex={-1} ref={reviewHeading}>Review exact report before downloading</h3><pre tabIndex={0} aria-label="Exact report text" className="text-comparison-preview">{new TextDecoder('utf-8',{fatal:true}).decode(review.bytes)}</pre>
    <label><input type="checkbox" checked={downloadConsent} onChange={e=>setDownloadConsent(e.currentTarget.checked)}/> I reviewed the report and want to download it to this device</label>
    <div className="panel-actions"><button className="btn-primary" type="button" disabled={!downloadConsent} onClick={download}>Download reviewed report</button><button className="btn-ghost" type="button" onClick={()=>{clearReview();setMessage('Report review discarded.');prepareButton.current?.focus()}}>Discard report</button></div></section>}
    </section></>}
  </div>
}
