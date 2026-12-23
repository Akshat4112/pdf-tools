/** Visual-only facing-page split using two complementary crop boxes per source page. */
import { inspectCropSource } from './cropFlow'
import { cropDisplaySize, insetCropPage, NO_MARGINS, type CropPage } from './cropPlan'
import { loadWritable } from '../engines/pdflib'
import { CancelledError, runJob, type JobEvents } from '../jobs/orchestrator'
import { QUOTAS, toolError } from '../registry'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { validateFile } from '../validation/validate'
import { readableOutputStem } from '../security/fileNames'

export type FacingOrder = 'left-right' | 'right-left'
export interface FacingSettings { divider: number; gutter: number; order: FacingOrder }
export interface FacingPart { sourcePage: number; side: 'left' | 'right'; geometry: CropPage }
export interface FacingInput { file: { displayName: string; bytes: Uint8Array }; settings: FacingSettings }

const MAX_SPREADS = Math.floor(QUOTAS.maxPages / 2)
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
      const {PDFDocument}=await import('pdf-lib')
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
      return verifyOutput({name:`${readableOutputStem(meta.displayName,'document')}-facing-pages.pdf`,mimeType:'application/pdf',bytes,expectedPages:plan.length})
    } finally {clearInterval(timer)}
  },events)
}
