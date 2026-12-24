import type {PDFPageProxy} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {openDocument} from '../engines/pdfjs'
import {loadWritable} from '../engines/pdflib'
import {assertDeleteCopySupported,assertPageCopyGraph} from '../engines/pageCopyGuard'
import {CancelledError,runJob,type JobEvents} from '../jobs/orchestrator'
import {verifyOutput,type VerifiedOutput} from '../outputs/verify'
import {toolError} from '../registry'
import {validateFile} from '../validation/validate'
import {readableOutputStem} from '../security/fileNames'
import {HEADER_FOOTER_LIMITS,planHeaderFooter,validateHeaderFooter,type HeaderFooterOptions,type HeaderFooterPage} from './headerFooterPlan'
import type {OverlayViewport} from './overlayPlan'
export interface HeaderFooterInput {file:{displayName:string;bytes:Uint8Array};options:HeaderFooterOptions}
export interface HeaderFooterResult {pages:HeaderFooterPage[];output:VerifiedOutput}
type Run={str:string;transform:number[];width:number;height:number}
type Evidence={view:OverlayViewport;geometry:string;rotate:number;runs:Run[]}
const unsupported=()=>toolError('E-CONFIG-01','Use unsigned static PDFs with ordinary page geometry and no annotations, forms, layers or interactive structures.','retry-file')
const failed=()=>toolError('E-OUT-01','The copy did not pass independent text/geometry verification. No download prepared.','retry-job')
async function readEvidence(bytes:Uint8Array,signal:AbortSignal,check:()=>void){
 const pdf=await openDocument(bytes,{strict:true,quiet:true,signal,maxPages:HEADER_FOOTER_LIMITS.pages,maxBytes:HEADER_FOOTER_LIMITS.bytes}),result:Evidence[]=[]
 let count=0,chars=0
 try{for(let i=1;i<=pdf.numPages;i++){
   check();const page=await pdf.getPage(i) as unknown as PDFPageProxy
   try{if(page.userUnit!==1||![0,90,180,270].includes(page.rotate)||(await page.getAnnotations()).length)throw unsupported()
     const view=page.getViewport({scale:1}) as OverlayViewport
     if(![view.width,view.height].every(n=>Number.isFinite(n)&&n>0&&n<=HEADER_FOOTER_LIMITS.side))throw unsupported()
     const runs:Run[]=[],reader=page.streamTextContent().getReader()
     try{for(;;){check();const next=await reader.read();if(next.done)break;for(const item of next.value.items){if(!('str' in item)||!item.str.trim())continue;count++;chars+=item.str.length;if(count>HEADER_FOOTER_LIMITS.totalRuns||chars>HEADER_FOOTER_LIMITS.totalChars)throw toolError('E-INPUT-04','The text verification exceeds its local review limit.','reduce-scope');runs.push({str:item.str,transform:[...item.transform],width:item.width,height:item.height})}}}
     finally{try{await reader.cancel()}catch{/* task may be gone */}reader.releaseLock()}
     result.push({view,geometry:JSON.stringify([page.view,page.rotate,page.userUnit]),rotate:page.rotate,runs})
   }finally{page.cleanup()}
 }}finally{await pdf.destroy()}
 return result
}
const close=(a:number,b:number)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<.15
export function startHeaderFooter(input:HeaderFooterInput,events:JobEvents={}){
 const request={file:{...input.file},options:{...input.options,templates:{...input.options.templates}}}
 return runJob('header-footer-prototype',request,async(req,ctx):Promise<HeaderFooterResult>=>{
  const controller=new AbortController(),timer=setInterval(()=>{if(ctx.isCancelled())controller.abort()},20),check=()=>{if(ctx.isCancelled())throw new CancelledError()}
  try{check();validateHeaderFooter(req.options)
    if(req.file.bytes.length>HEADER_FOOTER_LIMITS.bytes)throw toolError('E-INPUT-04','Choose a PDF up to 20 MiB.','reduce-scope')
    const metadata=validateFile(req.file.displayName,req.file.bytes,'pdf'),lib=await import('pdf-lib'),doc=await loadWritable(req.file.bytes,{updateMetadata:false}),N=lib.PDFName.of
    assertDeleteCopySupported(doc,lib)
    if(doc.getPageCount()<1||doc.getPageCount()>HEADER_FOOTER_LIMITS.pages||doc.getPages().some(p=>{const raw=p.node.get(N('Annots')),val=raw&&doc.context.lookup(raw);return Boolean(raw&&(!(val instanceof lib.PDFArray)||val.size()>0))||['AA','AF','StructParents','Group','Dur','Trans'].some(k=>p.node.has(N(k))) }))throw unsupported()
    assertPageCopyGraph(doc,doc.getPageIndices(),lib)
    const original=await readEvidence(req.file.bytes,controller.signal,check);if(original.length!==doc.getPageCount())throw unsupported()
    const [{default:fontkit},{OVERLAY_FONT_BASE64}]=await Promise.all([import('@pdf-lib/fontkit'),import('../assets/overlayFont')])
    doc.registerFontkit(fontkit);const font=await doc.embedFont(Uint8Array.from(atob(OVERLAY_FONT_BASE64),c=>c.charCodeAt(0)),{subset:true})
    const size=req.options.fontSize,ascent=font.heightAtSize(size,{descender:false}),height=font.heightAtSize(size,{descender:true})
    const pages=original.map((page,i)=>planHeaderFooter(page.view,page.rotate,i+1,original.length,metadata.displayName,req.options,{width:text=>font.widthOfTextAtSize(text,size),ascent,descent:height-ascent}))
    for(const [i,page] of pages.entries()){
      check();const target=doc.getPage(i)
      for(const mark of page.marks){const p=mark.placement;target.pushOperators(lib.pushGraphicsState(),lib.concatTransformationMatrix(...p.matrix));target.drawText(mark.text,{font,size,x:p.x,y:p.y,color:lib.rgb(.09,.09,.09)});target.pushOperators(lib.popGraphicsState())}
      ctx.reportProgress(.3+.3*(i+1)/pages.length,'Adding reviewed-position marks…');await new Promise(resolve=>setTimeout(resolve,0))
    }
    check();const bytes=await doc.save({updateFieldAppearances:false});check();if(bytes.length>HEADER_FOOTER_LIMITS.bytes)throw toolError('E-PROC-02','The output exceeds 20 MiB. Reduce the input.','reduce-scope')
    const actual=await readEvidence(bytes,controller.signal,check);if(actual.length!==original.length)throw failed()
    for(const [i,page] of actual.entries()){
      check();const prior=original[i];if(page.geometry!==prior.geometry)throw failed()
      const remaining=[...page.runs]
      for(const run of prior.runs){const index=remaining.findIndex(r=>r.str===run.str&&r.transform.every((v,k)=>close(v,run.transform[k]))&&close(r.width,run.width)&&close(r.height,run.height));if(index<0)throw failed();remaining.splice(index,1)}
      const m=page.view.transform
      for(const mark of pages[i].marks){const p=mark.placement,index=remaining.findIndex(r=>{const x=r.transform[4],y=r.transform[5];return r.str===mark.text&&close(m[0]*x+m[2]*y+m[4],p.x)&&close(m[1]*x+m[3]*y+m[5],page.view.height-p.y)})
        if(index<0)throw failed();remaining.splice(index,1)}
      if(remaining.length)throw failed()
    }
    check();return {pages,output:await verifyOutput({name:readableOutputStem(metadata.displayName,'document')+'-header-footer.pdf',mimeType:'application/pdf',bytes,expectedPages:pages.length})}
  }finally{clearInterval(timer)}
 },events)
}
