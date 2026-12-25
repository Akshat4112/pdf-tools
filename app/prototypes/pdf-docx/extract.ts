import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { openDocument } from '../../src/engines/pdfjs'
import { pageLines, type TextItem } from './lines'
import { DOCX_LIMITS, ReconstructionError, checkAbort, policyText, validateParagraphs } from './policy'

type PDFOperatorList = Awaited<ReturnType<PDFPageProxy['getOperatorList']>>
const nonTextError = () => new ReconstructionError('This PDF contains unsupported graphics, images, text appearance or document objects. Only simple selectable text is reconstructed; no OCR or faithful-layout conversion.')
const canonical = (value: string) => value.replace(/\s/gu,'')

type OperatorNames = typeof import('pdfjs-dist')['OPS']
/** Conservative content check before reconstruction; no rendering, drawing,
 * hidden/white text, forms or image-only sources are silently stripped. */
export function checkOperators(list: PDFOperatorList, ops: OperatorNames): string {
  if (list.fnArray.length > DOCX_LIMITS.operatorsPerPage || list.fnArray.length !== list.argsArray.length) {
    throw new ReconstructionError('This page has too many drawing operations.')
  }
  const allow = new Set([ops.save, ops.restore, ops.beginText, ops.endText, ops.setTextMatrix, ops.setFont,
    ops.dependency, ops.setLeading, ops.setCharSpacing, ops.setWordSpacing, ops.setHScale, ops.moveText,
    ops.setLeadingMoveText, ops.nextLine, ops.setTextRise])
  let glyphText = '', glyphs=0
  for (const [i,fn] of list.fnArray.entries()) {
    if (allow.has(fn)) {
      if (fn===ops.setTextRise && list.argsArray[i]?.[0]!==0) throw nonTextError()
      continue
    }
    const args = list.argsArray[i]
    if (fn===ops.setFillRGBColor && args?.[0]==='#000000') continue
    if (fn===ops.setTextRenderingMode && args?.[0]===0) continue
    if (fn===ops.transform && args?.length===6 && args.every(Number.isFinite) && args[0]>0 && args[3]>0 && args[1]===0 && args[2]===0) continue
    if (fn!==ops.showText || !Array.isArray(args?.[0])) throw nonTextError()
    for (const glyph of args[0]) {
      if (typeof glyph==='number') { if (!Number.isFinite(glyph)) throw nonTextError(); continue }
      if (++glyphs>DOCX_LIMITS.chars || !glyph || typeof glyph.unicode!=='string' || !glyph.unicode) throw nonTextError()
      policyText(glyph.unicode)
      glyphText+=glyph.unicode
      if(glyphText.length>DOCX_LIMITS.chars) throw new ReconstructionError('The extracted text exceeds the candidate limits.')
    }
  }
  return canonical(glyphText)
}

/** PDF.js 6.4 uses `for await` in getTextContent, but WebKit's
 * ReadableStream is not necessarily async-iterable. Consume the same native
 * stream through its standard reader, with an incremental item/size bound. */
async function readPageItems(page: PDFPageProxy, signal: AbortSignal): Promise<TextItem[]> {
  const reader=page.streamTextContent({disableNormalization:true}).getReader()
  const items:TextItem[]=[]
  let units=0,done=false
  try {
    while(!done) {
      checkAbort(signal)
      const next=await reader.read();done=next.done
      if(done)break
      for(const value of next.value.items) {
        if(!('str' in value)||typeof value.str!=='string') throw nonTextError()
        if(items.length>=DOCX_LIMITS.itemsPerPage||(units+=value.str.length)>DOCX_LIMITS.chars) throw new ReconstructionError('The extracted text exceeds the candidate limits.')
        items.push(value as TextItem)
      }
    }
    checkAbort(signal)
    return items
  } finally {
    if(!done) await reader.cancel().catch(()=>undefined)
    reader.releaseLock()
  }
}

export async function extractSimplePages(bytes: Uint8Array, signal: AbortSignal, progress: (done:number,total:number)=>void): Promise<string[][]> {
  checkAbort(signal)
  if (!(bytes instanceof Uint8Array) || bytes.length < 5 || bytes.length > DOCX_LIMITS.bytes ||
      new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-') throw new ReconstructionError('Choose a non-empty PDF of at most 2 MiB.')
  const doc = await openDocument(bytes, {signal, strict:true, maxBytes:DOCX_LIMITS.bytes, maxPages:DOCX_LIMITS.pages})
  const native = doc as unknown as PDFDocumentProxy
  try {
    const { OPS, PermissionFlag } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const permissions=await native.getPermissions()
    checkAbort(signal)
    if(permissions && !permissions.has(PermissionFlag.COPY)) throw new ReconstructionError('This PDF prohibits copying its text.')
    if (native.isPureXfa || (await native.getFieldObjects())?.size) throw nonTextError()
    if(doc.numPages<1) throw new ReconstructionError('This PDF has no pages.')
    const pages:string[][]=[]
    for(let i=1;i<=doc.numPages;i++) {
      checkAbort(signal)
      const page = await doc.getPage(i) as unknown as PDFPageProxy
      try {
        if(page.rotate!==0 || page.userUnit!==1 || page.view[0]!==0 || page.view[1]!==0 || (await page.getAnnotations()).length) throw nonTextError()
        checkAbort(signal)
        const items=await readPageItems(page,signal)
        checkAbort(signal)
        const lines=pageLines(items,page.view[2],page.view[3])
        const glyphs=checkOperators(await page.getOperatorList(),OPS)
        if(canonical(lines.join(''))!==glyphs) throw new ReconstructionError('The extracted text could not be reconciled with the page text operations.')
        checkAbort(signal)
        pages.push(lines)
        validateParagraphs(pages)
        progress(i,doc.numPages)
      } finally { page.cleanup() }
    }
    return pages
  } finally { await doc.destroy() }
}
