import { PDFArray, PDFDocument, PDFName } from 'pdf-lib'
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { loadWritable } from '../../src/engines/pdflib'
import { openDocument } from '../../src/engines/pdfjs'
import { assertPageCopyGraph } from '../../src/engines/pageCopyGuard'
import { posterGeometry, posterUpright, type PosterGeometry } from '../../src/tools/posterTilePlan'
import { validateFile } from '../../src/validation/validate'
import { verifyOutput } from '../../src/outputs/verify'
import { toolError, type ToolError } from '../../src/registry'
import {approvedFixtures} from './fixture'

export interface Source { displayName:string; bytes:Uint8Array }
export interface Options { opacity:number; scale:number; dx:number; dy:number; alignment:'center'|'top-left' }
export const limits = { bytes:20*1048576, pages:16, points:2000 }
export const defaults: Options = { opacity:.5, scale:1, dx:0, dy:0, alignment:'center' }
// Only errors defined here may reach candidate UI. Parser internals are never exposed.
const candidateErrors=new WeakSet<Error>()
function failure(code:ToolError['code'],message:string,recovery:ToolError['recovery']){
  const error=toolError(code,message,recovery);candidateErrors.add(error);return error
}
const refuse=()=>failure('E-CONFIG-01','Only the built-in ordinary synthetic fixture pair is supported.','retry-job')
export function overlayErrorMessage(error:unknown){return error instanceof Error&&candidateErrors.has(error)?error.message:'Synthetic overlay could not be prepared. Reset or retry.'}
async function approved(source:Source,role:'base'|'top',signal:AbortSignal){
  signal.throwIfAborted()
  const expected=approvedFixtures[role]
  if(source.bytes.length!==expected.length)throw refuse()
  // Snapshot before hashing so the exact admitted bytes are the parsed bytes.
  const bytes=new Uint8Array(source.bytes)
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  signal.throwIfAborted()
  const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
  if(hash!==expected.sha256)throw refuse()
  return {displayName:'synthetic-'+role+'.pdf',bytes}
}
const N=PDFName.of
async function inspect(file:Source,signal:AbortSignal){
  validateFile(file.displayName,file.bytes,'pdf')
  const writer=await loadWritable(file.bytes,{updateMetadata:false})
  if(writer.getPageCount()<1||writer.getPageCount()>limits.pages)throw refuse()
  if(['AcroForm','Perms','OpenAction','AA','Names','AF','StructTreeRoot','Collection','OCProperties','Outlines'].some(k=>writer.catalog.has(N(k))))throw refuse()
  if(writer.getPages().some(page=>{const a=page.node.get(N('Annots')),r=a&&writer.context.lookup(a);return Boolean(a&&(!(r instanceof PDFArray)||r.size()>0))||['AA','AF','StructParents','Group'].some(k=>page.node.has(N(k))) }))throw refuse()
  const lib=await import('pdf-lib')
  assertPageCopyGraph(writer,writer.getPageIndices(),lib)
  const reader=await openDocument(file.bytes,{strict:true,quiet:true,signal})
  try {
    if(reader.numPages!==writer.getPageCount())throw refuse()
    const pages:PosterGeometry[]=[]
    for(let i=1;i<=reader.numPages;i++){
      signal.throwIfAborted()
      const page=await reader.getPage(i) as unknown as PDFPageProxy
      try{
        const g=posterGeometry([page.view[0],page.view[1],page.view[2],page.view[3]],page.rotate,page.userUnit)
        if(g.width>limits.points||g.height>limits.points)throw refuse()
        pages.push(g)
      }finally{page.cleanup()}
    }
    return {writer,pages}
  }finally{await reader.destroy()}
}
export function placement(base:PosterGeometry,overlay:PosterGeometry,options:Options){
  if(![options.opacity,options.scale,options.dx,options.dy].every(Number.isFinite)||options.opacity<.05||options.opacity>1||options.scale<.1||options.scale>1||!['center','top-left'].includes(options.alignment))throw failure('E-CONFIG-01','Choose opacity 5–100%, fit scale 10–100%, and finite offsets.','fix-field')
  const scale=Math.min(base.width/overlay.width,base.height/overlay.height)*options.scale
  const w=overlay.width*scale,h=overlay.height*scale
  const x=(options.alignment==='center'?(base.width-w)/2:0)+options.dx
  // Positive Y moves down in the preview; writer coordinates rise from the bottom.
  const y=(options.alignment==='center'?(base.height-h)/2:base.height-h)-options.dy
  if(x < -1e-8||y < -1e-8||x+w>base.width+1e-8||y+h>base.height+1e-8)throw failure('E-CONFIG-01','Overlay would extend outside a base page. Reduce scale or offsets.','fix-field')
  return {x,y,w,h,scale}
}
export async function overlayDocuments(base:Source,top:Source,options:Options,signal=new AbortController().signal){
  try{
  // Both digests must match before either source reaches any PDF parser.
  const fixedBase=await approved(base,'base',signal),fixedTop=await approved(top,'top',signal)
  const first=await inspect(fixedBase,signal),second=await inspect(fixedTop,signal)
  if(first.pages.length!==second.pages.length)throw refuse()
  const plan=first.pages.map((g,i)=>placement(g,second.pages[i],options))
  const output=await PDFDocument.create()
  for(let i=0;i<plan.length;i++){
    signal.throwIfAborted()
    const a=first.pages[i],b=second.pages[i],p=plan[i],sheet=output.addPage([a.width,a.height])
    const draw=async(src:PDFDocument,g:PosterGeometry,x:number,y:number,scale:number,opacity:number)=>{
      const page=src.getPage(i)
      if(!page.node.has(N('Contents')))return
      const [left,bottom,right,top]=g.box
      const form=await output.embedPage(page,{left,bottom,right,top},posterUpright(g))
      sheet.drawPage(form,{x,y,xScale:scale,yScale:scale,opacity})
    }
    await draw(first.writer,a,0,0,1,1)
    await draw(second.writer,b,p.x,p.y,p.scale,options.opacity)
  }
  signal.throwIfAborted()
  const bytes=await output.save()
  if(bytes.length>limits.bytes)throw failure('E-PROC-02','Synthetic output exceeds the candidate limit.','retry-job')
  const reader=await openDocument(bytes,{strict:true,quiet:true,signal})
  try{
    if(reader.numPages!==first.pages.length)throw failure('E-OUT-01','Synthetic output geometry did not verify.','retry-job')
    for(let i=0;i<reader.numPages;i++){
      const page=await reader.getPage(i+1) as unknown as PDFPageProxy
      try {
        const view=page.getViewport({scale:1}),g=first.pages[i]
        if(page.rotate!==0||page.userUnit!==1||Math.abs(view.width-g.width)>.01||Math.abs(view.height-g.height)>.01)throw failure('E-OUT-01','Synthetic output geometry did not verify.','retry-job')
      }finally{page.cleanup()}
    }
  }finally{await reader.destroy()}
  signal.throwIfAborted()
  return {plan,output:await verifyOutput({name:'aligned-overlay.pdf',mimeType:'application/pdf',bytes,expectedPages:plan.length})}
  }catch(error){if(signal.aborted)signal.throwIfAborted();if(error instanceof Error&&candidateErrors.has(error))throw error;throw failure('E-PROC-02','Synthetic overlay could not be prepared. Reset or retry.','retry-job')}
}
