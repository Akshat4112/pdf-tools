import { describe, expect, it } from 'vitest'
import * as lib from 'pdf-lib'
import { writeFileSync } from 'node:fs'
import { loadWritable } from '../engines/pdflib'
import { assertPageCopyGraph } from '../engines/pageCopyGuard'
import { uprightMatrix } from '../tools/printLayoutPlan'
import { explicitSignatureFixture, indirectStreamLengthFixture } from './rewriteSafetyFixtures'
import { openDocument } from '../engines/pdfjs'
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { zlibSync } from 'fflate'
import { chunk, concat } from './imageFixtures'

// Synthetic-only evaluation. No production code, document-picker, or inference engine.
const N = lib.PDFName.of
const limits = { bytes: 2 * 1024 * 1024, pages: 8, side: 600, longHeight: 1800 }
const receipts = process.env.PDF_GEOMETRY399_RECEIPTS
const save = (name: string, bytes: Uint8Array) => { if (receipts) writeFileSync(`${receipts}/${name}.pdf`, bytes) }
const abort = (signal?: AbortSignal) => signal?.throwIfAborted()
async function saveBounded(pdf: lib.PDFDocument, signal?: AbortSignal, maxBytes=limits.bytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > limits.bytes) throw new Error('Evaluation output byte limit')
  abort(signal)
  const output = await pdf.save()
  abort(signal)
  if (output.length > maxBytes) throw new Error('Evaluation output byte limit')
  return output
}

async function source(bytes: Uint8Array, signal?: AbortSignal) {
  abort(signal)
  if (bytes.length > limits.bytes) throw new Error('Evaluation input byte limit')
  const pdf = await loadWritable(bytes, { updateMetadata: false })
  abort(signal)
  const pages = pdf.getPages()
  if (!pages.length || pages.length > limits.pages) throw new Error('Evaluation page count limit')
  if (pdf.catalog.keys().some(key => !['/Type','/Pages'].includes(key.toString()))) throw new Error('Evaluation static catalog only')
  for (const page of pages) {
    const { x, y, width, height } = page.getMediaBox(), crop = page.getCropBox()
    if (![width,height].every(n => Number.isInteger(n) && n > 0 && n <= limits.side) || x !== 0 || y !== 0 || crop.x !== x || crop.y !== y || crop.width !== width || crop.height !== height || ![0,90,180,270].includes(page.getRotation().angle)) throw new Error('Evaluation page geometry limit')
    if (['UserUnit','Group','StructParents','Metadata','AA'].some(key => page.node.has(N(key))) || (page.node.has(N('Annots')) && (!(pdf.context.lookup(page.node.get(N('Annots'))) instanceof lib.PDFArray) || (pdf.context.lookup(page.node.get(N('Annots'))) as lib.PDFArray).size() !== 0))) throw new Error('Evaluation static pages only')
  }
  assertPageCopyGraph(pdf, pdf.getPageIndices(), lib)
  return pdf
}

// A suggestion is merely the known fixture label. No heuristic or PDF /Rotate
// value can establish semantic uprightness in an unseen real scan.
type ReviewedChoice = 0 | 90 | 180 | 270 | null
async function reviewOrientation(bytes: Uint8Array, choices: readonly ReviewedChoice[], confirmed: boolean, maxBytes=limits.bytes) {
  const pdf = await source(bytes)
  if (!confirmed || choices.length !== pdf.getPageCount() || choices.some(v => v !== null && ![0,90,180,270].includes(v))) throw new Error('Explicit reviewed choices required')
  for (const [i, delta] of choices.entries()) {
    if (delta !== null) pdf.getPage(i).setRotation(lib.degrees((pdf.getPage(i).getRotation().angle + delta) % 360))
  }
  return saveBounded(pdf, undefined, maxBytes)
}

async function shapeOutput(bytes: Uint8Array, operation: 'mirror-x' | 'mirror-y' | 'stitch', signal?: AbortSignal) {
  const pdf = await source(bytes, signal)
  const pages = pdf.getPages().map(page => {
    const { width, height } = page.getMediaBox(), rotation = page.getRotation().angle
    return { page, box: [0,0,width,height] as [number,number,number,number], rotation, w: rotation % 180 ? height : width, h: rotation % 180 ? width : height }
  })
  const width = Math.max(...pages.map(p => p.w)), height = pages.reduce((n,p) => n+p.h,0)
  if (operation === 'stitch' && height > limits.longHeight) throw new Error('Evaluation long-page height limit')
  const out = await lib.PDFDocument.create()
  const long = operation === 'stitch' ? out.addPage([width,height]) : undefined
  let remaining = height
  for (const p of pages) {
    abort(signal)
    const sheet = long ?? out.addPage([p.w,p.h])
    remaining -= p.h
    if (!p.page.node.has(N('Contents'))) continue
    const [left,bottom,right,top] = p.box
    const embedded = await out.embedPage(p.page,{left,bottom,right,top},uprightMatrix({box:p.box,rotation:p.rotation}))
    // X axis reversal is left↔right (horizontal appearance flip); Y axis
    // reversal is top↔bottom (vertical appearance flip). The axes are those
    // of the displayed page, not the unrotated PDF media box.
    sheet.drawPage(embedded, { x: operation === 'mirror-x' ? p.w : 0, y: operation === 'mirror-y' ? p.h : long ? remaining : 0,
      xScale: operation === 'mirror-x' ? -1 : 1, yScale: operation === 'mirror-y' ? -1 : 1 })
  }
  return saveBounded(out, signal)
}

async function fixture() {
  const pdf = await lib.PDFDocument.create({updateMetadata:false}), font=await pdf.embedFont(lib.StandardFonts.Helvetica)
  for (const [i, rot] of [0,90,180,270].entries()) {
    const p=pdf.addPage([120+i*12,84+i*8]); const {width:w,height:h}=p.getSize()
    p.drawRectangle({x:4,y:h-18,width:14,height:14,color:lib.rgb(1,0,0)})
    p.drawRectangle({x:w-18,y:h-18,width:14,height:14,color:lib.rgb(0,1,0)})
    p.drawRectangle({x:4,y:4,width:14,height:14,color:lib.rgb(0,0,1)})
    p.drawRectangle({x:w-18,y:4,width:14,height:14,color:lib.rgb(1,1,0)})
    p.drawText(`PAGE ${i+1} TOP`,{x:22,y:h-16,size:8,font})
    p.drawText(`LEFT ${i+1}`, {x:23,y:25,size:9,font})
    p.setRotation(lib.degrees(rot))
  }
  // Deliberate abstention example: square blank has no orientation evidence.
  const blank=pdf.addPage([80,80]);blank.setRotation(lib.degrees(90))
  return pdf.save()
}

describe('PT-399 synthetic-only page geometry evaluation',()=>{
  it('explicitly reviews labeled corrections and abstains on ambiguous blank',async()=>{
    const input=await fixture(), old=input.slice();save('source',input)
    await expect(reviewOrientation(input,[0,270,180,90,null],false)).rejects.toThrow('reviewed')
    const output=await reviewOrientation(input,[0,270,180,90,null],true)
    expect((await lib.PDFDocument.load(output)).getPages().map(p=>p.getRotation().angle)).toEqual([0,0,0,0,90])
    expect(input).toEqual(old);save('corrected',output)
    // Real saved-byte boundary under a narrower test-only ceiling; no mocked PDF output.
    expect(await reviewOrientation(input,[0,270,180,90,null],true,output.length)).toEqual(output)
    await expect(reviewOrientation(input,[0,270,180,90,null],true,output.length-1)).rejects.toThrow('output byte limit')
    await expect(reviewOrientation(input,[0,270,180,90,null],true,limits.bytes+1)).rejects.toThrow('output byte limit')
  })
  it.each(['mirror-x','mirror-y','stitch'] as const)('materializes %s using existing guarded vector embedding',async operation=>{
    const input=await fixture(), old=input.slice(); const output=await shapeOutput(input,operation)
    const pages=(await lib.PDFDocument.load(output)).getPages()
    expect(pages.map(p=>[p.getWidth(),p.getHeight()])).toEqual(operation==='stitch'?[[144,552]]:[[120,84],[92,132],[144,100],[108,156],[80,80]])
    expect(input).toEqual(old);save(operation,output)
    if(operation !== 'stitch') save(`${operation}-restored`,await shapeOutput(output,operation))
  })
  it('refuses signatures, ambiguous streams, non-static input, dimensions, and cancellation',async()=>{
    for (const input of [await explicitSignatureFixture(undefined,true),indirectStreamLengthFixture()]) await expect(shapeOutput(input,'stitch')).rejects.toBeTruthy()
    const doc=await lib.PDFDocument.create({updateMetadata:false}); const p=doc.addPage([120,84]);p.node.set(N('Annots'),doc.context.obj([{'Type':'Annot','Subtype':'Text','Rect':[0,0,10,10]}]))
    await expect(shapeOutput(await doc.save(),'mirror-x')).rejects.toThrow('static pages')
    const big=await lib.PDFDocument.create({updateMetadata:false});big.addPage([601,84]);await expect(shapeOutput(await big.save(),'mirror-y')).rejects.toThrow('geometry limit')
    const tall=await lib.PDFDocument.create({updateMetadata:false});for(let i=0;i<4;i++) tall.addPage([120,500]);await expect(shapeOutput(await tall.save(),'stitch')).rejects.toThrow('long-page')
    const nine=await lib.PDFDocument.create({updateMetadata:false});for(let i=0;i<9;i++) nine.addPage([120,100]);await expect(shapeOutput(await nine.save(),'stitch')).rejects.toThrow('page count')
    await expect(shapeOutput(new Uint8Array(limits.bytes+1),'stitch')).rejects.toThrow('byte limit')
    const controller=new AbortController();controller.abort();await expect(shapeOutput(await fixture(),'stitch',controller.signal)).rejects.toHaveProperty('name','AbortError')
  })
})


// Synthetic-only evaluation of a deliberately narrow text-direction suggestion.
// This function receives PDF bytes alone, never fixture labels or expected angles.
type OrientationReason = 'supported-text-baselines' | 'image-bearing' | 'no-text' | 'low-signal' | 'unsupported-text' | 'conflicting-text' | 'work-limit'
interface OrientationSuggestion {delta: ReviewedChoice; reason: OrientationReason; substantialLines: number}
const abstain = (reason: Exclude<OrientationReason,'supported-text-baselines'>): OrientationSuggestion => ({delta:null,reason,substantialLines:0})
const directionLimits = {operators:4000,chunks:64,items:256,chars:8192,minRunLetters:6,minLetters:16,minLineDistance:3,angleTolerance:Math.PI/180}
const imageOps = new Set(Object.entries(OPS).filter(([name])=>/image/i.test(name)).map(([,value])=>value))
async function suggestPage(page: PDFPageProxy, owner: AbortController): Promise<OrientationSuggestion> {
  const viewport=page.getViewport({scale:1}), matrix=viewport.transform
  const workLimit=()=>{owner.abort();return abstain('work-limit')}
  if(!Array.isArray(matrix)||matrix.length!==6||!matrix.every(Number.isFinite))return abstain('unsupported-text')
  const operators=await page.getOperatorList({intent:'display',annotationMode:0})
  if(operators.fnArray.length>directionLimits.operators)return workLimit()
  if(operators.fnArray.some(code=>imageOps.has(code)))return abstain('image-bearing')
  // Declared non-fill text rendering is outside the evaluated plain-text subset.
  // This is not exhaustive visibility detection; see documented limits.
  if(operators.fnArray.some((code,i)=>code===OPS.setTextRenderingMode&&operators.argsArray[i]?.[0]!==0))return abstain('unsupported-text')
  const reader=page.streamTextContent().getReader(),lines:number[]=[]
  let chunks=0,items=0,chars=0,totalLetters=0,quarter:number|undefined,seenText=false,refusal:'unsupported-text'|'conflicting-text'|undefined
  try {
    while(true){
      const next=await reader.read();if(next.done)break
      if(++chunks>directionLimits.chunks||!next.value||!Array.isArray(next.value.items))return workLimit()
      for(const item of next.value.items){
        if(++items>directionLimits.items)return workLimit()
        if(!item||typeof item!=='object'){refusal??='unsupported-text';continue}
        if(!('str' in item))continue
        if(typeof item.str!=='string'){refusal??='unsupported-text';continue}
        chars+=item.str.length;if(chars>directionLimits.chars)return workLimit()
        if(!item.str.trim()||refusal)continue
        seenText=true
        const letters=(item.str.match(/[A-Za-z]/g)??[]).length,t=item.transform
        if(item.dir!=='ltr'||!letters||!/^[\x20-\x7e]+$/.test(item.str)||!Array.isArray(t)||t.length!==6||!t.every(Number.isFinite)||!Number.isFinite(item.width)||!Number.isFinite(item.height)||item.width<=0||item.height<=0){refusal='unsupported-text';continue}
        const [a,b,c,d,x,y]=t,baseLength=Math.hypot(a,b),upLength=Math.hypot(c,d),det=a*d-b*c
        if(baseLength<=0||upLength<=0||det<=0||Math.abs(a*c+b*d)/(baseLength*upLength)>Math.sin(directionLimits.angleTolerance)){refusal='unsupported-text';continue}
        // Transform source baseline into displayed coordinates; viewport Y increases down.
        const dx=matrix[0]*a+matrix[2]*b,dy=matrix[1]*a+matrix[3]*b,length=Math.hypot(dx,dy)
        if(!Number.isFinite(length)||length<=0){refusal='unsupported-text';continue}
        const angle=Math.atan2(dy,dx),q=Math.round(angle/(Math.PI/2)),nearest=q*Math.PI/2
        if(Math.abs(angle-nearest)>directionLimits.angleTolerance){refusal='unsupported-text';continue}
        const normalized=(q+4)%4
        if(quarter!==undefined&&quarter!==normalized){refusal='conflicting-text';continue}
        quarter=normalized;totalLetters+=letters
        if(letters>=directionLimits.minRunLetters){
          const xv=matrix[0]*x+matrix[2]*y+matrix[4],yv=matrix[1]*x+matrix[3]*y+matrix[5]
          // Snap to the reviewed orthogonal direction before counting distinct lines.
          const cross=-Math.sin(nearest)*xv+Math.cos(nearest)*yv
          if(!Number.isFinite(cross)){refusal='unsupported-text';continue}
          if(lines.every(prior=>Math.abs(prior-cross)>=directionLimits.minLineDistance))lines.push(cross)
        }
      }
    }
  }finally{reader.releaseLock()}
  // Drain refused pages only within the same limits, avoiding early-cancel races
  // in the pinned Node fake-worker stream. A limit aborts the whole owned parser.
  if(refusal)return abstain(refusal)
  if(!seenText)return abstain('no-text')
  if(quarter===undefined||totalLetters<directionLimits.minLetters||lines.length<2)return abstain('low-signal')
  return {delta:((4-quarter)%4*90) as ReviewedChoice,reason:'supported-text-baselines',substantialLines:lines.length}
}
async function suggestOrientation(bytes:Uint8Array):Promise<OrientationSuggestion[]> {
  const owner=new AbortController(),writer=await source(bytes),reader=await openDocument(bytes,{strict:true,quiet:true,maxPages:limits.pages,maxBytes:limits.bytes,signal:owner.signal})
  try{
    if(reader.numPages!==writer.getPageCount())throw new Error('Evaluation independent page count disagreement')
    const suggestions:OrientationSuggestion[]=[]
    for(let i=1;i<=reader.numPages;i++){
      const page=await reader.getPage(i) as unknown as PDFPageProxy
      try{suggestions.push(await suggestPage(page,owner))}finally{page.cleanup()}
      if(owner.signal.aborted)return Array.from({length:writer.getPageCount()},()=>abstain('work-limit'))
    }
    return suggestions
  }finally{await reader.destroy()}
}

const orientationSide=180
const baselineText=['Daily garden notes','Water the small plants','Bring the blue basket']
function drawOrdinaryLines(page:lib.PDFPage,font:lib.PDFFont){
  page.drawRectangle({x:8,y:149,width:15,height:23,color:lib.rgb(1,0,0)})
  page.drawRectangle({x:154,y:8,width:18,height:13,color:lib.rgb(0,0,1)})
  baselineText.forEach((text,i)=>page.drawText(text,{x:27,y:146-i*39,size:9,font}))
}
function quarterMatrix(angle:number):[number,number,number,number,number,number]{
  switch(angle){case 90:return [0,1,-1,0,orientationSide,0];case 180:return [-1,0,0,-1,orientationSide,orientationSide];case 270:return [0,-1,1,0,0,orientationSide];default:return [1,0,0,1,0,0]}
}
async function orientationFixture(angles:readonly {metadata:number;content:number}[]){
  const pdf=await lib.PDFDocument.create({updateMetadata:false}),font=await pdf.embedFont(lib.StandardFonts.Helvetica)
  for(const angle of angles){const page=pdf.addPage([orientationSide,orientationSide]);page.pushOperators(lib.pushGraphicsState(),lib.concatTransformationMatrix(...quarterMatrix(angle.content)));drawOrdinaryLines(page,font);page.pushOperators(lib.popGraphicsState());page.setRotation(lib.degrees(angle.metadata))}
  return pdf.save()
}
function syntheticScanPng(){
  // Opaque scanned-text-like raster with asymmetric dark line strokes; no text layer or real scan corpus.
  const width=120,height=144,header=new Uint8Array(13),v=new DataView(header.buffer);v.setUint32(0,width);v.setUint32(4,height);header[8]=8;header[9]=2
  const rows=new Uint8Array((width*3+1)*height)
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const line=y>=17&&y<120&&((y-17)%20)<5&&x>=11&&x<100-((Math.floor((y-17)/20)%3)*12)&&((x-11)%9)<6
    const marker=x>=9&&x<23&&y>=9&&y<13,shade=line||marker?35:248,at=y*(width*3+1)+1+x*3;rows.set([shade,shade,shade],at)
  }
  return concat(new Uint8Array([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlibSync(rows)),chunk('IEND',new Uint8Array()))
}
async function orientationControls(){
  const pdf=await lib.PDFDocument.create({updateMetadata:false}),font=await pdf.embedFont(lib.StandardFonts.Helvetica),image=await pdf.embedPng(syntheticScanPng())
  for(const rotation of [90,270]){const p=pdf.addPage([180,180]);p.drawImage(image,{x:20,y:12,width:140,height:156});p.setRotation(lib.degrees(rotation))}
  const blank=pdf.addPage([180,180]);blank.setRotation(lib.degrees(90))
  const mirrored=pdf.addPage([180,180]);mirrored.pushOperators(lib.pushGraphicsState(),lib.concatTransformationMatrix(-1,0,0,1,180,0));drawOrdinaryLines(mirrored,font);mirrored.pushOperators(lib.popGraphicsState())
  const mixed=pdf.addPage([180,180]);mixed.drawText('First horizontal line',{x:12,y:140,size:9,font});mixed.drawText('Second rotated line',{x:140,y:18,size:9,font,rotate:lib.degrees(90)})
  const skew=pdf.addPage([180,180]);skew.pushOperators(lib.pushGraphicsState(),lib.concatTransformationMatrix(1,.2,0,1,0,0));drawOrdinaryLines(skew,font);skew.pushOperators(lib.popGraphicsState())
  const lowSignal=pdf.addPage([180,180]);lowSignal.drawText('Only one line of selectable text',{x:12,y:90,size:9,font});lowSignal.setRotation(lib.degrees(180))
  const mixedImage=pdf.addPage([180,180]);mixedImage.drawImage(image,{x:80,y:8,width:65,height:80});drawOrdinaryLines(mixedImage,font)
  return pdf.save()
}

describe('PT-399 synthetic-only supported text-direction evaluation',()=>{
  it('infers reviewable metadata and baked-content corrections without fixture labels, then independently compares saved sources',async()=>{
    const sets=[
      {name:'metadata',angles:[{metadata:0,content:0},{metadata:90,content:0},{metadata:180,content:0},{metadata:270,content:0}],expected:[0,270,180,90]},
      {name:'content',angles:[{metadata:0,content:90},{metadata:0,content:180},{metadata:0,content:270},{metadata:90,content:90}],expected:[90,180,270,0]},
    ]
    const report:Record<string,OrientationSuggestion[]>={}
    for(const set of sets){
      const bytes=await orientationFixture(set.angles),before=bytes.slice(),reference=await orientationFixture(set.angles.map(()=>({metadata:0,content:0})))
      const suggestions=await suggestOrientation(bytes);expect(suggestions.map(x=>x.delta)).toEqual(set.expected);expect(suggestions.every(x=>x.reason==='supported-text-baselines'&&x.substantialLines===3)).toBe(true)
      const choices=suggestions.map(x=>x.delta);await expect(reviewOrientation(bytes,choices,false)).rejects.toThrow('reviewed')
      const output=await reviewOrientation(bytes,choices,true);expect(bytes).toEqual(before)
      // Explicit per-page abstention/override remains possible; no automatic apply.
      const override=[...choices];override[1]=null;const skipped=await reviewOrientation(bytes,override,true);expect((await lib.PDFDocument.load(skipped)).getPage(1).getRotation().angle).toBe(set.angles[1].metadata)
      save(`orientation-${set.name}-source`,bytes);save(`orientation-${set.name}-upright`,reference);save(`orientation-${set.name}-corrected`,output);report[set.name]=suggestions
    }
    if(receipts)writeFileSync(`${receipts}/orientation-supported.json`,JSON.stringify(report,null,2))
  })
  it('abstains for image-only controls, blank, mirrored, conflicting, skewed and sparse text, and image with selectable text',async()=>{
    const input=await orientationControls(),before=input.slice(),suggestions=await suggestOrientation(input)
    expect(suggestions.map(x=>x.delta)).toEqual(Array(8).fill(null))
    expect(suggestions.map(x=>x.reason)).toEqual(['image-bearing','image-bearing','no-text','unsupported-text','conflicting-text','unsupported-text','low-signal','image-bearing'])
    const output=await reviewOrientation(input,suggestions.map(x=>x.delta),true);expect(input).toEqual(before)
    save('orientation-controls-source',input);save('orientation-controls-corrected',output)
    if(receipts)writeFileSync(`${receipts}/orientation-controls.json`,JSON.stringify(suggestions,null,2))
  })
  it('abstains from vertical reflection and explicitly declared invisible text',async()=>{
    const pdf=await lib.PDFDocument.create({updateMetadata:false}),font=await pdf.embedFont(lib.StandardFonts.Helvetica)
    const mirrored=pdf.addPage([180,180]);mirrored.pushOperators(lib.pushGraphicsState(),lib.concatTransformationMatrix(1,0,0,-1,0,180));drawOrdinaryLines(mirrored,font);mirrored.pushOperators(lib.popGraphicsState())
    const invisible=pdf.addPage([180,180]),key=invisible.node.newFontDictionary(font.name,font.ref)
    invisible.pushOperators(lib.pushGraphicsState(),lib.beginText(),lib.setFontAndSize(key,9),lib.setTextRenderingMode(lib.TextRenderingMode.Invisible),lib.setTextMatrix(1,0,0,1,18,140),lib.showText(font.encodeText(baselineText[0])),lib.setTextMatrix(1,0,0,1,18,100),lib.showText(font.encodeText(baselineText[1])),lib.endText(),lib.popGraphicsState())
    const bytes=await pdf.save(),before=bytes.slice(),suggestions=await suggestOrientation(bytes);expect(suggestions).toEqual([abstain('unsupported-text'),abstain('unsupported-text')]);const output=await reviewOrientation(bytes,[null,null],true);expect(bytes).toEqual(before)
    save('orientation-extra-controls-source',bytes);save('orientation-extra-controls-corrected',output)
    if(receipts)writeFileSync(`${receipts}/orientation-extra-controls.json`,JSON.stringify(suggestions,null,2))
  })
  it('abstains for the whole inspection when bounded work is exceeded, discarding an earlier supported suggestion',async()=>{
    const pdf=await lib.PDFDocument.create({updateMetadata:false}),font=await pdf.embedFont(lib.StandardFonts.Helvetica)
    drawOrdinaryLines(pdf.addPage([180,180]),font);const page=pdf.addPage([180,180])
    for(let i=0;i<300;i++)page.drawText('Local test line '+i,{x:9,y:10+i%160,size:6,font})
    const bytes=await pdf.save(),before=bytes.slice(),suggestions=await suggestOrientation(bytes);expect(suggestions).toEqual([abstain('work-limit'),abstain('work-limit')]);expect(bytes).toEqual(before)
    for(const input of [await explicitSignatureFixture(undefined,true),indirectStreamLengthFixture()])await expect(suggestOrientation(input)).rejects.toBeTruthy()
  })
})
