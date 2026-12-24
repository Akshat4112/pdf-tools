import { useCallback,useEffect,useRef,useState } from 'react'
import {flushSync} from 'react-dom'
import { FileSession } from '../session/fileSession'
import type { DocumentInfo,DocumentInfoInput } from '../tools/documentInfoFlow'
import { ATTACHMENT_LIMITS,listDocumentAttachments,prepareDocumentAttachment,type AttachmentListing,type AttachmentItem } from '../tools/documentAttachmentsFlow'

export default function DocumentAttachmentsPanel({file,inspection}:{file:DocumentInfoInput['file'];inspection:DocumentInfo}){
 const [session]=useState(()=>new FileSession())
 const [listing,setListing]=useState<AttachmentListing|null>(null),[selection,setSelection]=useState<AttachmentItem|null>(null)
 const [download,setDownload]=useState<{name:string;size:number;href:string}|null>(null)
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('Select List catalog attachments to inspect names only.')
 const active=useRef<AbortController|null>(null)
 const enabled=!inspection.locked&&inspection.encryption==='none-reported'&&Boolean(inspection.pageCount&&inspection.pageCount<=ATTACHMENT_LIMITS.pages)&&file.bytes.length<=ATTACHMENT_LIMITS.sourceBytes
 const stop=useCallback(()=>{
  const old=active.current;active.current=null;old?.abort();session.resetSession()
  setBusy(false);setError('');setDownload(null)
 },[session])
 const reset=useCallback(()=>{stop();setListing(null);setSelection(null);setStatus('No attachment data or download prepared.')},[stop])
 useEffect(()=>{
  const onHide=()=>flushSync(reset)
  const onShow=(event:PageTransitionEvent)=>{if(event.persisted)onHide()}
  window.addEventListener('pagehide',onHide);window.addEventListener('pageshow',onShow)
  return()=>{window.removeEventListener('pagehide',onHide);window.removeEventListener('pageshow',onShow);active.current?.abort();active.current=null;session.resetSession()}
 },[session,reset])
 function begin(){
  stop();const controller=new AbortController();active.current=controller;setBusy(true);return controller
 }
 async function list(){
  if(!enabled||busy)return
  const controller=begin();setListing(null);setSelection(null);setStatus('Reading catalog attachment metadata…')
  try{
   const result=await listDocumentAttachments(file.bytes,controller.signal)
   if(active.current!==controller)return
   setListing(result);setStatus('Catalog attachment metadata ready. No attachment content extracted.')
  }catch{if(active.current===controller){setError('The catalog attachment metadata could not be inspected within this scope. No attachment downloaded.');setStatus('Inspection unavailable.')}}
  finally{if(active.current===controller){active.current=null;setBusy(false)}}
 }
 function choose(item:AttachmentItem){stop();setSelection(item);setStatus('Selection changed. Prepare only this attachment if its storage and text can be verified.')}
 async function prepare(){
  if(!enabled||busy||!selection?.textCandidate||listing?.collection!=='not-reported')return
  const item=selection,controller=begin();setStatus('Checking selected attachment storage and bytes…')
  try{
   const result=await prepareDocumentAttachment(file.bytes,item,controller.signal)
   if(active.current!==controller||!result.verified)return
   const stored=session.addOutput(result.name,result.mimeType,result.bytes)
   setDownload({name:stored.name,size:result.actualBytes,href:session.objectUrlFor(stored.id)})
   setStatus('Selected text copy prepared. Download separately if you trust its source.')
  }catch{if(active.current===controller){setError('This attachment cannot be prepared in the supported uncompressed UTF-8 text subset. No download prepared.');setStatus('Preparation unavailable.')}}
  finally{if(active.current===controller){active.current=null;setBusy(false)}}
 }
 return <section className="panel" aria-label="Embedded PDF attachments">
  <h2 className="panel-title">Embedded PDF attachments</h2>
  <p className="panel-hint">Read catalog-named attachment metadata only. Page attachments and associated-file-only entries may not be listed. Document-supplied names are shown as safe basenames, not trusted file types. A portfolio is a collection of separate files, not merged PDF pages.</p>
  <p className="panel-hint">Only a simple uncompressed embedded UTF-8 .txt file (up to 256 KiB) can be prepared as a separate numbered text download. Compressed, unknown, external, binary, encrypted and portfolio attachments cannot be extracted here. No attachment is opened, executed or sent elsewhere; text verification does not establish that it is safe to open. Adding/removing attachments is unsupported. The original stays unchanged.</p>
  {!enabled?<p role="status">A readable unencrypted PDF up to 5 MiB and 100 pages is required.</p>:<>
   <div className="panel-actions"><button className="btn-primary" disabled={busy} onClick={()=>void list()}>List catalog attachments</button>
    {busy?<button className="btn-ghost" onClick={reset}>Cancel attachment inspection</button>:null}
    <button className="btn-ghost" onClick={reset}>Clear attachments</button>
   </div>
   <p role="status">{status}</p>
   {error?<p role="alert">{error}</p>:null}
   {listing?<div>
    <p>{listing.pages} PDF page{listing.pages===1?'':'s'} · {listing.collection==='reported'?'Portfolio collection reported — extraction unavailable':listing.collection==='not-reported'?'No portfolio collection reported':'Portfolio status unknown — extraction unavailable'}</p>
    <p>{listing.items.length} catalog-named attachment{listing.items.length===1?'':'s'} reported. Not a complete attachment or security inventory.</p>
    {listing.items.length?<fieldset disabled={busy}><legend>Choose an attachment to check</legend>
     {listing.items.map(item=><p key={item.number}><label><input type="radio" name="document-attachment" checked={selection?.number===item.number} disabled={!item.textCandidate} onChange={()=>choose(item)}/> {item.number}. {item.displayName} · {item.textCandidate?'Text candidate; storage not yet verified':'Extraction unsupported'}</label></p>)}
    </fieldset>:null}
    <div className="panel-actions"><button className="btn-primary" disabled={busy||!selection?.textCandidate} onClick={()=>void prepare()}>Prepare selected text copy</button></div>
    {download?<p><a className="btn-primary" href={download.href} download={download.name}>Download {download.name} ({download.size} bytes)</a></p>:null}
   </div>:null}
  </>}
 </section>
}
