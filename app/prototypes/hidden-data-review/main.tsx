import {useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {hiddenFixture,type FixtureRole} from './fixture'
import {inspectHidden,makeReviewPlan,inventoryErrorMessage,type Inspection,type ReviewPlan} from './inventory'

function App(){
 const [role,setRole]=useState<FixtureRole>('attachment'),[report,setReport]=useState<Inspection|null>(null),[selection,setSelection]=useState<string[]>([]),[plan,setPlan]=useState<ReviewPlan|null>(null)
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('Choose a built-in ordinary synthetic specimen.')
 const generation=useRef(0),job=useRef<AbortController|null>(null)
 function clear(){generation.current++;job.current?.abort();job.current=null;setBusy(false);setError('');setReport(null);setSelection([]);setPlan(null)}
 function reset(){clear();setRole('attachment');setStatus('Choose a built-in ordinary synthetic specimen.')}
 function cancel(){clear();setStatus('Cancelled. No review prepared.')}
 function changeRole(next:FixtureRole){clear();setRole(next);setStatus('Specimen changed. Inspect again.')}
 useEffect(()=>{window.addEventListener('pagehide',reset);return()=>{window.removeEventListener('pagehide',reset);generation.current++;job.current?.abort()}},[])
 async function inspect(){
  clear();const epoch=generation.current,controller=new AbortController();job.current=controller;setBusy(true);setStatus('Inspecting fixed synthetic declarations…')
  try{const next=await inspectHidden(role,hiddenFixture(role),controller.signal);if(epoch===generation.current){setReport(next);setStatus('Supported declarations reviewed. No data removed.')}}catch(e){if(epoch===generation.current&&!controller.signal.aborted){setError(inventoryErrorMessage(e));setStatus('No review prepared. Reset or retry.')}}finally{if(epoch===generation.current)setBusy(false)}
 }
 function choose(id:string,on:boolean){setPlan(null);setError('');setSelection(old=>on?[...old,id]:old.filter(x=>x!==id));setStatus('Selection changed. Review the selected and kept plan again.')}
 function review(){
  if(!report)return
  setPlan(null)
  try{setPlan(makeReviewPlan(report,selection,true));setStatus('Review-only plan ready. Original unchanged; no output prepared.')}catch(e){setError(inventoryErrorMessage(e))}
 }
 return <main>
  <h1>Synthetic hidden-data review</h1>
  <p><strong>Local-only verification candidate, not published.</strong> Only the exact built-in project-owned ordinary fixtures are admitted before parsing. This is a bounded declaration inventory and hypothetical selected/kept review only; no user files, removal, rewriting, extraction, document actions, link opening, download, upload or persistent storage. It does not certify sanitation or hidden-data absence.</p>
  <label>Built-in specimen <select value={role} onChange={e=>changeRole(e.target.value as FixtureRole)}><option value="attachment">Ordinary page with Info and inert text attachment declaration</option><option value="metadata">Ordinary page with Info only</option></select></label>
  <button disabled={busy} onClick={()=>void inspect()}>Inspect synthetic declarations</button>
  {busy&&<button onClick={cancel}>Cancel</button>}
  <button onClick={reset}>Start over</button>
  <p role="status">{status}</p>
  {error&&<p role="alert">{error}</p>}
  {report&&<section aria-label="Observed synthetic declarations"><h2>Ordinary PDF: {report.pageCount} page</h2>
   <p data-testid="attachment-status">{report.attachmentDeclaration==='declared'?'Embedded attachment declaration observed; payload not inspected.':'No attachment declaration in this exact fixed catalog. This does not establish hidden-data absence.'}</p>
   <p>Only current Info title, author, subject and the fixed inert attachment declaration are assessed. The subject contains a plain demo label, not a link declaration or link target; it is displayed as inert text.</p>
   <fieldset><legend>Select findings for hypothetical future review; unchecked findings are kept</legend>
   {report.findings.map(f=><label key={f.id} data-finding-id={f.id}><input type="checkbox" checked={selection.includes(f.id)} onChange={e=>choose(f.id,e.target.checked)}/><span data-finding-label>{f.label}</span>: <span data-finding-value>{f.value}</span></label>)}
   </fieldset>
   <h3>Unassessed or unknown; not eligible for selection</h3>
   <ul data-testid="unassessed">{report.unassessed.map(kind=><li key={kind}>{kind}</li>)}</ul>
   <button onClick={review}>Review selected and kept plan (no removal)</button>
  </section>}
  {plan&&<section aria-label="Review-only plan"><h2>Review-only plan</h2>
   <p>No removal, changes, rewritten PDF, export or download. Original bytes remain unchanged.</p>
   <h3>Selected for hypothetical future review ({plan.selected.length})</h3>
   <ul data-testid="selected-plan">{plan.selected.map(f=><li key={f.id} data-plan-id={f.id}>{f.label}</li>)}</ul>
   <h3>Kept ({plan.kept.length})</h3>
   <ul data-testid="kept-plan">{plan.kept.map(f=><li key={f.id} data-plan-id={f.id}>{f.label}</li>)}</ul>
   <p>Unassessed classes remain unknown; this plan is not a sanitation report.</p>
  </section>}
 </main>
}
createRoot(document.getElementById('root')!).render(<App/>)
