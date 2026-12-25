import { useEffect, useId, useRef, useState } from 'react'
import type { JobProgress } from '../jobs/orchestrator'
import type { ToolError } from '../registry'
import { FileSession } from '../session/fileSession'
import type { DocumentInfo, DocumentInfoInput } from '../tools/documentInfoFlow'
import { startDocumentInventory, type InventoryResult, type Embedding } from '../tools/documentInventoryFlow'
import { ProcessingPanel } from './ToolScreens'

const EMBEDDING:Record<Embedding,string>={
  'font-stream-declared':'Font stream declared', 'no-font-stream-declared':'No font stream declared',
  partial:'Mixed font-stream declarations', 'type3-glyph-programs':'Type 3 glyph programs (not a font file)', unknown:'Unknown',
}
const pageStatus={ 'scanned-declarations':'Scanned supported declarations', partial:'Partial findings', 'not-inspected':'Not inspected' }
function objectLabel(item:{id:number;objectRef?:string}){return `Object ${item.id}${item.objectRef?` (${item.objectRef})`:' (direct object)'}`}
function ItemList({ title, items, total }: { title:string; items:Array<{id:number;label:string}>; total:number }) {
  return <details><summary>{title} ({total})</summary>{items.length?<ul>{items.map(item=><li key={item.id}>{item.label}</li>)}</ul>:<p className="panel-hint">No supported declarations reported.</p>}{total>items.length?<p className="panel-hint">Showing the first {items.length}; the report includes all bounded findings.</p>:null}</details>
}
export function DocumentInventoryPanel({file,inspection}:{file:DocumentInfoInput['file'];inspection:DocumentInfo}){
  const id=useId(),[session]=useState(()=>new FileSession())
  const [working,setWorking]=useState(false),[progress,setProgress]=useState<JobProgress>({fraction:0}),[result,setResult]=useState<InventoryResult|null>(null),[error,setError]=useState<ToolError|null>(null),[page,setPage]=useState(1)
  const active=useRef<ReturnType<typeof startDocumentInventory>|null>(null)
  const enabled=!inspection.locked&&inspection.encryption==='none-reported'&&Boolean(inspection.pageCount)
  useEffect(()=>()=>{const job=active.current;active.current=null;job?.cancel();session.resetSession()},[session])
  function clear(){const job=active.current;active.current=null;job?.cancel();session.resetSession();setWorking(false);setProgress({fraction:0});setResult(null);setError(null);setPage(1)}
  function inspect(){if(!enabled||working)return;clear();const job=startDocumentInventory({file:{displayName:file.displayName,bytes:file.bytes}},{onProgress:value=>{if(active.current===job)setProgress(value)}});active.current=job;setWorking(true);void job.completion.then(()=>{if(active.current!==job)return;setWorking(false);setResult(job.result??null);setError(job.error??null)})}
  function download(){if(!result?.output.verified)return;const output=result.output;const stored=session.listOutputs()[0]??session.addOutput(output.name,output.mimeType,output.bytes);const a=document.createElement('a');a.href=session.objectUrlFor(stored.id);a.download=stored.name;a.click()}
  const report=result?.report,current=report?.pages[page-1]
  return <section className="panel" aria-label="PDF font and object inventory">
    <h2 className="panel-title">PDF font and object inventory</h2>
    <p className="panel-hint">Review supported resource declarations, annotation types, and optional-content groups per page. This is a read-only structural inventory, not a font-validity check, full preflight, security certificate or metadata removal tool. No source bytes, page text, names, document-supplied strings, URLs or attachment contents are exported.</p>
    {enabled?<div className="panel-actions"><button className="btn-primary" disabled={working} onClick={inspect}>Inspect PDF objects</button>{result?<button className="btn-ghost" onClick={clear}>Clear object inventory</button>:null}</div>:<p className="panel-hint">A readable, unencrypted PDF is required for object inventory; limited inspection does not imply support.</p>}
    {working?<ProcessingPanel label="Inspecting PDF object declarations" progress={progress} onCancel={clear}/>:null}
    {error?<p role="alert">{error.message}</p>:null}
    {report&&current?<>
      <p role="status">{report.partial?'Partial object inventory':'Supported declaration inventory ready'} · PDF {report.version} · {report.pageCount} pages.</p>
      <p className="panel-hint">Distinct objects found: {report.fonts.length} fonts, {report.images.length} images, {report.annotations.length} annotations, {report.layers.length} optional-content groups. Counts are of declarations, not proof of actual use.</p>
      <details><summary>Document object indicators</summary><dl className="document-info-list">{report.documentObjects.map(entry=><div key={entry.kind}><dt>{entry.kind}</dt><dd>{entry.presence}</dd></div>)}</dl></details>
      <div className="overlay-settings"><label htmlFor={`${id}-page`}>Inventory page<select id={`${id}-page`} value={page} onChange={event=>setPage(Number(event.target.value))}>{report.pages.map(value=><option key={value.page} value={value.page}>Page {value.page}</option>)}</select></label></div>
      <h3>Page {current.page} · {pageStatus[current.status]}</h3>
      {current.status==='not-inspected'?<p>Inspection limit reached. No counts are known for this page.</p>:<>
        <ItemList title="Fonts" total={current.fonts.length} items={report.fonts.filter(item=>current.fonts.includes(item.id)).slice(0,100).map(item=>({id:item.id,label:`${objectLabel(item)} · ${item.subtype} · ${EMBEDDING[item.embedding]}`}))}/>
        <ItemList title="Image XObjects" total={current.images.length} items={report.images.filter(item=>current.images.includes(item.id)).slice(0,100).map(item=>({id:item.id,label:`${objectLabel(item)} · ${item.width??'unknown'} × ${item.height??'unknown'} px · filters: ${item.filters.join(', ')||'none declared'} · mask: ${item.masking}`}))}/>
        <ItemList title="Annotations" total={current.annotations.length} items={report.annotations.filter(item=>current.annotations.includes(item.id)).slice(0,100).map(item=>({id:item.id,label:`${objectLabel(item)} · ${item.subtype}`}))}/>
        <ItemList title="Optional-content groups" total={current.layers.length} items={report.layers.filter(item=>current.layers.includes(item.id)).slice(0,100).map(item=>({id:item.id,label:`${objectLabel(item)} · ${item.registered?'registered in catalog':'catalog registration unknown'}`}))}/>
        <details><summary>Other declared page resources</summary><ul><li>Form XObjects: {current.forms}</li>{Object.entries(current.otherResources).map(([name,value])=><li key={name}>{name} entries: {value}</li>)}</ul></details>
      </>}
      {current.warnings.map(value=><p role="note" key={value}>{value}</p>)}
      <details><summary>Scope and unknowns</summary><ul>{report.warnings.map(value=><li key={value}>{value}</li>)}</ul></details>
      <p className="panel-hint">The downloadable report is plain text in structured JSON format. It contains technical object findings, including partial/unknown results, not the PDF or its document-supplied names. Review findings before sharing.</p>
      <div className="panel-actions"><button className="btn-primary" onClick={download}>Download object inventory (.txt)</button></div>
    </>:null}
  </section>
}
