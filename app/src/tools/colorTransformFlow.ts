/** Whole-PDF visual color transform: new RGB raster copy, never a rewrite/redaction. */
import { PDFArray,PDFDict,PDFDocument,PDFName,PDFStream,type PDFObject } from 'pdf-lib'
import { loadWritable } from '../engines/pdflib'
import { assertPageCopyGraph } from '../engines/pageCopyGuard'
import * as lib from 'pdf-lib'
import { openDocument,type PdfjsDocument } from '../engines/pdfjs'
import { renderPdfPageImage } from '../engines/pdfRaster'
import { normalizePdfImageOptions,planPdfImagePage,type PdfImagePagePlan } from './pdfImagePlan'
import { verifyOutput,type VerifiedOutput } from '../outputs/verify'
import { verifyRasterImage } from '../outputs/verifyRaster'
import { CancelledError,runJob,type JobContext,type JobEvents } from '../jobs/orchestrator'
import { toolError } from '../registry'
import { validateFile } from '../validation/validate'
const n=PDFName.of,limits={bytes:16*1024*1024,pages:6,pagePixels:2_000_000,totalPixels:6_000_000},opts=normalizePdfImageOptions({dpi:96,format:'png',background:'white'})
export const COLOR_LIMITS=Object.freeze(limits)
export type ColorMode='gray'|'invert'
type Mode=ColorMode
const check=(ctx:JobContext)=>{if(ctx.isCancelled())throw new CancelledError()}
const delay=()=>new Promise<void>(r=>setTimeout(r,0))
async function openSource(bytes:Uint8Array,ctx:JobContext,signal:AbortSignal){
 if(!bytes.length||bytes.length>limits.bytes)throw toolError('E-INPUT-04','Source byte limit exceeded.','reduce-scope')
 const pdf=await loadWritable(bytes,{updateMetadata:false});check(ctx)
 const catalog=new Set(['/Type','/Pages','/Version','/Lang','/Metadata','/PageLayout','/PageMode'])
 if(pdf.catalog.keys().some(k=>!catalog.has(k.toString()))||pdf.getPageCount()<1||pdf.getPageCount()>limits.pages)throw toolError('E-CONFIG-01','Unsupported document structures or page count.','retry-file')
 const pending:PDFObject[]=pdf.context.enumerateIndirectObjects().map(([,o])=>o),seen=new Set<PDFObject>()
 let visits=0;const push=(o:PDFObject)=>{if(pending.length>=100_000)throw toolError('E-CONFIG-01','Object inspection limit exceeded.','reduce-scope');pending.push(o)};while(pending.length){check(ctx);if(++visits%512===0)await delay();const o=pending.pop()!;if(visits>200_000||pending.length>100_000)throw toolError('E-CONFIG-01','Object inspection limit exceeded.','reduce-scope');if(seen.has(o))continue;seen.add(o);if(seen.size>100_000)throw toolError('E-CONFIG-01','Object inspection limit exceeded.','reduce-scope');if(o instanceof PDFStream)push(o.dict);else if(o instanceof PDFArray){for(const v of o.asArray())push(v)}else if(o instanceof PDFDict){const t=o.lookup(n('Type')),action=o.lookup(n('S'));if([n('OCG'),n('OCMD'),n('Annot')].includes(t as PDFName)||o.has(n('UserUnit'))||o.has(n('OC'))||o.has(n('FT'))||o.has(n('AA'))||[n('JavaScript'),n('Launch'),n('SetOCGState')].includes(action as PDFName))throw toolError('E-CONFIG-01','Unsupported interactive or layered objects.','retry-file');for(const [,v] of o.entries())push(v)}}
 const pageKeys=new Set(['/Type','/Parent','/Resources','/MediaBox','/CropBox','/Rotate','/Contents','/Annots'])
 for(const [i,page] of pdf.getPages().entries()){check(ctx);if(page.node.keys().some(k=>!pageKeys.has(k.toString())))throw toolError('E-CONFIG-01','Unsupported page structures.','retry-file');if(page.node.has(n('Annots'))){const a=page.node.lookup(n('Annots'));if(!(a instanceof PDFArray)||a.size())throw toolError('E-CONFIG-01','Annotations are not supported.','retry-file')}assertPageCopyGraph(pdf,[i],lib)}
 const doc=await openDocument(bytes,{strict:true,maxPages:limits.pages,maxCanvasBytes:limits.pagePixels*4,quiet:true,signal});try{check(ctx);const plans:PdfImagePagePlan[]=[];let total=0;if(pdf.getPageCount()!==doc.numPages)throw Error('Page count disagreement');for(let i=1;i<=doc.numPages;i++){check(ctx);const page=await doc.getPage(i);try{const p=planPdfImagePage(page,i,opts);total+=p.width*p.height;if(p.width*p.height>limits.pagePixels||total>limits.totalPixels)throw toolError('E-PROC-02','Pixel limit exceeded.','reduce-scope');plans.push(p)}finally{page.cleanup()}}return {doc,plans}}catch(e){await doc.destroy();throw e}
}
async function transformedPng(bytes:Uint8Array,m:Mode,plan:PdfImagePagePlan,ctx:JobContext){
 const bitmap=await createImageBitmap(new Blob([Uint8Array.from(bytes).buffer],{type:'image/png'}));const canvas=document.createElement('canvas');canvas.width=plan.width;canvas.height=plan.height
 try{check(ctx);if(bitmap.width!==plan.width||bitmap.height!==plan.height)throw Error('Image size mismatch');const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)throw Error('Canvas unavailable');context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(bitmap,0,0);const im=context.getImageData(0,0,canvas.width,canvas.height),a=im.data;for(let i=0;i<a.length;i+=4){if(i%65536===0){check(ctx);await delay()}const r=a[i],g=a[i+1],b=a[i+2];if(m==='gray'){const y=Math.floor((2126*r+7152*g+722*b+5000)/10000);a[i]=a[i+1]=a[i+2]=y}else{a[i]=255-r;a[i+1]=255-g;a[i+2]=255-b}a[i+3]=255}context.putImageData(im,0,0);check(ctx);const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Encoding failed')),'image/png'));check(ctx);if(blob.size>limits.bytes)throw Error('Encoded limit');const encoded=new Uint8Array(await blob.arrayBuffer());check(ctx);return encoded}finally{bitmap.close();canvas.width=0;canvas.height=0}
}
async function render(doc:PdfjsDocument,plan:PdfImagePagePlan,m:Mode,ctx:JobContext){const png=await renderPdfPageImage(doc,plan,opts,{isCancelled:()=>ctx.isCancelled()});return {png,modified:await transformedPng(png,m,plan,ctx)}}

export interface ColorInput {file:{displayName:string;bytes:Uint8Array};mode:ColorMode;page:number;reviewOnly:boolean;accepted:boolean}
export interface ColorResult {pages:number;page:number;preview?:{original:VerifiedOutput;transformed:VerifiedOutput};output?:VerifiedOutput}
async function pixels(bytes:Uint8Array,plan:PdfImagePagePlan,ctx:JobContext){
 const bitmap=await createImageBitmap(new Blob([Uint8Array.from(bytes).buffer],{type:'image/png'})),canvas=document.createElement('canvas');canvas.width=plan.width;canvas.height=plan.height
 try{check(ctx);if(bitmap.width!==plan.width||bitmap.height!==plan.height)throw Error('Image size mismatch');const c=canvas.getContext('2d',{willReadFrequently:true});if(!c)throw Error('Canvas unavailable');c.drawImage(bitmap,0,0);return c.getImageData(0,0,canvas.width,canvas.height).data}finally{bitmap.close();canvas.width=canvas.height=0}
}
export function startColorTransform(input:ColorInput,events:JobEvents={}){
 const snapshot={...input,file:{...input.file}}
 return runJob('pdf-color-transform',snapshot,async(inp,ctx):Promise<ColorResult>=>{
  const meta=validateFile(inp.file.displayName,inp.file.bytes,'pdf',{maxBytes:limits.bytes});check(ctx)
  if(!['gray','invert'].includes(inp.mode)||!Number.isSafeInteger(inp.page)||inp.page<1||inp.page>limits.pages||(!inp.reviewOnly&&!inp.accepted))throw toolError('E-CONFIG-01','Review the current source, mode and loss confirmation.','fix-field')
  const controller=new AbortController(),timer=setInterval(()=>{if(ctx.isCancelled())controller.abort()},20);try{
   const opened=await openSource(inp.file.bytes,ctx,controller.signal);try{
   if(inp.page>opened.plans.length)throw toolError('E-CONFIG-01','Choose an existing preview page.','fix-field')
   if(inp.reviewOnly){const plan=opened.plans[inp.page-1],{png,modified}=await render(opened.doc,plan,inp.mode,ctx);check(ctx);return {pages:opened.plans.length,page:inp.page,preview:{original:await verifyRasterImage({name:'source-preview.png',mimeType:'image/png',bytes:png},plan),transformed:await verifyRasterImage({name:'color-preview.png',mimeType:'image/png',bytes:modified},plan)}}}
   const out=await PDFDocument.create({updateMetadata:false}),expected:Uint8Array[]=[];let total=0
   for(const plan of opened.plans){check(ctx);const {modified}=await render(opened.doc,plan,inp.mode,ctx);total+=modified.length;if(total>limits.bytes)throw toolError('E-PROC-02','Combined output exceeds 16 MiB.','reduce-scope');await verifyRasterImage({name:'color-page.png',mimeType:'image/png',bytes:modified},plan);expected.push(modified);const image=await out.embedPng(modified),w=plan.width*72/opts.dpi,h=plan.height*72/opts.dpi;out.addPage([w,h]).drawImage(image,{x:0,y:0,width:w,height:h});ctx.reportProgress(.65*plan.sourcePage/opened.plans.length,`${plan.sourcePage}`);await delay()}
   check(ctx);const bytes=await out.save({updateFieldAppearances:false,addDefaultPage:false});if(bytes.length>limits.bytes)throw toolError('E-PROC-02','Final PDF exceeds 16 MiB.','reduce-scope');check(ctx)
   const reopened=await openDocument(bytes,{strict:true,maxPages:limits.pages,maxCanvasBytes:limits.pagePixels*4,quiet:true,signal:controller.signal});try{if(reopened.numPages!==opened.plans.length)throw Error('Page count mismatch');for(let i=0;i<reopened.numPages;i++){
    check(ctx);const p=await reopened.getPage(i+1);let actualPlan:PdfImagePagePlan;try{actualPlan=planPdfImagePage(p,i+1,opts);const wanted=opened.plans[i];if(p.rotate!==0||Math.abs(actualPlan.viewport.width-wanted.width)>.001||Math.abs(actualPlan.viewport.height-wanted.height)>.001||actualPlan.width!==wanted.width||actualPlan.height!==wanted.height)throw Error('Page geometry mismatch');const reader=p.streamTextContent().getReader();try{for(;;){check(ctx);const item=await reader.read();if(item.done)break;if(item.value.items.some(t=>t.str?.trim()))throw Error('Unexpected selectable text')}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}}finally{p.cleanup()}
    const a=await pixels(expected[i],actualPlan,ctx),b=await pixels(await renderPdfPageImage(reopened,actualPlan,opts,ctx),actualPlan,ctx);if(a.length!==b.length)throw Error('Pixel count mismatch');for(let j=0;j<a.length;j++){if(j%65536===0){check(ctx);await delay()}if(Math.abs(a[j]-b[j])>2)throw Error('Pixel mismatch')}ctx.reportProgress(.65+.3*(i+1)/reopened.numPages)
   }}finally{await reopened.destroy()}
   check(ctx);const stem=meta.displayName.replace(/\.[^.]*$/,'')||'document',output=await verifyOutput({name:`${stem}-${inp.mode==='gray'?'grayscale':'inverted'}-image-only.pdf`,mimeType:'application/pdf',bytes,expectedPages:opened.plans.length});check(ctx);return {pages:opened.plans.length,page:inp.page,output}
  }finally{await opened.doc.destroy()}
  }finally{clearInterval(timer)}
 },{...events,timeoutMs:60_000})
}
