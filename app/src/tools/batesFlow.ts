import { concatTransformationMatrix,degrees,popGraphicsState,pushGraphicsState,rgb,PDFName,PDFArray,type PDFDocument } from 'pdf-lib'
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument } from '../engines/pdfjs'
import { loadWritable } from '../engines/pdflib'
import { CancelledError,runJob,type JobEvents } from '../jobs/orchestrator'
import { buildZip,verifyOutput,type VerifiedOutput } from '../outputs/verify'
import { toolError } from '../registry'
import { validateFile } from '../validation/validate'
import { overlayPlacement,type OverlayViewport } from './overlayPlan'
import { BATES_LIMITS,assertNoBatesCollision,batesOverlay,planBates,searchableText,type BatesEntry,type BatesOptions } from './batesPlan'

export interface BatesInput {files:Array<{displayName:string;bytes:Uint8Array}>;options:BatesOptions;reviewOnly?:boolean}
export interface BatesResult {plan:BatesEntry[];output?:VerifiedOutput}
type Run={str:string;transform:number[]}
type PageRead={view:OverlayViewport;geometry:string;text:string;runs:Run[]}
const N=PDFName.of
const unsupported=()=>toolError('E-CONFIG-01','Use unsigned, static PDFs without existing annotations, interactive content or layers. No batch copy was prepared.','retry-file')
const failed=()=>toolError('E-OUT-01','A Bates copy did not pass independent text or geometry verification. No batch download was prepared.','retry-job')
async function readPage(page:PDFPageProxy,check:()=>void):Promise<PageRead>{
  const reader=page.streamTextContent().getReader()
  const runs:Run[]=[];let count=0
  try{
    for(;;){check();const next=await reader.read();if(next.done)break
      for(const item of next.value.items){if(!('str' in item))continue;count+=item.str.length
        if(count>BATES_LIMITS.pageCharacters||runs.length>20_000)throw toolError('E-INPUT-04','A page exceeds the searchable-text review limit. Split or reduce this batch.','show-limits')
        runs.push({str:item.str,transform:[...item.transform]})
      }
    }
    const view=page.getViewport({scale:1}) as OverlayViewport
    return {view,geometry:JSON.stringify([page.view,page.rotate,page.userUnit]),text:searchableText(runs.map(r=>r.str).join('')),runs}
  }finally{try{await reader.cancel()}catch{/* task may already be destroyed */}reader.releaseLock();page.cleanup()}
}
function assertStatic(doc:PDFDocument){
  if(['AcroForm','Perms','OpenAction','AA','Names','AF','StructTreeRoot','Collection','OCProperties','Outlines'].some(key=>doc.catalog.has(N(key))))throw unsupported()
  if(doc.getPages().some(page=>{const annots=page.node.get(N('Annots'));const resolved=annots&&doc.context.lookup(annots);return Boolean(annots&&(!(resolved instanceof PDFArray)||resolved.size()>0))||['AA','AF','StructParents','Group'].some(key=>page.node.has(N(key))) }))throw unsupported()
}
async function documentEvidence(bytes:Uint8Array,signal:AbortSignal,check:()=>void){
  const reader=await openDocument(bytes,{strict:true,quiet:true,signal,maxPages:BATES_LIMITS.pages})
  const pages:PageRead[]=[];let chars=0,runCount=0
  try{
    for(let i=1;i<=reader.numPages;i++){check();const page=await reader.getPage(i) as unknown as PDFPageProxy
      if(page.userUnit!==1||![0,90,180,270].includes(page.rotate)) {page.cleanup();throw unsupported()}
      const result=await readPage(page,check);chars+=result.text.length;runCount+=result.runs.length
      if(chars>BATES_LIMITS.totalCharacters||runCount>100_000)throw toolError('E-INPUT-04','Batch text review exceeds its limit. Reduce the batch.','show-limits')
      pages.push(result)
    }
    return pages
  }finally{await reader.destroy()}
}
function snapshot(input:BatesInput):BatesInput{return {files:input.files.map(file=>({...file})),options:{...input.options},reviewOnly:input.reviewOnly}}
export function startBates(input:BatesInput,events:JobEvents={}){
  return runJob('batch-bates',snapshot(input),async(request,ctx):Promise<BatesResult>=>{
    const controller=new AbortController(),timer=setInterval(()=>{if(ctx.isCancelled())controller.abort()},20)
    const check=()=>{if(ctx.isCancelled())throw new CancelledError()}
    try{
      check();const settings=batesOverlay(request.options)
      if(request.files.length<2||request.files.length>BATES_LIMITS.files||request.files.reduce((n,f)=>n+f.bytes.byteLength,0)>BATES_LIMITS.bytes)
        throw toolError('E-INPUT-04','Choose 2–20 PDFs with at most 50 MiB combined.','show-limits')
      const evidence:PageRead[][]=[];let totalPages=0,totalChars=0
      for(const [index,file] of request.files.entries()){
        validateFile(file.displayName,file.bytes,'pdf')
        const doc=await loadWritable(file.bytes,{updateMetadata:false});assertStatic(doc)
        const pages=await documentEvidence(file.bytes,controller.signal,check)
        if(doc.getPageCount()!==pages.length||!pages.length)throw unsupported()
        totalPages+=pages.length;totalChars+=pages.reduce((n,p)=>n+p.text.length,0)
        if(totalPages>BATES_LIMITS.pages||totalChars>BATES_LIMITS.totalCharacters)throw toolError('E-INPUT-04','The batch exceeds its page or searchable-text limit.','show-limits')
        evidence.push(pages.map(page=>({...page,runs:[]})))
        ctx.reportProgress(.3*(index+1)/request.files.length,'Inspecting the ordered source files…')
      }
      const plan=planBates(request.files.map((file,index)=>({name:file.displayName,pages:evidence[index].length})),request.options)
      assertNoBatesCollision(plan,evidence.flatMap(pages=>pages.map(page=>page.text)))
      check()
      if(request.reviewOnly)return {plan}
      const [{default:fontkit},{OVERLAY_FONT_BASE64}]=await Promise.all([import('@pdf-lib/fontkit'),import('../assets/overlayFont')])
      const fontBytes=Uint8Array.from(atob(OVERLAY_FONT_BASE64),c=>c.charCodeAt(0)),entries:VerifiedOutput[]=[]
      let outputBytes=0
      for(const entry of plan){
        check();const file=request.files[entry.index],doc=await loadWritable(file.bytes,{updateMetadata:false});assertStatic(doc)
        doc.registerFontkit(fontkit);const font=await doc.embedFont(fontBytes,{subset:true})
        const ascent=font.heightAtSize(settings.fontSize,{descender:false}),height=font.heightAtSize(settings.fontSize,{descender:true})
        const placements=entry.labels.map((label,i)=>overlayPlacement(evidence[entry.index][i].view,font.widthOfTextAtSize(label,settings.fontSize),ascent,height-ascent,settings))
        for(const [i,label] of entry.labels.entries()){
          check();const page=doc.getPage(i),p=placements[i]
          page.pushOperators(pushGraphicsState(),concatTransformationMatrix(...p.matrix))
          page.drawText(label,{font,size:settings.fontSize,x:p.x,y:p.y,rotate:degrees(0),color:rgb(23/255,23/255,23/255)})
          page.pushOperators(popGraphicsState())
        }
        check();const bytes=await doc.save({updateFieldAppearances:false})
        outputBytes+=bytes.byteLength
        if(outputBytes>BATES_LIMITS.bytes)throw toolError('E-PROC-02','The combined output is over 50 MiB. Reduce the batch.','reduce-scope')
        const actual=await documentEvidence(bytes,controller.signal,check)
        if(actual.length!==entry.pages)throw failed()
        for(const [i,page] of actual.entries()){
          check();const old=evidence[entry.index][i],label=entry.labels[i],p=placements[i]
          if(page.geometry!==old.geometry||page.view.width!==old.view.width||page.view.height!==old.view.height)throw failed()
          const runs=page.runs.filter(run=>run.str===label)
          if(runs.length!==1||searchableText(page.runs.filter(run=>run!==runs[0]).map(run=>run.str).join(''))!==old.text)throw failed()
          const transform=runs[0].transform,m=page.view.transform,x=transform[4],y=transform[5]
          const vx=m[0]*x+m[2]*y+m[4],vy=m[1]*x+m[3]*y+m[5]
          if(!Number.isFinite(vx)||!Number.isFinite(vy)||Math.abs(vx-p.x)>.15||Math.abs(vy-(page.view.height-p.y))>.15)throw failed()
        }
        entries.push(await verifyOutput({name:entry.outputName,mimeType:'application/pdf',bytes,expectedPages:entry.pages}))
        ctx.reportProgress(.3+.6*(entry.index+1)/plan.length,'Verified a numbered copy…')
      }
      check();const zipped=await buildZip(entries)
      if(zipped.length>BATES_LIMITS.bytes)throw toolError('E-PROC-02','The archive exceeds 50 MiB. Reduce the batch.','reduce-scope')
      const {ZipReader,Uint8ArrayReader}=await import('@zip.js/zip.js')
      const zipReader=new ZipReader(new Uint8ArrayReader(zipped),{useWebWorkers:false})
      try{
        const readback=await zipReader.getEntries()
        if(readback.length!==entries.length||readback.some((entry,i)=>entry.directory||entry.filename!==entries[i].name||entry.uncompressedSize!==entries[i].bytes.length))throw failed()
      }finally{await zipReader.close()}
      const output=await verifyOutput({name:'batch-bates-numbered.zip',mimeType:'application/zip',bytes:zipped})
      check();return {plan,output}
    }finally{clearInterval(timer)}
  },events)
}
