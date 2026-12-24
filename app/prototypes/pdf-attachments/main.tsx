import {useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {attachmentFixture,type FixtureRole} from './fixture'
import {attachmentErrorMessage,listAttachments,extractSelected,type Listing} from './attachments'
import type {VerifiedOutput} from '../../src/outputs/verify'

function App(){
 const [role,setRole]=useState<FixtureRole>('attached'),[list,setList]=useState<Listing|null>(null),[selection,setSelection]=useState('')
 const [output,setOutput]=useState<VerifiedOutput|null>(null),[link,setLink]=useState<{output:VerifiedOutput;href:string}|null>(null)
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('Choose a built-in synthetic specimen.')
 const generation=useRef(0),job=useRef<AbortController|null>(null)
 function invalidate(){generation.current++;job.current?.abort();job.current=null;setBusy(false);setError('');setOutput(null)}
 function reset(){invalidate();setRole('attached');setList(null);setSelection('');setStatus('Choose a built-in synthetic specimen.')}
 function cancel(){invalidate();setList(null);setSelection('');setStatus('Cancelled. No output prepared.')}
 function changeRole(next:FixtureRole){invalidate();setRole(next);setList(null);setSelection('');setStatus('Specimen changed. Inspect again.')}
 function choose(name:string){invalidate();setSelection(name);setStatus('Selection changed. Verify this inert text before downloading.')}
 useEffect(()=>{window.addEventListener('pagehide',reset);return()=>{window.removeEventListener('pagehide',reset);generation.current++;job.current?.abort()}},[])
 useEffect(()=>{
  if(!output?.verified){setLink(null);return}
  const href=URL.createObjectURL(new Blob([new Uint8Array(output.bytes)],{type:'text/plain'}));setLink({output,href})
  return()=>URL.revokeObjectURL(href)
 },[output])
 async function inspect(){
  invalidate();setList(null);setSelection('');const epoch=generation.current,controller=new AbortController();job.current=controller;setBusy(true);setStatus('Checking synthetic attachment metadata…')
  try{
   const result=await listAttachments(role,attachmentFixture(role),controller.signal)
   if(epoch===generation.current){setList(result);setStatus('Synthetic metadata checked. No attachment content has been extracted.')}
  }catch(e){if(epoch===generation.current&&!controller.signal.aborted){setError(attachmentErrorMessage(e));setStatus('No result prepared. Retry or reset.')}}
  finally{if(epoch===generation.current)setBusy(false)}
 }
 async function verifySelected(){
  if(!list||!selection||list.role!==role)return
  invalidate();const epoch=generation.current,controller=new AbortController();job.current=controller;setBusy(true);setStatus('Verifying selected inert text bytes…')
  try{
   const result=await extractSelected(role,attachmentFixture(role),selection,controller.signal)
   if(epoch===generation.current){setOutput(result);setStatus('Selected text verified. Download is optional.')}
  }catch(e){if(epoch===generation.current&&!controller.signal.aborted){setError(attachmentErrorMessage(e));setStatus('No output prepared. Retry or reset.')}}
  finally{if(epoch===generation.current)setBusy(false)}
 }
 return <main>
  <h1>Embedded text attachments</h1>
  <p><strong>Local-only synthetic verification candidate, not published.</strong> Only the exact built-in project-owned ordinary PDFs are admitted before parsing. No user file selection, portfolios, external file specifications, executable attachments, add/remove or PDF rewrite. No automatic opening, upload or persistent storage. Results establish only the fixed synthetic specimen behavior.</p>
  <label>Built-in specimen <select value={role} onChange={e=>changeRole(e.target.value as FixtureRole)}><option value="attached">Ordinary two pages with embedded synthetic text</option><option value="pages">Ordinary two pages without attachments</option></select></label>
  <button disabled={busy} onClick={()=>void inspect()}>Inspect synthetic metadata</button>
  {busy&&<button onClick={cancel}>Cancel</button>}
  <button onClick={reset}>Start over</button>
  <p role="status">{status}</p>
  {error&&<p role="alert">{error}</p>}
  {list&&<section aria-label="Synthetic attachment metadata"><h2>Ordinary PDF: {list.pageCount} pages</h2>
   {list.items.length?<><p>{list.items.length} embedded text attachments, not additional PDF pages. Declared names, sizes and MIME types checked; names and page count compared with a second reader.</p>
     <fieldset disabled={busy}><legend>Select exactly one attachment</legend>
     {list.items.map(item=><label key={item.name} className="choice"><input type="radio" name="attachment" checked={selection===item.name} onChange={()=>choose(item.name)}/>{item.name} · {item.size} bytes · {item.mimeType}</label>)}
     </fieldset>
     <button disabled={busy||!selection} onClick={()=>void verifySelected()}>Verify selected text</button>
     {output?.verified&&link?.output===output&&<p><a download={output.name} href={link.href}>Download selected text ({output.actualBytes} bytes)</a></p>}
    </>:<p>No embedded attachments in this ordinary pages-only specimen. This is not a portfolio classification tool.</p>}
  </section>}
 </main>
}
createRoot(document.getElementById('root')!).render(<App/>)
