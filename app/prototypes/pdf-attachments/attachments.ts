import {PDFArray,PDFDict,PDFDocument,PDFHexString,PDFName,PDFNumber,PDFRawStream,PDFString,type PDFObject} from 'pdf-lib'
import type {PDFDocumentProxy} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {openDocument} from '../../src/engines/pdfjs'
import {verifyOutput} from '../../src/outputs/verify'
import {toolError,type ToolError} from '../../src/registry'
import {approved,expectedAttachments,type FixtureRole} from './fixture'

type Value=(typeof expectedAttachments)[number]
export type AttachmentItem={name:Value['name'];size:number;mimeType:'text/plain'}
export type Listing={role:FixtureRole;pageCount:number;items:AttachmentItem[]}
const N=PDFName.of
const errors=new WeakSet<Error>()
function failure(code:ToolError['code'],message:string,recovery:ToolError['recovery']){
  const error=toolError(code,message,recovery);errors.add(error);return error
}
const unsupported=()=>failure('E-CONFIG-01','Only the built-in ordinary synthetic fixture for this role is supported.','retry-job')
const inconsistent=()=>failure('E-OUT-01','Synthetic attachment metadata or output did not verify. No download prepared.','retry-job')
export function attachmentErrorMessage(error:unknown){return error instanceof Error&&errors.has(error)?error.message:'Synthetic attachment check could not complete. Reset or retry.'}
const sha256=async(bytes:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes))),b=>b.toString(16).padStart(2,'0')).join('')
async function admitted(role:FixtureRole,source:Uint8Array,signal:AbortSignal){
  signal.throwIfAborted()
  if(!Object.hasOwn(approved,role)||source.length!==approved[role].length)throw unsupported()
  const bytes=new Uint8Array(source)
  if(await sha256(bytes)!==approved[role].sha256)throw unsupported()
  signal.throwIfAborted()
  return bytes
}
const allowedKeys=(dict:PDFDict,keys:readonly string[])=>dict.keys().every(k=>keys.includes(k.decodeText()))
const string=(value:PDFObject|undefined)=>value instanceof PDFString||value instanceof PDFHexString?value.decodeText():undefined
const name=(value:PDFObject|undefined)=>value instanceof PDFName?value.decodeText():undefined
function exactDict(value:PDFObject|undefined,keys:readonly string[]){if(!(value instanceof PDFDict)||!allowedKeys(value,keys))throw inconsistent();return value}
function exactNumber(value:PDFObject|undefined){if(!(value instanceof PDFNumber))throw inconsistent();return value.asNumber()}

/** Read declarations only, no stream decoding or document rewriting. Exact fixed inputs only. */
async function inventory(role:FixtureRole,bytes:Uint8Array,signal:AbortSignal){
  const pdf=await PDFDocument.load(bytes,{ignoreEncryption:false,throwOnInvalidObject:true,updateMetadata:false})
  signal.throwIfAborted()
  const declared=role==='attached'?expectedAttachments:[]
  const catalog=exactDict(pdf.catalog,role==='attached'?['Type','Pages','Names','AF']:['Type','Pages'])
  if(name(catalog.lookup(N('Type')))!=='Catalog'||pdf.getPageCount()!==2)throw inconsistent()
  if(role==='pages'){
    if(catalog.has(N('Names'))||catalog.has(N('AF'))||catalog.has(N('Collection')))throw inconsistent()
    return {role,pageCount:2,items:[]} satisfies Listing
  }
  const names=exactDict(catalog.lookup(N('Names')),['EmbeddedFiles'])
  const tree=exactDict(names.lookup(N('EmbeddedFiles')),['Names'])
  const pair=tree.lookup(N('Names')),associated=catalog.lookup(N('AF'))
  if(!(pair instanceof PDFArray)||pair.size()!==declared.length*2||!(associated instanceof PDFArray)||associated.size()!==declared.length)throw inconsistent()
  const items:AttachmentItem[]=[]
  for(let i=0;i<declared.length;i++){
    signal.throwIfAborted()
    const expected=declared[i],label=string(pair.lookup(i*2))
    if(label!==expected.name||!(/^[a-z]{1,24}\.txt$/).test(label))throw inconsistent()
    const spec=exactDict(pair.lookup(i*2+1),['Type','F','UF','EF','Desc'])
    if(associated.lookup(i)!==spec||name(spec.lookup(N('Type')))!=='Filespec'||string(spec.lookup(N('F')))!==label||string(spec.lookup(N('UF')))!==label)throw inconsistent()
    const ef=exactDict(spec.lookup(N('EF')),['F']),stream=ef.lookup(N('F'))
    if(!(stream instanceof PDFRawStream))throw inconsistent()
    const dict=exactDict(stream.dict,['Type','Subtype','Params','Filter','Length'])
    if(name(dict.lookup(N('Type')))!=='EmbeddedFile'||name(dict.lookup(N('Subtype')))!=='text/plain'||name(dict.lookup(N('Filter')))!=='FlateDecode')throw inconsistent()
    const params=exactDict(dict.lookup(N('Params')),['Size']),size=exactNumber(params.lookup(N('Size')))
    if(!Number.isSafeInteger(size)||size!==expected.size||size<1||size>256||exactNumber(dict.lookup(N('Length')))>512)throw inconsistent()
    items.push({name:expected.name,size,mimeType:'text/plain'})
  }
  return {role,pageCount:2,items} satisfies Listing
}
async function withRead<T>(role:FixtureRole,source:Uint8Array,signal:AbortSignal,run:(list:Listing,reader:PDFDocumentProxy,ids:Map<string,string>)=>Promise<T>){
  try{
    // Digest admission happens before either reader. Neither reader writes the source.
    const bytes=await admitted(role,source,signal)
    const list=await inventory(role,bytes,signal)
    const reader=await openDocument(bytes,{strict:true,quiet:true,signal,maxPages:2,maxBytes:2048}) as unknown as PDFDocumentProxy & {destroy():Promise<void>}
    try{
      if(reader.numPages!==list.pageCount)throw inconsistent()
      const metadata=await reader.getAttachments()
      signal.throwIfAborted()
      if((metadata?.size??0)!==list.items.length)throw inconsistent()
      const ids=new Map<string,string>()
      for(const [id,meta] of metadata??[]){
        if(meta.content!=null||meta.rawFilename!==meta.filename||!list.items.some(i=>i.name===meta.filename)||ids.has(meta.filename))throw inconsistent()
        ids.set(meta.filename,id)
      }
      return await run(list,reader,ids)
    }finally{await reader.destroy()}
  }catch(error){
    if(signal.aborted)signal.throwIfAborted()
    if(error instanceof Error&&errors.has(error))throw error
    throw failure('E-PROC-02','Synthetic attachment check could not complete. Reset or retry.','retry-job')
  }
}
export function listAttachments(role:FixtureRole,source:Uint8Array,signal=new AbortController().signal){
  return withRead(role,source,signal,async list=>list)
}
export function extractSelected(role:FixtureRole,source:Uint8Array,selected:string,signal=new AbortController().signal){
  return withRead(role,source,signal,async(list,reader,ids)=>{
    // Only selected allowed entries can request content; never open or execute.
    const expected=expectedAttachments.find(item=>item.name===selected)
    const item=list.items.find(i=>i.name===selected),id=ids.get(selected)
    if(!expected||!item||!id)throw failure('E-CONFIG-01','Select a listed synthetic text attachment.','fix-field')
    const content=await reader.getAttachmentContent(id)
    signal.throwIfAborted()
    if(!(content instanceof Uint8Array)||content.length!==item.size||content.length>256)throw inconsistent()
    const bytes=new Uint8Array(content)
    if(await sha256(bytes)!==expected.sha256)throw inconsistent()
    // Exact fixture data is known inert UTF-8. Never interpret it as HTML or launch an app.
    const output=await verifyOutput({name:expected.name,mimeType:'text/plain',bytes})
    signal.throwIfAborted()
    if(!output.verified||output.name!==expected.name||output.actualBytes!==item.size)throw inconsistent()
    return output
  })
}
