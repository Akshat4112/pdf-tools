import {PDFArray,PDFDocument,PDFName,clip,endPath,popGraphicsState,pushGraphicsState,rectangle,rgb} from 'pdf-lib'
import type {PDFPageProxy} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {openDocument} from '../engines/pdfjs'
import {loadWritable} from '../engines/pdflib'
import {assertPageCopyGraph} from '../engines/pageCopyGuard'
import {CancelledError,runJob,type JobEvents} from '../jobs/orchestrator'
import {verifyOutput,type VerifiedOutput} from '../outputs/verify'
import {toolError} from '../registry'
import {readableOutputStem} from '../security/fileNames'
import {validateFile} from '../validation/validate'
import {planPoster,posterGeometry,posterUpright,POSTER_LIMITS,type PosterGeometry,type PosterOptions,type PosterPlan} from './posterTilePlan'

interface File {displayName:string;bytes:Uint8Array}
export interface PosterInput {file:File;page:number;options:PosterOptions}
export interface PosterResult {output:VerifiedOutput;plan:PosterPlan}
const N=PDFName.of
const unsupported=()=>toolError('E-CONFIG-01','Use unsigned static PDF pages without annotations, interactive content or layers. No poster copy was prepared.','retry-file')
function staticPdf(doc:PDFDocument){
  if(['AcroForm','Perms','OpenAction','AA','Names','AF','StructTreeRoot','Collection','OCProperties','Outlines'].some(key=>doc.catalog.has(N(key))))throw unsupported()
  if(doc.getPages().some(page=>{const value=page.node.get(N('Annots')),resolved=value&&doc.context.lookup(value);return Boolean(value&&(!(resolved instanceof PDFArray)||resolved.size()>0))||['AA','AF','StructParents','Group'].some(key=>page.node.has(N(key))) }))throw unsupported()
}
async function inspect(file:File,signal:AbortSignal,check:()=>void){
  validateFile(file.displayName,file.bytes,'pdf')
  const source=await loadWritable(file.bytes,{updateMetadata:false});staticPdf(source);check()
  const reader=await openDocument(file.bytes,{strict:true,quiet:true,signal})
  const pages:PosterGeometry[]=[]
  try{
    if(!reader.numPages||reader.numPages!==source.getPageCount())throw unsupported()
    for(let i=1;i<=reader.numPages;i++){
      check();const page=await reader.getPage(i) as unknown as PDFPageProxy
      try{pages.push(posterGeometry([page.view[0],page.view[1],page.view[2],page.view[3]],page.rotate,page.userUnit))}finally{page.cleanup()}
    }
    return {source,pages}
  }finally{await reader.destroy()}
}
export async function inspectPosterSource(file:File,signal:AbortSignal){const check=()=>{if(signal.aborted)throw new CancelledError()};return (await inspect(file,signal,check)).pages}
export function startPoster(input:PosterInput,events:JobEvents={}){
  return runJob('poster-tiling',{file:{...input.file},page:input.page,options:{...input.options}},async(request,ctx):Promise<PosterResult>=>{
    const controller=new AbortController(),timer=setInterval(()=>{if(ctx.isCancelled())controller.abort()},20)
    const check=()=>{if(ctx.isCancelled())throw new CancelledError()}
    try{
      const {source,pages}=await inspect(request.file,controller.signal,check)
      if(!Number.isInteger(request.page)||request.page<1||request.page>pages.length)throw toolError('E-CONFIG-01','Choose one source page.','fix-field')
      // Cross-document embedding follows source resource references. Apply the
      // same conservative selected-page graph gate as other page copy tools.
      const lib=await import('pdf-lib');check();assertPageCopyGraph(source,[request.page-1],lib);check()
      const geometry=pages[request.page-1],plan=planPoster(geometry,request.options),output=await PDFDocument.create()
      const chosen=source.getPage(request.page-1),[left,bottom,right,top]=geometry.box
      const embedded=chosen.node.has(N('Contents'))?await output.embedPage(chosen,{left,bottom,right,top},posterUpright(geometry)):null
      for(const tile of plan.tiles){
        check();const sheet=output.addPage([plan.paperWidth,plan.paperHeight]),m=plan.margin
        if(embedded){
          sheet.pushOperators(pushGraphicsState(),rectangle(m,plan.paperHeight-m-tile.height,tile.width,tile.height),clip(),endPath())
          sheet.drawPage(embedded,{x:m-tile.x,y:plan.paperHeight-m-plan.height+tile.y,xScale:plan.scale,yScale:plan.scale})
          sheet.pushOperators(popGraphicsState())
        }
        for(const guide of tile.marks){
          sheet.drawLine({start:{x:guide.x1,y:plan.paperHeight-guide.y1},end:{x:guide.x2,y:plan.paperHeight-guide.y2},thickness:guide.kind==='cut'?.6:.35,color:rgb(0,0,0)})
        }
        ctx.reportProgress(.15+.65*tile.index/plan.tiles.length,'Preparing poster sheets…')
        await new Promise(resolve=>setTimeout(resolve,0))
      }
      check();const bytes=await output.save()
      if(bytes.length>POSTER_LIMITS.bytes)throw toolError('E-PROC-02','The poster exceeds 50 MiB. Reduce the source or scale.','reduce-scope')
      const reader=await openDocument(bytes,{strict:true,quiet:true,signal:controller.signal})
      const invalid=()=>toolError('E-OUT-01','The poster did not pass independent sheet-count and paper-geometry verification.','retry-job')
      try{
        if(reader.numPages!==plan.tiles.length)throw invalid()
        for(let i=1;i<=reader.numPages;i++){check();const page=await reader.getPage(i) as unknown as PDFPageProxy
          try{const view=page.getViewport({scale:1});if(page.rotate!==0||page.userUnit!==1||Math.abs(view.width-plan.paperWidth)>.01||Math.abs(view.height-plan.paperHeight)>.01)throw invalid()}finally{page.cleanup()}
        }
      }finally{await reader.destroy()}
      check();return {plan,output:await verifyOutput({name:readableOutputStem(request.file.displayName,'poster')+'-poster.pdf',mimeType:'application/pdf',bytes,expectedPages:plan.tiles.length})}
    }finally{clearInterval(timer)}
  },events)
}
