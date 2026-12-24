import type { PDFDocument, PDFPage, PDFRawStream } from 'pdf-lib'
import type { PdfjsDocument, PdfjsPage } from '../engines/pdfjs'
import { CancelledError } from '../jobs/orchestrator'
import { QUOTAS, toOffsetZeroU8, toolError } from '../registry'

/** A zero-content threshold, not a brightness or thumbnail heuristic. A page with
 * even a faint mark, a scan, hidden drawing instructions or unknown page data
 * must stay available for ordinary manual review. Never decompress page streams. */
const PAGE_KEYS = new Set(['/Type', '/Parent', '/Resources', '/MediaBox', '/CropBox', '/BleedBox', '/TrimBox', '/ArtBox', '/Rotate', '/UserUnit', '/Contents', '/Annots'])
const MAX_EMPTY_STREAM_BYTES = 4096
const MAX_EMPTY_STREAMS = 32
const whitespaceOnly = (stream: PDFRawStream) => stream.dict.keys().every(key => key.toString() === '/Length')
  && stream.getContentsSize() <= MAX_EMPTY_STREAM_BYTES
  && stream.getContents().every(byte => byte === 0 || byte === 9 || byte === 10 || byte === 12 || byte === 13 || byte === 32)

type PdfLib = typeof import('pdf-lib')

function structurallyEmpty(page: PDFPage, doc: PDFDocument, lib: PdfLib): boolean {
  const { PDFName, PDFArray, PDFRawStream } = lib
  const node = page.node
  try {
    if (node.keys().some(key => !PAGE_KEYS.has(key.toString()))) return false
    const annots = PDFName.of('Annots')
    if (node.has(annots)) {
      const resolved = doc.context.lookup(node.get(annots, true))
      if (!(resolved instanceof PDFArray) || resolved.size() !== 0) return false
    }
    const contents = PDFName.of('Contents')
    if (!node.has(contents)) return true
    const resolved = doc.context.lookup(node.get(contents, true))
    if (resolved instanceof PDFRawStream) return whitespaceOnly(resolved)
    if (!(resolved instanceof PDFArray) || resolved.size() > MAX_EMPTY_STREAMS) return false
    // Nested arrays, dangling references and unfamiliar stream types fail closed.
    return resolved.asArray().every(entry => {
      const stream = doc.context.lookup(entry)
      return stream instanceof PDFRawStream && whitespaceOnly(stream)
    })
  } catch { return false }
}

type NativePage = PdfjsPage & {
  ref: { num: number; gen: number } | null
  getAnnotations(): Promise<unknown[]>
  getOperatorList(): Promise<{ fnArray: ArrayLike<number> }>
}

/** Compare page refs and empty operator/annotation lists using the open preview
 * parser too. Ref or parse disagreement is not a blank-page suggestion. Results
 * are advisory source page numbers, never an edited plan or an output PDF. */
export async function findBlankPageCandidates(bytes: Uint8Array, preview: PdfjsDocument, signal: AbortSignal): Promise<number[]> {
  const check = () => { if (signal.aborted) throw new CancelledError() }
  check()
  if (!bytes.length || bytes.length > QUOTAS.maxInputBytes) throw toolError('E-INPUT-04', 'The file exceeds the blank-page review limit.', 'reduce-scope')
  const lib = await import('pdf-lib')
  check()
  const parsed = await lib.PDFDocument.load(toOffsetZeroU8(bytes), { updateMetadata: false, throwOnInvalidObject: true })
  check()
  if (parsed.getPageCount() !== preview.numPages || preview.numPages > QUOTAS.maxPages) throw toolError('E-PROC-01', 'The page structure could not be checked consistently.', 'retry-job')
  const results: number[] = []
  const pages = parsed.getPages()
  for (let index = 0; index < pages.length; index++) {
    check()
    const page = pages[index]
    if (!structurallyEmpty(page, parsed, lib)) continue
    let visual: NativePage | undefined
    try {
      visual = await preview.getPage(index + 1) as NativePage
      check()
      if (visual.ref?.num !== page.ref.objectNumber || visual.ref.gen !== page.ref.generationNumber) continue
      const annotations = await visual.getAnnotations()
      check()
      if (annotations.length) continue
      const operations = await visual.getOperatorList()
      check()
      if (operations.fnArray.length === 0) results.push(index + 1)
    } catch { check() /* unknown or unreadable page: never suggest it */ }
    finally { visual?.cleanup() }
  }
  check()
  return results
}
