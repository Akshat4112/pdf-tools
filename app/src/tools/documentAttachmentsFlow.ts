import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument } from '../engines/pdfjs'
import { toolError } from '../registry'
import { sanitizeFileName } from '../security/fileNames'
import { verifyOutput,type VerifiedOutput } from '../outputs/verify'
import { ATTACHMENT_LIMITS } from './documentAttachmentLimits'
export { ATTACHMENT_LIMITS }

export type AttachmentItem={id:string;rawName:string;displayName:string;number:number;textCandidate:boolean}
export type AttachmentListing={pages:number;collection:'reported'|'not-reported'|'unknown';items:AttachmentItem[]}
const unsupported=()=>toolError('E-CONFIG-01','The PDF or embedded attachment is outside this limited inspection or extraction scope. No download prepared.','retry-file')
function checkSource(source:Uint8Array){if(!source.length||source.length>ATTACHMENT_LIMITS.sourceBytes)throw unsupported()}

// Cancelling the owned PDF.js worker can leave an outstanding post-load RPC
// unresolved (MessageHandler.destroy does not settle callback capabilities).
// Bound our await independently; worker teardown is still owned by openDocument.
async function awaitMetadata<T>(operation:()=>Promise<T>,signal:AbortSignal):Promise<T>{
 signal.throwIfAborted()
 let abort!:()=>void
 const cancelled=new Promise<never>((_,reject)=>{abort=()=>reject(signal.reason)})
 signal.addEventListener('abort',abort,{once:true})
 try{return await Promise.race([operation(),cancelled])}
 finally{signal.removeEventListener('abort',abort)}
}

/** Catalog named attachments only; no attachment contents requested. */
export async function listDocumentAttachments(source:Uint8Array,signal:AbortSignal):Promise<AttachmentListing>{
 checkSource(source);signal.throwIfAborted()
 const controller=new AbortController(),abort=()=>controller.abort(),timer=setTimeout(abort,ATTACHMENT_LIMITS.timeoutMs)
 signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()
 let doc:(PDFDocumentProxy & {destroy():Promise<void>})|undefined
 try{
  doc=await openDocument(source,{strict:true,quiet:true,signal:controller.signal,maxBytes:ATTACHMENT_LIMITS.sourceBytes,maxPages:ATTACHMENT_LIMITS.pages}) as unknown as PDFDocumentProxy & {destroy():Promise<void>}
  const metadata=await awaitMetadata(()=>doc!.getMetadata(),controller.signal);controller.signal.throwIfAborted()
  const info=metadata.info as Record<string,unknown>
  if(info.EncryptFilterName!==null)throw unsupported()
  const collection=info.IsCollectionPresent===true?'reported':info.IsCollectionPresent===false?'not-reported':'unknown'
  const attachments=await awaitMetadata(()=>doc!.getAttachments(),controller.signal);controller.signal.throwIfAborted()
  if((attachments?.size??0)>ATTACHMENT_LIMITS.entries)throw unsupported()
  const items:AttachmentItem[]=[]
  for(const [id,meta] of attachments??[]){
   controller.signal.throwIfAborted()
   if(typeof id!=='string'||id.length>512||typeof meta.rawFilename!=='string'||meta.rawFilename.length>512||typeof meta.filename!=='string'||meta.filename.length>512||meta.content!=null)throw unsupported()
   const number=items.length+1,displayName=sanitizeFileName(meta.filename,'unnamed')
   // Type and storage cannot be trusted from a file name; preflight only.
   items.push({id,rawName:meta.rawFilename,displayName,number,textCandidate:collection==='not-reported'&&meta.rawFilename===meta.filename&&/\.txt$/i.test(meta.filename)})
  }
  return {pages:doc.numPages,collection,items}
 }finally{clearTimeout(timer);signal.removeEventListener('abort',abort);await doc?.destroy()}
}
function rawRead(source:Uint8Array,item:AttachmentItem,signal:AbortSignal):Promise<Uint8Array>{
 signal.throwIfAborted()
 if(typeof Worker==='undefined')throw unsupported()
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL('./documentAttachmentRaw.worker.ts',import.meta.url),{type:'module'})
  let done=false
  const stop=(bytes?:Uint8Array)=>{
   if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);worker.terminate()
   if(bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=ATTACHMENT_LIMITS.textBytes&&!signal.aborted)resolve(bytes)
   else reject(unsupported())
  }
  const abort=()=>stop(),timer=setTimeout(abort,ATTACHMENT_LIMITS.timeoutMs)
  signal.addEventListener('abort',abort,{once:true})
  worker.onmessage=({data})=>stop(data?.bytes)
  worker.onerror=()=>stop()
  worker.onmessageerror=()=>stop()
  try{
   if(signal.aborted){stop();return}
   const copy=new Uint8Array(source)
   worker.postMessage({source:copy,id:item.id,rawName:item.rawName},[copy.buffer])
  }catch{stop()}
 })
}
export async function prepareDocumentAttachment(source:Uint8Array,item:AttachmentItem,signal:AbortSignal):Promise<VerifiedOutput>{
 // Fresh bounded list, exact item identity and collection state, no stale selections.
 const list=await listDocumentAttachments(source,signal)
 const current=list.items.find(a=>a.number===item.number&&a.id===item.id&&a.rawName===item.rawName)
 if(!current?.textCandidate||list.collection!=='not-reported')throw unsupported()
 const bytes=await rawRead(source,current,signal);signal.throwIfAborted()
 const result=await verifyOutput({name:'attachment-'+current.number+'.txt',mimeType:'text/plain',bytes})
 signal.throwIfAborted();return result
}
