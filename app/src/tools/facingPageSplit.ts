/** Visual-only facing-page split using two complementary crop boxes per source page. */
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { inspectCropSource } from './cropFlow'
import { openDocument } from '../engines/pdfjs'
import { parsedRewriteHazard, independentContentEvidence, MAX_DOCUMENT_EVIDENCE } from '../engines/pdfRewriteSafety'
import { cropDisplaySize, insetCropPage, NO_MARGINS, type CropPage } from './cropPlan'
import { loadWritable } from '../engines/pdflib'
import { assertPageCopyGraph } from '../engines/pageCopyGuard'
import { CancelledError, runJob, type JobEvents } from '../jobs/orchestrator'
import { QUOTAS, toolError } from '../registry'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { validateFile } from '../validation/validate'
import { readableOutputStem } from '../security/fileNames'

export type FacingOrder = 'left-right' | 'right-left'
export interface FacingSettings { divider: number; gutter: number; order: FacingOrder }
export interface FacingPart { sourcePage: number; side: 'left' | 'right'; geometry: CropPage }
export interface FacingInput { file: { displayName: string; bytes: Uint8Array }; settings: FacingSettings }

const MAX_SPREADS = 20 // per-spread independent appearance verification budget
const unsupported = () => toolError('E-CONFIG-01', 'Facing-page splitting supports plain unsigned PDFs without interactive, tagged, layered or print-production features. Choose a simple scan copy.', 'retry-file')

export function facingPlan(source: readonly CropPage[], settings: FacingSettings): FacingPart[] {
  const { divider, gutter, order } = settings
  if (source.length < 1 || source.length > MAX_SPREADS) {
    throw toolError('E-INPUT-04', `Choose 1 to ${MAX_SPREADS} source spreads; the output has two pages per spread.`, 'show-limits')
  }
  if (![divider,gutter].every(Number.isFinite) || divider <= 0 || divider >= 100 || gutter < 0 ||
    divider - gutter / 2 <= 0 || divider + gutter / 2 >= 100 || !['left-right','right-left'].includes(order)) {
    throw toolError('E-CONFIG-01', 'Set a divider between 0 and 100% and a gutter that leaves both halves visible.', 'fix-field')
  }
  return source.flatMap((page,index) => {
    const { width } = cropDisplaySize(page)
    const leftWidth = width * (divider - gutter / 2) / 100
    const rightWidth = width * (100 - divider - gutter / 2) / 100
    const left: FacingPart = { sourcePage:index+1, side:'left', geometry:insetCropPage(page,{...NO_MARGINS,right:width-leftWidth},index) }
    const right: FacingPart = { sourcePage:index+1, side:'right', geometry:insetCropPage(page,{...NO_MARGINS,left:width-rightWidth},index) }
    return order === 'left-right' ? [left,right] : [right,left]
  })
}

async function loadSimpleScan(bytes:Uint8Array) {
  const pdf=await loadWritable(bytes,{updateMetadata:false})
  const hazard=parsedRewriteHazard(pdf)
  if(hazard==='signature-indicator')throw toolError('E-CONFIG-01','This PDF contains a digital signature indicator. Use an unsigned copy.','retry-file')
  if(hazard)throw toolError('E-CONFIG-01','The PDF source stream or object structure cannot be safely rewritten. Choose a different scan.','retry-file')
  const { PDFName, PDFArray }=await import('pdf-lib')
  const key=PDFName.of
  // New page-only copy cannot preserve these document-level features.
  const excluded=['AcroForm','Perms','Names','Dests','Outlines','OCProperties','StructTreeRoot','MarkInfo','PageLabels','OpenAction','AA','Collection','AF','OutputIntents','ViewerPreferences','Threads','PieceInfo','Requirements','Legal','SpiderInfo']
  try {
    if (excluded.some(name=>pdf.catalog.has(key(name)))) throw unsupported()
    for (const page of pdf.getPages()) {
      if (['AA','AF','PieceInfo','BleedBox','TrimBox','ArtBox','Dur','Trans'].some(name=>page.node.has(key(name)))) throw unsupported()
      if (page.node.has(key('Annots'))) {
        const annots=page.node.lookupMaybe(key('Annots'),PDFArray)
        if (!annots || annots.size()) throw unsupported()
      }
    }
  } catch { throw unsupported() }
  return pdf
}

export async function inspectFacingSource(bytes: Uint8Array, signal: AbortSignal): Promise<CropPage[]> {
  const pages=await inspectCropSource(bytes,signal)
  if (pages.length>MAX_SPREADS) throw toolError('E-INPUT-04',`Choose 1 to ${MAX_SPREADS} source spreads; the output has two pages per spread.`,'show-limits')
  if (signal.aborted) throw new CancelledError()
  const src=await loadSimpleScan(bytes)
  if (src.getPageCount()!==pages.length) throw toolError('E-INPUT-03','The PDF readers disagree on the page count.','retry-file')
  return pages
}

const invalidAppearance=()=>toolError('E-OUT-01','The facing-page split did not pass independent content and appearance verification.','retry-job')
async function drawHalf(page:PDFPageProxy,scale:number,w:number,h:number,offset:number,check:()=>void):Promise<Uint8ClampedArray>{
  check()
  const canvas=typeof document==='undefined'?new OffscreenCanvas(w,h):document.createElement('canvas')
  canvas.width=w;canvas.height=h
  const context=canvas.getContext('2d',{willReadFrequently:true})
  if(!context||!('getImageData' in context))throw invalidAppearance()
  try{
    await page.render({canvas,canvasContext:context,viewport:page.getViewport({scale}),transform:[1,0,0,1,-offset,0],background:'#fff'} as unknown as Parameters<PDFPageProxy['render']>[0]).promise
    check()
    return context.getImageData(0,0,w,h).data
  }finally{canvas.width=0;canvas.height=0}
}
function verifyPixels(before:Uint8ClampedArray,after:Uint8ClampedArray,w:number,h:number){
  if(before.length!==after.length||before.length!==w*h*4)throw invalidAppearance()
  // The cut may be subpixel-aligned. Check all interior pixels without
  // comparing the fractional outermost edge row/column.
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=(y*w+x)*4
    for(let k=0;k<4;k++)if(Math.abs(before[i+k]-after[i+k])>1)throw invalidAppearance()
  }
}
async function verifyFacingContent(input:Uint8Array,output:Uint8Array,source:CropPage[],plan:FacingPart[],check:()=>void,signal:AbortSignal){
  // Text extraction intentionally clips to CropBox. Verify full original text
  // separately by restoring the input visible boxes in a temporary copy of
  // the *saved output*, never reinserting any source content. No such copy
  // is returned, stored or offered.
  const restoredDoc=await loadWritable(output,{updateMetadata:false})
  if(parsedRewriteHazard(restoredDoc,check))throw invalidAppearance()
  if(restoredDoc.getPageCount()!==plan.length)throw invalidAppearance()
  for(let i=0;i<plan.length;i++){
    check()
    const page=restoredDoc.getPage(i),[x0,y0,x1,y1]=source[plan[i].sourcePage-1].box
    page.setMediaBox(x0,y0,x1-x0,y1-y0);page.setCropBox(x0,y0,x1-x0,y1-y0)
  }
  const restoredBytes=await restoredDoc.save({updateFieldAppearances:false})
  if(restoredBytes.length>QUOTAS.maxInputBytes)throw invalidAppearance()
  const before=await openDocument(input,{strict:true,signal,quiet:true,maxCanvasBytes:4_000_000})
  let restored:Awaited<ReturnType<typeof openDocument>>|undefined
  let after:Awaited<ReturnType<typeof openDocument>>|undefined
  try{
    restored=await openDocument(restoredBytes,{strict:true,signal,quiet:true,maxCanvasBytes:4_000_000})
    if(restored.numPages!==plan.length||before.numPages*2!==plan.length)throw invalidAppearance()
    let evidenceBytes=0
    const operators:string[]=[]
    for(let i=0;i<plan.length;i+=2){
      check()
      const a=await before.getPage(plan[i].sourcePage) as unknown as PDFPageProxy
      try{
        const expected=await independentContentEvidence(a,check)
        evidenceBytes+=expected.length
        if(evidenceBytes>MAX_DOCUMENT_EVIDENCE)throw invalidAppearance()
        operators.push(JSON.stringify(JSON.parse(expected)[1]))
        for(let j=0;j<2;j++){
          const b=await restored.getPage(i+j+1) as unknown as PDFPageProxy
          try{if(await independentContentEvidence(b,check)!==expected)throw invalidAppearance()}
          finally{b.cleanup()}
        }
      }finally{a.cleanup()}
    }
    await restored.destroy();restored=undefined
    after=await openDocument(output,{strict:true,signal,quiet:true,maxCanvasBytes:4_000_000})
    if(after.numPages!==plan.length)throw invalidAppearance()
    for(let i=0;i<plan.length;i+=2){
      check()
      const a=await before.getPage(plan[i].sourcePage) as unknown as PDFPageProxy
      try{
        const full=a.getViewport({scale:1})
        const scale=Math.min(1.5,720/Math.max(full.width,full.height))
        for(let j=0;j<2;j++){
          check()
          const target=plan[i+j],b=await after.getPage(i+j+1) as unknown as PDFPageProxy
          try{
            const evidence=await independentContentEvidence(b,check)
            // Actual cropped text can legitimately be shorter. Its complete
            // original text was independently verified in the restored copy.
            if(JSON.stringify(JSON.parse(evidence)[1])!==operators[i/2])throw invalidAppearance()
            if(typeof document==='undefined'&&typeof OffscreenCanvas==='undefined'&&(globalThis as {process?:{versions?:{node?:string}}}).process?.versions?.node)continue
            const view=b.getViewport({scale}),sourceView=a.getViewport({scale})
            const w=Math.ceil(view.width),h=Math.ceil(view.height)
            if(!Number.isFinite(w*h)||w<3||h<3||w*h>720*720)throw invalidAppearance()
            const offset=target.side==='right'?sourceView.width-view.width:0
            const original=await drawHalf(a,scale,w,h,offset,check)
            const saved=await drawHalf(b,scale,w,h,0,check)
            verifyPixels(original,saved,w,h)
          }finally{b.cleanup()}
        }
      }finally{a.cleanup()}
    }
  }catch(error){check();if(error instanceof CancelledError)throw error;throw invalidAppearance()}
  finally{await before.destroy();await restored?.destroy();await after?.destroy()}
}

export function startFacingSplit(input: FacingInput, events: JobEvents = {}) {
  const request={file:{...input.file},settings:{...input.settings}}
  return runJob('facing-page-split',request,async ({file,settings},ctx):Promise<VerifiedOutput>=>{
    const meta=validateFile(file.displayName,file.bytes,'pdf')
    const controller=new AbortController()
    const timer=setInterval(()=>{if(ctx.isCancelled())controller.abort()},20)
    const check=()=>{if(ctx.isCancelled())throw new CancelledError()}
    try {
      check()
      const source=await inspectFacingSource(file.bytes,controller.signal)
      const plan=facingPlan(source,settings)
      check()
      const inputPdf=await loadSimpleScan(file.bytes)
      const lib=await import('pdf-lib')
      const {PDFDocument}=lib
      for(let index=0;index<inputPdf.getPageCount();index++){check();assertPageCopyGraph(inputPdf,[index],lib)}
      const output=await PDFDocument.create({updateMetadata:false})
      // One copier shares immutable content/resources across the two page dictionaries.
      const pages=await output.copyPages(inputPdf,plan.map(part=>part.sourcePage-1))
      for (let i=0;i<pages.length;i++){
        check()
        const page=pages[i], [x0,y0,x1,y1]=plan[i].geometry.box
        // Both boxes match the intended page dimensions, but neither deletes
        // content streams, so hidden material remains recoverable.
        page.setMediaBox(x0,y0,x1-x0,y1-y0)
        page.setCropBox(x0,y0,x1-x0,y1-y0)
        output.addPage(page)
        ctx.reportProgress(.65*(i+1)/pages.length,'Preparing two visible pages from each spread…')
      }
      const bytes=await output.save({updateFieldAppearances:false})
      check()
      if(bytes.length>QUOTAS.maxInputBytes)throw toolError('E-PROC-02','The split copy exceeds the 50 MiB output limit. Use a smaller input.','reduce-scope')
      ctx.reportProgress(.8,'Verifying page count and geometry…')
      const actual=await inspectCropSource(bytes,controller.signal)
      if(actual.length!==plan.length || actual.some((page,i)=>{
        const wanted=plan[i].geometry
        return page.rotation!==wanted.rotation || page.userUnit!==wanted.userUnit || page.box.some((edge,j)=>Math.abs(edge-wanted.box[j])*page.userUnit>.001)
      })) throw toolError('E-OUT-01','The facing-page split did not pass independent page geometry verification.','retry-job')
      check()
      await verifyFacingContent(file.bytes,bytes,source,plan,check,controller.signal)
      check()
      return verifyOutput({name:`${readableOutputStem(meta.displayName,'document')}-facing-pages.pdf`,mimeType:'application/pdf',bytes,expectedPages:plan.length})
    } finally {clearInterval(timer)}
  },events)
}
