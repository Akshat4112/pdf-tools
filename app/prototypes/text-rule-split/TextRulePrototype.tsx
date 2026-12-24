import {useEffect,useRef,useState,type ChangeEvent} from 'react'
import {startTextRule,type TextRuleResult} from '../../src/tools/textRuleFlow'
import {textRuleDefaults,TEXT_RULE_LIMITS,type TextRuleOptions,type TextRulePlan} from '../../src/tools/textRulePlan'
import {FileSession} from '../../src/session/fileSession'
import {sanitizeFileName} from '../../src/security/fileNames'

interface InputFile {displayName:string;bytes:Uint8Array}
const statusName={match:'Matched',missing:'Missing marker',ambiguous:'Ambiguous identifiers',invalid:'Invalid marker occurrence','ocr-needed':'No selectable text — OCR needed'} as const
export default function TextRulePrototype(){
  const [file,setFile]=useState<InputFile|null>(null),[options,setOptions]=useState(textRuleDefaults),[review,setReview]=useState<TextRulePlan|null>(null),[result,setResult]=useState<TextRuleResult|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('Choose a static PDF.')
  const [session]=useState(()=>new FileSession()),generation=useRef(0),picker=useRef<HTMLInputElement>(null),job=useRef<ReturnType<typeof startTextRule>|null>(null)
  useEffect(()=>()=>{generation.current++;job.current?.cancel();session.resetSession()},[session])
  function invalidate(){const old=job.current;job.current=null;old?.cancel();session.resetSession();setReview(null);setResult(null);setBusy(false);setError('')}
  function reset(){generation.current++;invalidate();setFile(null);setOptions(textRuleDefaults());setStatus('Choose a static PDF.');if(picker.current)picker.current.value=''}
  async function select(event:ChangeEvent<HTMLInputElement>){
    const chosen=event.target.files?.[0];generation.current++;const epoch=generation.current;invalidate();setFile(null);if(picker.current)picker.current.value=''
    if(!chosen){setStatus('Choose a static PDF.');return}
    if(chosen.size>TEXT_RULE_LIMITS.bytes){setError('Choose a PDF under 50 MiB.');return}
    try{const item={displayName:sanitizeFileName(chosen.name),bytes:new Uint8Array(await chosen.arrayBuffer())};if(generation.current!==epoch)return;setFile(item);setStatus('Source selected. Review a literal text rule.')}
    catch{if(generation.current===epoch)setError('The selected file could not be read.')}
  }
  function change(patch:Partial<TextRuleOptions>){invalidate();setOptions(prev=>({...prev,...patch}));setStatus('Settings changed. Review the current rule.')}
  function run(reviewOnly:boolean){
    if(!file||busy||(!reviewOnly&&!review?.ready))return
    const old=job.current;job.current=null;old?.cancel();session.resetSession();setResult(null);if(reviewOnly)setReview(null);setError('');setBusy(true);setStatus(reviewOnly?'Reviewing selectable page text locally…':'Preparing reviewed copies…')
    const next=startTextRule({file,options,reviewOnly,reviewedPlan:reviewOnly?undefined:review??undefined},{onProgress:p=>{if(job.current===next)setStatus(p.detail??'Working locally…')}})
    job.current=next;session.jobs.track(next)
    void next.completion.then(()=>{if(job.current!==next)return;setBusy(false);setError(next.error?.message??'');if(next.result){setReview(next.result.plan);setResult(next.result.output?next.result:null);setStatus(next.result.output?'Verified output ready.':next.result.plan.ready?'Review ready. No files have been generated.':'Review has blocking items. No files generated.')}else setStatus(next.state==='cancelled'?'Cancelled. No output prepared.':'No output prepared.')})
  }
  function download(){if(!result?.output?.verified)return;const out=result.output,stored=session.listOutputs()[0]??session.addOutput(out.name,out.mimeType,out.bytes);const a=document.createElement('a');a.href=session.objectUrlFor(stored.id);a.download=stored.name;a.click()}
  return <><header><p><strong>Local-only verification candidate · not published in the tool catalog</strong></p><h1>Split or rename by text rule</h1><p>Choose an unsigned ordinary static PDF. Only selectable text is inspected in the browser. OCR is not provided. The preview shows extracted identifiers and page boundaries locally, not full source text; no text report is exported. Separate PDFs can retain shared resources and hidden data; this is not redaction, confidential isolation, full fidelity or exhaustive format certification.</p></header>
    <section><label>Choose a static PDF<input ref={picker} type="file" accept=".pdf,application/pdf" onChange={event=>void select(event)}/></label>
      {file?<p>Selected: {file.displayName}</p>:null}
      <div className="actions"><button type="button" onClick={reset}>Start over</button>{busy?<button type="button" onClick={()=>job.current?.cancel()}>Cancel</button>:null}</div>
      <p role="status">{status}</p>{error?<p role="alert" className="warning">{error}</p>:null}
    </section>
    {file?<section><h2>Literal rule</h2><fieldset disabled={busy}><div className="settings"><label>Operation<select aria-label="Operation" value={options.mode} onChange={e=>change({mode:e.target.value as TextRuleOptions['mode']})}><option value="split">Split into named sections</option><option value="rename">Rename one unchanged copy</option></select></label>
      <label>Literal marker<input value={options.marker} maxLength={TEXT_RULE_LIMITS.marker} onChange={e=>change({marker:e.target.value})}/></label></div>
      <p>A case-sensitive literal marker followed on the same extracted line by one identifier (1–48 letters, digits, dots, underscores or hyphens, including at least one letter/digit). Example: Invoice: ABC-123. Repeated identical identifiers on one page count as one match; distinct values are ambiguous. This is not a regular-expression language.</p>
      {options.mode==='split'?<><label className="field"><input type="checkbox" checked={options.continuation} onChange={e=>change({continuation:e.target.checked})}/>Allow unmatched selectable-text pages to continue the previous matched section</label><label className="field"><input type="checkbox" checked={options.ordinalNames} onChange={e=>change({ordinalNames:e.target.checked})}/>Add ordinal filename prefixes to resolve sanitized-name collisions</label><p>Consecutive pages with the same identifier belong to one section. Missing first page, ambiguous/invalid matches and pages without selectable text block output. Limit 40 parts and 50 MiB combined output.</p></>:<p>Rename requires exactly one distinct identifier across the entire PDF. Unmatched selectable-text pages are allowed; ambiguous/invalid matches or pages without selectable text block output. The downloaded PDF is an unchanged byte copy.</p>}
      <button type="button" onClick={()=>run(true)}>Review text rule</button></fieldset></section>:null}
    {review?<section aria-label="Text rule preview"><h2>Review page matches and filenames</h2>
      <ol aria-label="Page matches">{review.pages.map(page=><li data-testid="page-match" key={page.page}><strong>Page {page.page}</strong> · {statusName[page.status]}{page.matches.length?<span> · {page.matches.join(', ')}</span>:null}{page.status==='missing'&&page.assignment?<span> · Continues {page.assignment}</span>:null}</li>)}</ol>
      <h3>Proposed output boundaries and sanitized names</h3>
      {review.parts.length?<ol aria-label="Proposed files">{review.parts.map((part,i)=><li data-testid="planned-file" key={i}>Pages {part.start}–{part.end} · {part.reference} · <strong>{part.name}</strong>{part.collision?<span className="warning"> · Original sanitized names collide{options.ordinalNames?' (ordinal prefixes selected)':''}</span>:null}</li>)}</ol>:<p>No unambiguous output boundaries yet.</p>}
      <p>Collisions are checked only among this reviewed batch's sanitized filenames (case-insensitive), not your disk or other documents. The browser controls download destination and conflict handling. Identifiers appear in the downloaded filenames by design; check names before sharing.</p>
      {review.blocking.length?<ul role="alert" className="warning">{review.blocking.map(message=><li key={message}>{message}</li>)}</ul>:null}
      <div className="actions"><button disabled={busy||!review.ready} onClick={()=>run(false)}>Create verified {review.mode==='split'?'ZIP':'PDF copy'}</button>{result?.output?<button onClick={download}>Download {review.mode==='split'?'ZIP':'PDF copy'}</button>:null}</div>
    </section>:null}
  </>
}
