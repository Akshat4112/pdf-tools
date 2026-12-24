import {PDFArray,PDFDict,PDFDocument,PDFHexString,PDFName,PDFNumber,PDFRawStream,PDFString,type PDFObject} from 'pdf-lib'
import {toolError,type ToolError} from '../../src/registry'
import {approved,fixedMetadata,fixedAttachment,type FixtureRole} from './fixture'

type FindingId='info-title'|'info-author'|'info-subject'|'attachment-declaration'
type Finding={id:FindingId;label:string;value:string}
export const unassessed=Object.freeze([
 'XMP, page/object metadata and thumbnails',
 'Scripts, document actions and link targets',
 'Comments, form data and other annotations',
 'Layers, hidden or cropped page content',
 'Prior revisions, unreachable objects and historical bytes',
 'Embedded attachment payload contents',
 'Other unsupported or unknown structures',
] as const)
export type Inspection=Readonly<{role:FixtureRole;pageCount:1;findings:readonly Readonly<Finding>[];attachmentDeclaration:'declared'|'not-declared-in-fixed-catalog';unassessed:typeof unassessed}>
export type ReviewPlan=Readonly<{selected:readonly Readonly<Finding>[];kept:readonly Readonly<Finding>[];unassessed:typeof unassessed;action:'review-only-no-removal'}>
const N=PDFName.of
const errors=new WeakSet<Error>(),reports=new WeakSet<Inspection>()
function failure(code:ToolError['code'],message:string,recovery:ToolError['recovery']){
 const e=toolError(code,message,recovery);errors.add(e);return e
}
const unsupported=()=>failure('E-CONFIG-01','Only the built-in ordinary synthetic fixture for this role is supported.','retry-job')
const inconsistent=()=>failure('E-OUT-01','Synthetic declarations did not verify. No review prepared.','retry-job')
export function inventoryErrorMessage(e:unknown){return e instanceof Error&&errors.has(e)?e.message:'Synthetic review could not complete. Reset or retry.'}
const sha256=async(bytes:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes))),b=>b.toString(16).padStart(2,'0')).join('')
async function admitted(role:FixtureRole,source:Uint8Array,signal:AbortSignal){
 signal.throwIfAborted()
 if(!Object.hasOwn(approved,role)||source.length!==approved[role].length)throw unsupported()
 const bytes=new Uint8Array(source)
 if(await sha256(bytes)!==approved[role].sha256)throw unsupported()
 signal.throwIfAborted()
 return bytes
}
const str=(v:PDFObject|undefined)=>v instanceof PDFString||v instanceof PDFHexString?v.decodeText():undefined
const nam=(v:PDFObject|undefined)=>v instanceof PDFName?v.decodeText():undefined
function exactDict(value:PDFObject|undefined,allowed:readonly string[]){
 if(!(value instanceof PDFDict)||value.keys().length!==allowed.length||value.keys().some(k=>!allowed.includes(k.decodeText())))throw inconsistent()
 return value
}
function exactNumber(value:PDFObject|undefined){if(!(value instanceof PDFNumber))throw inconsistent();return value.asNumber()}
function metadataFinding(id:FindingId,label:string,observed:string|undefined,expected:string):Finding{
 if(observed!==expected||observed.length>120||/[\p{C}\u2028\u2029]/u.test(observed))throw inconsistent()
 return {id,label,value:observed}
}
/** Read only exact admitted synthetic PDF declarations. No stream decoding, attachment extraction, action or PDF save. */
export async function inspectHidden(role:FixtureRole,source:Uint8Array,signal=new AbortController().signal):Promise<Inspection>{
 try{
  const bytes=await admitted(role,source,signal)
  const pdf=await PDFDocument.load(bytes,{ignoreEncryption:false,throwOnInvalidObject:true,updateMetadata:false})
  signal.throwIfAborted()
  const catalog=exactDict(pdf.catalog,role==='attachment'?['Type','Pages','Names','AF']:['Type','Pages'])
  if(nam(catalog.lookup(N('Type')))!=='Catalog'||pdf.getPageCount()!==1)throw inconsistent()
  const info=exactDict(pdf.context.lookup(pdf.context.trailerInfo.Info),['Title','Author','Subject'])
  const findings:Finding[]=[
   metadataFinding('info-title','Info title',str(info.lookup(N('Title'))),fixedMetadata.title[role]),
   metadataFinding('info-author','Info author',str(info.lookup(N('Author'))),fixedMetadata.author),
   metadataFinding('info-subject','Info subject (plain demo label, not a link)',str(info.lookup(N('Subject'))),fixedMetadata.subject),
  ]
  if(role==='attachment'){
   const names=exactDict(catalog.lookup(N('Names')),['EmbeddedFiles']),tree=exactDict(names.lookup(N('EmbeddedFiles')),['Names'])
   const pair=tree.lookup(N('Names')),associated=catalog.lookup(N('AF'))
   if(!(pair instanceof PDFArray)||pair.size()!==2||!(associated instanceof PDFArray)||associated.size()!==1||str(pair.lookup(0))!==fixedAttachment.name)throw inconsistent()
   const spec=exactDict(pair.lookup(1),['Type','F','UF','EF','Desc'])
   if(associated.lookup(0)!==spec||nam(spec.lookup(N('Type')))!=='Filespec'||str(spec.lookup(N('F')))!==fixedAttachment.name||str(spec.lookup(N('UF')))!==fixedAttachment.name)throw inconsistent()
   const ef=exactDict(spec.lookup(N('EF')),['F']),stream=ef.lookup(N('F'))
   if(!(stream instanceof PDFRawStream))throw inconsistent()
   // Only the dictionary is inspected; no getContents(), decode or extraction.
   const dict=exactDict(stream.dict,['Type','Subtype','Params','Filter','Length'])
   if(nam(dict.lookup(N('Type')))!=='EmbeddedFile'||nam(dict.lookup(N('Subtype')))!==fixedAttachment.mimeType||nam(dict.lookup(N('Filter')))!=='FlateDecode')throw inconsistent()
   const params=exactDict(dict.lookup(N('Params')),['Size']),size=exactNumber(params.lookup(N('Size')))
   const length=exactNumber(dict.lookup(N('Length')))
   if(size!==fixedAttachment.size||!Number.isSafeInteger(size)||size<1||size>128||!Number.isSafeInteger(length)||length<1||length>512)throw inconsistent()
   findings.push({id:'attachment-declaration',label:'Embedded attachment declaration (payload not inspected)',value:fixedAttachment.name+' · '+size+' declared bytes · '+fixedAttachment.mimeType})
  }
  signal.throwIfAborted()
  const report:Inspection=Object.freeze({role,pageCount:1,findings:Object.freeze(findings.map(f=>Object.freeze(f))),attachmentDeclaration:role==='attachment'?'declared':'not-declared-in-fixed-catalog',unassessed})
  reports.add(report)
  return report
 }catch(e){if(signal.aborted)signal.throwIfAborted();if(e instanceof Error&&errors.has(e))throw e;throw failure('E-PROC-02','Synthetic review could not complete. Reset or retry.','retry-job')}
}
/** Pure explicit plan only. Never applies selection or produces a document. */
export function makeReviewPlan(report:Inspection,selected:readonly string[],confirmed:boolean):ReviewPlan{
 if(!reports.has(report)||!confirmed||selected.length>report.findings.length||new Set(selected).size!==selected.length||selected.some(id=>!report.findings.some(f=>f.id===id)))throw failure('E-CONFIG-01','Review only listed synthetic findings and explicitly confirm the plan.','fix-field')
 return Object.freeze({selected:Object.freeze(report.findings.filter(f=>selected.includes(f.id))),kept:Object.freeze(report.findings.filter(f=>!selected.includes(f.id))),unassessed,action:'review-only-no-removal'})
}
