import {PDFArray,PDFDict,PDFDocument,PDFName,PDFNumber,PDFRawStream} from 'pdf-lib'
import type {PDFPageProxy} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {loadWritable} from '../engines/pdflib'
import {openDocument,type PdfjsDocument} from '../engines/pdfjs'
import {assertDeleteCopySupported,assertPageCopyGraph} from '../engines/pageCopyGuard'
import {posterGeometry,type PosterGeometry} from '../tools/posterTilePlan'
import {planPdfImagePage,type PdfImageOptions,type PdfImagePagePlan} from '../tools/pdfImagePlan'
import {renderPdfPageImage} from '../engines/pdfRaster'
import {validateFile} from '../validation/validate'
import {verifyOutput} from '../outputs/verify'
import {toolError,type ToolError} from '../registry'
import {placement,resolvePageMapping,tintPixels,limits,type Options,type Channel} from './rasterOverlayPlan'

export interface Source {displayName:string;bytes:Uint8Array}
interface Page {geometry:PosterGeometry;raster:PdfImagePagePlan}
interface Input {reader:PdfjsDocument;pages:Page[]}
const N=PDFName.of
const ownErrors=new WeakSet<Error>()
function failure(code:ToolError['code'],message:string,recovery:ToolError['recovery']){
 const e=toolError(code,message,recovery);ownErrors.add(e);return e
}
const unsupported=()=>failure('E-CONFIG-01','Use small, unsigned ordinary static PDFs without annotations, interactive or unsupported declared structures. No visual copy was prepared.','retry-file')
export function rasterOverlayMessage(e:unknown){return e instanceof Error&&ownErrors.has(e)?e.message:'The visual overlay could not be prepared. Choose smaller ordinary PDFs or retry.'}
const options:PdfImageOptions={format:'png',dpi:limits.dpi,background:'transparent',quality:1}
const verifyOptions:PdfImageOptions={...options,background:'white'}
function checkSources(base:Source,top:Source){
 if(!base.bytes.length||!top.bytes.length||base.bytes.length+top.bytes.length>limits.combinedBytes)throw failure('E-INPUT-04','Choose two PDFs totaling at most 10 MiB.','show-limits')
}
export async function inspectOrdinary(source:Source,signal:AbortSignal){
 signal.throwIfAborted();if(!source.bytes.length||source.bytes.length>limits.combinedBytes)throw unsupported()
 validateFile(source.displayName,source.bytes,'pdf')
 let writer:PDFDocument
 try{writer=await loadWritable(source.bytes,{updateMetadata:false})}catch{throw unsupported()}
 const lib=await import('pdf-lib')
 signal.throwIfAborted()
 if(writer.getPageCount()<1||writer.getPageCount()>limits.pages)throw unsupported()
 const objects=writer.context.enumerateIndirectObjects()
 if(objects.length>limits.objects)throw unsupported()
 // Bound declared image allocations and reject complex form XObjects / groups.
 // Rendering is the existing local adapter, never a source-graph copy into output.
 let pixels=0
 const seenImages=new Set<PDFRawStream>()
 function checkImage(object:PDFRawStream){
  if(seenImages.has(object))return;seenImages.add(object)
  const w=writer.context.lookup(object.dict.get(N('Width'))),h=writer.context.lookup(object.dict.get(N('Height')))
  if(!(w instanceof PDFNumber)||!(h instanceof PDFNumber))throw unsupported()
  const width=w.asNumber(),height=h.asNumber()
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width>4096||height>4096)throw unsupported()
  pixels+=width*height;if(pixels>limits.sourceImagePixels)throw unsupported()
 }
 for(const [,object] of objects){
  if(object instanceof PDFRawStream&&writer.context.lookup(object.dict.get(N('Subtype')))===N('Image'))checkImage(object)
  if(object instanceof PDFRawStream&&(writer.context.lookup(object.dict.get(N('Subtype')))===N('Form')||object.dict.has(N('Group'))))throw unsupported()
 }
 try{assertDeleteCopySupported(writer,lib);assertPageCopyGraph(writer,writer.getPageIndices(),lib)}catch{throw unsupported()}
 for(const page of writer.getPages()){
  signal.throwIfAborted()
  const annotation=page.node.get(N('Annots')),resolved=annotation&&writer.context.lookup(annotation)
  if(annotation&&(!(resolved instanceof PDFArray)||resolved.size()>0)||['AA','AF','StructParents','Group','Dur','Trans'].some(k=>page.node.has(N(k))))throw unsupported()
  const raw=page.node.getInheritableAttribute(N('Resources')),resource=raw&&writer.context.lookup(raw)
  if(raw&&!(resource instanceof PDFDict))throw unsupported()
  if(resource instanceof PDFDict){
   for(const [key,value] of resource.entries()){
    if(['Font','XObject','ProcSet','ColorSpace'].includes(key.decodeText()))continue
    if(!['ExtGState','Pattern','Shading','Properties'].includes(key.decodeText()))throw unsupported()
    const resolved=writer.context.lookup(value)
    // Common generators declare empty resource dictionaries. Nonempty advanced
    // patterns, shading, graphics state or properties are outside this subset.
    if(!(resolved instanceof PDFDict)||resolved.keys().length)throw unsupported()
   }
   const x=resource.get(N('XObject')),dict=x&&writer.context.lookup(x)
   if(x&&!(dict instanceof PDFDict))throw unsupported()
   if(dict instanceof PDFDict)for(const [,ref] of dict.entries()){
    const item=writer.context.lookup(ref)
    if(!(item instanceof PDFRawStream)||writer.context.lookup(item.dict.get(N('Subtype'))) !== N('Image'))throw unsupported()
    checkImage(item)
   }
   const f=resource.get(N('Font')),fonts=f&&writer.context.lookup(f)
   if(f&&!(fonts instanceof PDFDict))throw unsupported()
   if(fonts instanceof PDFDict)for(const [,ref] of fonts.entries()){
    const item=writer.context.lookup(ref)
    if(!(item instanceof PDFDict)||!['/Type0','/Type1','/MMType1','/TrueType'].includes(writer.context.lookup(item.get(N('Subtype')))?.toString()??''))throw unsupported()
   }
  }
 }
 signal.throwIfAborted()
 const reader=await openDocument(source.bytes,{strict:true,quiet:true,signal,maxPages:limits.pages,maxBytes:limits.combinedBytes,maxCanvasBytes:limits.pixels*4})
 try{
  if(reader.numPages!==writer.getPageCount())throw unsupported()
  const {OPS}=await import('pdfjs-dist/legacy/build/pdf.mjs')
  const denied=new Set([OPS.paintFormXObjectBegin,OPS.beginGroup,OPS.shadingFill,OPS.paintInlineImageXObject,OPS.paintInlineImageXObjectGroup,OPS.paintImageMaskXObject,OPS.paintImageMaskXObjectGroup,OPS.paintImageMaskXObjectRepeat,OPS.paintSolidColorImageMask,OPS.setGState])
  const pages:Page[]=[];let operations=0
  for(let n=1;n<=reader.numPages;n++){
   signal.throwIfAborted()
   const page=await reader.getPage(n) as unknown as PDFPageProxy
   try{
    if((await page.getAnnotations()).length)throw unsupported()
    const geometry=posterGeometry([page.view[0],page.view[1],page.view[2],page.view[3]],page.rotate,page.userUnit)
    if(geometry.width>limits.sidePt||geometry.height>limits.sidePt)throw unsupported()
    const raster=planPdfImagePage(page as unknown as Parameters<typeof planPdfImagePage>[0],n,options)
    if(raster.width*raster.height>limits.pixels)throw unsupported()
    const list=await page.getOperatorList()
    signal.throwIfAborted()
    operations+=list.fnArray.length
    if(operations>100_000||list.fnArray.some(op=>denied.has(op)))throw unsupported()
    pages.push({geometry,raster})
   }finally{page.cleanup()}
  }
  return {reader,pages}
 }catch(e){await reader.destroy();throw e}
}
function canvas(width:number,height:number){
 if(typeof document==='undefined'||typeof createImageBitmap!=='function')throw failure('E-SYS-01','This browser cannot prepare the bounded visual overlay.','suggest-browser')
 const c=document.createElement('canvas');c.width=width;c.height=height
 const g=c.getContext('2d',{willReadFrequently:true});if(!g)throw failure('E-SYS-01','This browser cannot prepare the bounded visual overlay.','suggest-browser')
 return {c,g}
}
async function bitmap(bytes:Uint8Array,w:number,h:number){
 const image=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}))
 if(image.width!==w||image.height!==h){image.close();throw failure('E-OUT-01','Rendered page dimensions did not verify.','retry-job')}
 return image
}
async function draw(g:CanvasRenderingContext2D,bytes:Uint8Array,page:Page,channel:Channel,x:number,y:number,w:number,h:number,opacity:number){
 const image=await bitmap(bytes,page.raster.width,page.raster.height)
 let temp:HTMLCanvasElement|undefined
 try{
  let drawable:CanvasImageSource=image
  if(channel!=='original'){
   const t=canvas(image.width,image.height);temp=t.c;t.g.drawImage(image,0,0);const rgba=t.g.getImageData(0,0,image.width,image.height)
   tintPixels(rgba.data,channel);t.g.putImageData(rgba,0,0);drawable=temp
  }
  g.save();g.globalAlpha=opacity;g.drawImage(drawable,x,y,w,h);g.restore()
 }finally{image.close();if(temp){temp.width=0;temp.height=0}}
}
async function encode(c:HTMLCanvasElement){
 const blob=await new Promise<Blob>((resolve,reject)=>c.toBlob(value=>value?resolve(value):reject(failure('E-PROC-02','Visual page encoding failed.','retry-job')),'image/png'))
 if(blob.type!=='image/png'||!blob.size||blob.size>limits.outputBytes)throw failure('E-OUT-01','Visual page did not encode within the limit.','retry-job')
 return new Uint8Array(await blob.arrayBuffer())
}
/** Reopen output via independent PDF reader and compare its rendered frame against
 * the composition PNG at the same bounded DPI. This checks output readback, not general source fidelity. */
async function verifyFrame(expected:Uint8Array,actual:Uint8Array,w:number,h:number){
 let a:ImageBitmap|undefined,b:ImageBitmap|undefined,first:ReturnType<typeof canvas>|undefined,second:ReturnType<typeof canvas>|undefined
 try{
  a=await bitmap(expected,w,h);b=await bitmap(actual,w,h);first=canvas(w,h);second=canvas(w,h);first.g.drawImage(a,0,0);second.g.drawImage(b,0,0)
  const x=first.g.getImageData(0,0,w,h).data,y=second.g.getImageData(0,0,w,h).data
  let sum=0,bad=0,samples=0
  for(let row=1;row<h-1;row+=3)for(let col=1;col<w-1;col+=3){
   const i=(row*w+col)*4;let maximum=0
   for(let c=0;c<3;c++){const d=Math.abs(x[i+c]-y[i+c]);sum+=d;maximum=Math.max(maximum,d)}
   if(maximum>12)bad++;samples++
  }
  if(!samples||sum/(samples*3)>3||bad/samples>.05)throw failure('E-OUT-01','The visual copy did not pass rendered readback verification.','retry-job')
 }finally{a?.close();b?.close();if(first)first.c.width=first.c.height=0;if(second)second.c.width=second.c.height=0}
}
export async function rasterOverlay(base:Source,top:Source,settings:Options,signal=new AbortController().signal){
 let first:Input|undefined,second:Input|undefined
 const config={...settings}
 const cancelled=()=>signal.aborted
 try{
  signal.throwIfAborted()
  checkSources(base,top)
  first=await inspectOrdinary({displayName:base.displayName,bytes:new Uint8Array(base.bytes)},signal)
  second=await inspectOrdinary({displayName:top.displayName,bytes:new Uint8Array(top.bytes)},signal)
  let mapping:number[]
  try{mapping=resolvePageMapping(first.pages.length,second.pages.length,config.pageMapping)}
  catch(e){throw failure('E-CONFIG-01',e instanceof Error?e.message:'Choose valid page mapping.','fix-field')}
  if([...first.pages,...second.pages].reduce((n,p)=>n+p.raster.width*p.raster.height,0)>limits.totalPixels)throw unsupported()
  let plan:(ReturnType<typeof placement>&{overlayPage:number})[]
  try{plan=first.pages.map((p,i)=>({...placement(p.geometry,second!.pages[mapping[i]-1].geometry,config),overlayPage:mapping[i]}))}
  catch(e){if(e instanceof Error&&e.message.startsWith('Overlay would extend'))throw failure('E-CONFIG-01','Overlay would extend outside a base page. Reduce scale or offsets.','fix-field');throw failure('E-CONFIG-01','Choose valid opacity, scale, offsets, alignment and color channels.','fix-field')}
  const output=await PDFDocument.create({updateMetadata:false}),frames:Uint8Array[]=[]
  let total=0
  for(let i=0;i<plan.length;i++){
   signal.throwIfAborted()
   const a=first.pages[i],p=plan[i],b=second.pages[p.overlayPage-1],w=a.raster.width,h=a.raster.height
   const frame=canvas(w,h)
   try{
    frame.g.fillStyle='#fff';frame.g.fillRect(0,0,w,h)
    const basePng=await renderPdfPageImage(first.reader,a.raster,options,{isCancelled:cancelled});signal.throwIfAborted()
    await draw(frame.g,basePng,a,config.baseColor,0,0,w,h,1)
    const topPng=await renderPdfPageImage(second.reader,b.raster,options,{isCancelled:cancelled});signal.throwIfAborted()
    const sx=w/a.geometry.width,sy=h/a.geometry.height
    await draw(frame.g,topPng,b,config.topColor,p.x*sx,(a.geometry.height-p.y-p.h)*sy,p.w*sx,p.h*sy,config.opacity)
    signal.throwIfAborted()
    const png=await encode(frame.c);total+=png.length;if(total>limits.outputBytes)throw failure('E-PROC-02','The visual copy exceeds 20 MiB. Use smaller pages.','reduce-scope')
    frames.push(png)
    const image=await output.embedPng(png)
    if(image.width!==w||image.height!==h)throw failure('E-OUT-01','Visual frame dimensions did not verify.','retry-job')
    output.addPage([a.geometry.width,a.geometry.height]).drawImage(image,{x:0,y:0,width:a.geometry.width,height:a.geometry.height})
   }finally{frame.c.width=frame.c.height=0}
  }
  signal.throwIfAborted()
  const bytes=await output.save()
  if(bytes.length>limits.outputBytes)throw failure('E-PROC-02','The visual copy exceeds 20 MiB. Use smaller pages.','reduce-scope')
  const reader=await openDocument(bytes,{strict:true,quiet:true,signal,maxPages:limits.pages,maxBytes:limits.outputBytes,maxCanvasBytes:limits.pixels*4})
  try{
   if(reader.numPages!==first.pages.length)throw failure('E-OUT-01','Visual copy page count did not verify.','retry-job')
   for(let i=0;i<reader.numPages;i++){
    signal.throwIfAborted()
    const page=await reader.getPage(i+1) as unknown as PDFPageProxy
    let planned:PdfImagePagePlan
    try{
     const v=page.getViewport({scale:1}),g=first.pages[i].geometry
     if(page.rotate!==0||page.userUnit!==1||Math.abs(v.width-g.width)>.01||Math.abs(v.height-g.height)>.01)throw failure('E-OUT-01','Visual copy geometry did not verify.','retry-job')
     planned=planPdfImagePage(page as unknown as Parameters<typeof planPdfImagePage>[0],i+1,verifyOptions)
     if(planned.width!==first.pages[i].raster.width||planned.height!==first.pages[i].raster.height)throw failure('E-OUT-01','Visual copy raster dimensions did not verify.','retry-job')
    }finally{page.cleanup()}
    const actual=await renderPdfPageImage(reader,planned,verifyOptions,{isCancelled:cancelled});signal.throwIfAborted()
    await verifyFrame(frames[i],actual,planned.width,planned.height)
   }
  }finally{await reader.destroy()}
  signal.throwIfAborted()
  return {plan,output:await verifyOutput({name:'visual-raster-overlay.pdf',mimeType:'application/pdf',bytes,expectedPages:plan.length})}
 }catch(e){if(signal.aborted)signal.throwIfAborted();if(e instanceof Error&&ownErrors.has(e))throw e;throw failure('E-PROC-02','The visual overlay could not be prepared. Choose smaller ordinary PDFs or retry.','retry-job')}
 finally{await Promise.all([first?.reader.destroy(),second?.reader.destroy()])}
}
