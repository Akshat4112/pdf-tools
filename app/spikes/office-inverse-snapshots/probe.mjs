import { getDocument, GlobalWorkerOptions, PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { PDF_DOCUMENT_SAFETY } from '../../src/security/pdfPolicy.ts'
import { groupManualGrid } from '../../spike/pt-conv-004/manual-grid.mjs'
import { createReviewedTable } from '../../spike/pt-conv-004/reviewed-table.mjs'
import { planSlideImage } from '../../../spike/pt-conv-005/slide-image-plan.mjs'
import { packageReviewedWorkbook, packageSnapshots } from './packages.mjs'

const HASHES=Object.freeze({
  grid:'1eb9b30f328cf2f31c90b11e982180d5d979812e29954d031fd4d01c492901f2',
  merged:'7f2862f64bce2fa62b355baa774bedc33c9cb56e9850f117782279195325ae8d',
  mixed:'c87160beb83f6523ffd4fb5fd5a73f73a0bb9d6af29e392fc3a1eee89b3f81a6',
  scan:'064b44d73d1f8c8b879c986eb2b48f422e3b04ba4ed1e64a72bca346aa531c31',
})
const MAX_DOC=2*1024*1024, MAX_PAGES=6, MAX_SIDE=2048, MAX_PIXELS=2_000_000, MAX_TOTAL_PIXELS=4_000_000
const GRID={x:[48,210,372,564],y:[48,96,144,192],pageWidth:612,pageHeight:792}
const fail=message=>{throw Error(message)}
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
let worker

export async function initialize() {
  GlobalWorkerOptions.workerSrc='/_office-snapshot-assets/worker.mjs'
  worker=new PDFWorker({verbosity:0})
  await worker.promise
}
export function dispose(){worker?.destroy();worker=undefined}

function checkAbort(signal){if(signal?.aborted) fail('cancelled before result')}
async function withFixture(bytes, admitted, signal, operation) {
  checkAbort(signal)
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>MAX_DOC||!admitted.includes(await sha(bytes))) fail('fixture refused')
  checkAbort(signal)
  if(!worker) fail('initialize synthetic worker first')
  const task=getDocument({data:bytes.slice(),worker,verbosity:0,stopAtErrors:true,...PDF_DOCUMENT_SAFETY,
    useSystemFonts:false,disableFontFace:true,standardFontDataUrl:location.origin+'/_office-snapshot-assets/fonts/'})
  try{
    const doc=await task.promise
    if(doc.numPages<1||doc.numPages>MAX_PAGES) fail('fixture page budget')
    const result=await operation(doc)
    checkAbort(signal)
    return result
  }finally{await task.destroy()}
}

async function textSpans(page) {
  // Standard reader also works where ReadableStream async iteration is unavailable.
  const reader=page.streamTextContent({disableNormalization:true}).getReader(), spans=[]
  let done=false,count=0
  try{
    while(!done){
      const next=await reader.read();done=next.done
      if(done) continue
      for(const item of next.value.items){
        if(!item.str?.trim()) continue
        if(++count>1000||item.str.length>500||!Array.isArray(item.transform)||item.transform.length!==6||!item.transform.every(Number.isFinite)) fail('fixture text budget')
        const [a,b,c,d,x,y]=item.transform
        spans.push({text:item.str,x,y:GRID.pageHeight-y,width:item.width,
          horizontal:a>0&&d>0&&Math.abs(b)<=0.01&&Math.abs(c)<=0.01,direction:item.dir})
      }
    }
    return spans
  }finally{if(!done) await reader.cancel().catch(()=>{});reader.releaseLock()}
}

export async function extractReviewedGrid(bytes) {
  return withFixture(bytes,[HASHES.grid,HASHES.merged,HASHES.scan],null,async doc=>{
    if(doc.numPages!==1) fail('single-page grid only')
    const page=await doc.getPage(1)
    try{
      // Check exact expected geometry; a scan has a different page size and
      // is refused by the manual-grid admission rather than inferred as cells.
      if(page.rotate!==0||page.view.length!==4||page.view.some((v,i)=>v!==[0,0,612,792][i])) fail('unsupported manual grid geometry')
      const grouped=groupManualGrid({...GRID,spans:await textSpans(page)})
      if(grouped.status!=='candidate') fail(grouped.reason)
      const review=createReviewedTable(), token=review.begin(), view=review.complete(token,grouped)
      if(!view||grouped.outside!==0) fail('manual grid requires source review')
      return {review,view,assigned:grouped.assigned,rows:view.rows}
    }finally{page.cleanup()}
  })
}
export { packageReviewedWorkbook }

const pngFromCanvas=canvas=>new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?blob.arrayBuffer().then(buffer=>resolve(new Uint8Array(buffer)),reject):reject(Error('PNG encoding failed')),'image/png'))
function pngSize(bytes) {
  if(bytes.length<24||bytes.length>2*1024*1024||![137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)) fail('invalid snapshot PNG')
  const hdr=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  return [hdr.getUint32(16),hdr.getUint32(20)]
}
// Diagnostic-only: fixed, authored fixture coordinates, never raw image data.
function orientationProbe(context,width,height) {
  const points={blueTop:[40,100],blueMirrored:[40,height-101],lineNearTop:[40,48],lineNearBottom:[40,height-49],margin:[5,5]}
  return Object.fromEntries(Object.entries(points).map(([name,[x,y]])=>[name,{x,y,rgba:Array.from(context.getImageData(x,y,1,1).data)}]))
}
export async function renderSnapshots(bytes,{signal,orientationDiagnostic=false}={}) {
  return withFixture(bytes,[HASHES.mixed,HASHES.scan],signal,async doc=>{
    const images=[], inspection=[], orientationSamples=[]
    let totalPixels=0
    for(let i=1;i<=doc.numPages;i++){
      checkAbort(signal)
      const page=await doc.getPage(i),canvas=document.createElement('canvas')
      let render
      try{
        const base=page.getViewport({scale:1}),plan=planSlideImage({widthPt:base.width,heightPt:base.height,dpi:72,maxSide:MAX_SIDE,maxPixels:MAX_PIXELS})
        totalPixels+=plan.pixelWidth*plan.pixelHeight
        if(totalPixels>MAX_TOTAL_PIXELS) fail('synthetic total pixel budget')
        canvas.width=plan.pixelWidth;canvas.height=plan.pixelHeight
        const context=canvas.getContext('2d',{alpha:false})
        if(!context) fail('canvas unavailable')
        render=page.render({canvas,canvasContext:context,viewport:page.getViewport({scale:plan.scale}),background:'#ffffff'})
        const abort=()=>render.cancel()
        signal?.addEventListener('abort',abort,{once:true})
        try{await render.promise}finally{signal?.removeEventListener('abort',abort)}
        checkAbort(signal)
        // The default path does not read canvas pixels before encoding.
        const before=orientationDiagnostic?orientationProbe(context,canvas.width,canvas.height):null
        const png=await pngFromCanvas(canvas)
        if(orientationDiagnostic) orientationSamples.push({page:i,before,after:orientationProbe(context,canvas.width,canvas.height)})
        const [width,height]=pngSize(png)
        if(width!==plan.pixelWidth||height!==plan.pixelHeight) fail('snapshot dimension mismatch')
        images.push({png,picture:plan.picture})
        inspection.push({page:i,pixelWidth:width,pixelHeight:height,pngSha256:await sha(png),picture:plan.picture})
      }finally{canvas.width=0;canvas.height=0;page.cleanup()}
    }
    checkAbort(signal)
    return {bytes:packageSnapshots(images),inspection,...(orientationDiagnostic?{orientationSamples}:{})}
  })
}
