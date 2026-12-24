import { StrictMode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { extractSimplePages } from '../../prototypes/pdf-docx/extract'
import { DOCX_LIMITS, DOCX_MIME, ReconstructionError, checkAbort } from '../../prototypes/pdf-docx/policy'
import { verifyDocx } from '../../prototypes/pdf-docx/verify'
import { readableOutputStem, sanitizeFileName } from '../../src/security/fileNames'
import './candidate.css'

type Running = { abort:AbortController; worker?:Worker; timer?:number }
type Result = { name:string; url:string; sourcePages:number; paragraphs:number; bytes:number }
function dispose(job:Running) {
  window.clearTimeout(job.timer);job.abort.abort();job.worker?.terminate()
}
function serialize(pages:string[][],job:Running):Promise<Uint8Array> {
  checkAbort(job.abort.signal)
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./serializeWorker.ts',import.meta.url),{type:'module'})
    job.worker=worker
    const finish=(error?:Error,bytes?:Uint8Array)=>{
      job.abort.signal.removeEventListener('abort',cancel)
      worker.terminate();job.worker=undefined
      if(error) reject(error);else resolve(bytes!)
    }
    const cancel=()=>finish(new ReconstructionError('Conversion cancelled.'))
    job.abort.signal.addEventListener('abort',cancel,{once:true})
    worker.onerror=event=>{event.preventDefault();finish(new ReconstructionError('The editable document could not be generated.'))}
    worker.onmessageerror=()=>finish(new ReconstructionError('The editable document could not be read.'))
    worker.onmessage=({data}:MessageEvent<{ok:true;bytes:Uint8Array}|{ok:false}>)=>{
      if(!data.ok||!(data.bytes instanceof Uint8Array)) finish(new ReconstructionError('The editable document could not be generated.'))
      else finish(undefined,data.bytes)
    }
    try{worker.postMessage(pages)}catch{finish(new ReconstructionError('The editable document could not be generated.'))}
  })
}
export function Candidate() {
  const [file,setFile]=useState<File>()
  const [busy,setBusy]=useState(false)
  const [status,setStatus]=useState('')
  const [error,setError]=useState('')
  const [result,setResult]=useState<Result>()
  const current=useRef<Running>(undefined),url=useRef<string>(undefined)
  const create=useRef<HTMLButtonElement>(null),cancel=useRef<HTMLButtonElement>(null),heading=useRef<HTMLHeadingElement>(null)
  const retryFocus=useRef(false)
  const clear=()=>{if(url.current)URL.revokeObjectURL(url.current);url.current=undefined;setResult(undefined)}
  useEffect(()=>()=>{if(current.current)dispose(current.current);if(url.current)URL.revokeObjectURL(url.current)},[])
  useLayoutEffect(()=>{
    if(busy)cancel.current?.focus()
    else if(result)heading.current?.focus()
    else if(retryFocus.current){retryFocus.current=false;create.current?.focus()}
  },[busy,result,error])
  const stop=(job:Running)=>{if(current.current!==job)return false;current.current=undefined;dispose(job);setBusy(false);return true}
  const fail=(job:Running,message:string)=>{if(current.current!==job)return;retryFocus.current=true;if(stop(job)){setStatus('');setError(message)}}
  const run=async()=>{
    if(!file||current.current)return
    retryFocus.current=false;clear();setError('');setStatus('Reading PDF locally.');setBusy(true)
    const job:Running={abort:new AbortController()};current.current=job
    job.timer=window.setTimeout(()=>fail(job,'Conversion timed out. Try a smaller, simple text PDF.'),DOCX_LIMITS.timeoutMs)
    try {
      // Parser uses the repository's existing independently owned, cancellable
      // PDF.js worker, with input bytes, no document-supplied network location.
      const bytes=new Uint8Array(await file.arrayBuffer());checkAbort(job.abort.signal)
      const pages=await extractSimplePages(bytes,job.abort.signal,(done,total)=>{if(current.current===job)setStatus(`Reading page ${done} of ${total}.`)})
      checkAbort(job.abort.signal);setStatus('Creating an editable Word document.')
      const output=await serialize(pages,job);checkAbort(job.abort.signal)
      setStatus('Independently reopening and checking the Word document.')
      const verified=await verifyDocx(output,pages,job.abort.signal);checkAbort(job.abort.signal)
      if(current.current!==job)return
      const nextUrl=URL.createObjectURL(new Blob([new Uint8Array(output)],{type:DOCX_MIME}))
      if(!stop(job)){URL.revokeObjectURL(nextUrl);return}
      url.current=nextUrl;setResult({name:sanitizeFileName(readableOutputStem(file.name)+'.docx'),url:nextUrl,...verified})
      setStatus('Editable text document verified and ready to download.')
    } catch (reason) {
      const message=reason instanceof ReconstructionError?reason.message:'This PDF could not be reconstructed. It may be protected, damaged or outside the supported limits.'
      fail(job,message)
    }
  }
  return <main className="docx-candidate">
    <p className="eyebrow">PDF TOOLS · LOCAL RELEASE CANDIDATE</p><h1>PDF to DOCX (text reconstruction)</h1>
    <p>This candidate reconstructs a new editable text document from simple, left-aligned, one-column selectable PDF text. It does <strong>not</strong> preserve original layout, typography, images, tables or form structure. It does not perform OCR. Complex pages are refused rather than silently omitted. Word may repaginate the result.</p>
    <p>Use a PDF up to 2 MiB and 20 pages, with supported simple Latin letters and punctuation. This is not a public release. File bytes stay in this browser.</p>
    <form onSubmit={event=>{event.preventDefault();void run()}}>
      <label htmlFor="source-pdf">Choose a PDF file</label>
      <input id="source-pdf" type="file" accept=".pdf,application/pdf" disabled={busy} onChange={event=>{
        const next=event.target.files?.[0];if(!next)return
        clear();setError('');setStatus('');setFile(undefined)
        if(!next.name.toLowerCase().endsWith('.pdf')||!next.size||next.size>DOCX_LIMITS.bytes){event.target.value='';setError('Choose a non-empty PDF of at most 2 MiB.');return}
        setFile(next);setStatus('File selected. Create the editable text document.')
      }}/>
      {file&&<p className="selected">Selected: {file.name}</p>}
      <div className="actions"><button type="submit" ref={create} disabled={!file||busy}>Create DOCX</button>
      {busy&&<button type="button" ref={cancel} onClick={()=>{const job=current.current;if(job){retryFocus.current=true;if(stop(job))setStatus('Conversion cancelled. Your selected PDF is still available.')}}}>Cancel conversion</button>}</div>
    </form>
    <p role="status" aria-atomic="true">{status}</p><p role="alert" aria-atomic="true">{error}</p>
    {result&&<section aria-labelledby="result-heading"><h2 id="result-heading" ref={heading} tabIndex={-1}>Verified editable DOCX</h2>
      <p>{result.name} · {result.paragraphs} text paragraphs · {result.sourcePages} source pages reconstructed · {result.bytes.toLocaleString('en')} bytes</p>
      <p>Original layout and fonts are not retained. The target editor may wrap text or change pagination.</p>
      <a href={result.url} download={result.name} tabIndex={0}>Download DOCX</a></section>}
  </main>
}
createRoot(document.getElementById('root')!).render(<StrictMode><Candidate/></StrictMode>)
