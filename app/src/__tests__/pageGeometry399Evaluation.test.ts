import { describe, expect, it } from 'vitest'
import * as lib from 'pdf-lib'
import { writeFileSync } from 'node:fs'
import { loadWritable } from '../engines/pdflib'
import { assertPageCopyGraph } from '../engines/pageCopyGuard'
import { uprightMatrix } from '../tools/printLayoutPlan'
import { explicitSignatureFixture, indirectStreamLengthFixture } from './rewriteSafetyFixtures'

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
