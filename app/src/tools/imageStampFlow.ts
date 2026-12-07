import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { concatTransformationMatrix, PDFName, popGraphicsState, pushGraphicsState } from 'pdf-lib'
import { prepareEditorImage } from '../editor/content'
import { readImageMetadata, type ImageMetadata } from '../engines/imageMetadata'
import { openDocument, type PdfjsDocument, type PdfjsPage } from '../engines/pdfjs'
import { loadWritable } from '../engines/pdflib'
import { CancelledError, runJob, type JobEvents } from '../jobs/orchestrator'
import { parsePageRanges } from '../lib/pageRanges'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { QUOTAS, toOffsetZeroU8, toolError } from '../registry'
import { readableOutputStem } from '../security/fileNames'
import { validateFile } from '../validation/validate'
import { normalizeImageStampOptions, planImageStamp, STAMP_IMAGE_MAX_BYTES, type ImageStampOptions, type ImageStampPlacement } from './imageStampPlan'
import type { OverlayViewport } from './overlayPlan'

type InputFile = { displayName: string; bytes: Uint8Array }
export interface ImageStampInput { file: InputFile; image: InputFile; pagesExpr: string; options?: Partial<ImageStampOptions> }
export interface ImageStampOutcome { output: VerifiedOutput; appliedPages: number[]; totalPages: number }
type StampReader = PdfjsDocument & Pick<PDFDocumentProxy, 'getMetadata' | 'getSignatures'>
type PdfPage = PdfjsPage & Pick<PDFPageProxy, 'view' | 'userUnit'>
type Geometry = { view: OverlayViewport; box: number[]; rotation: number; userUnit: number }
const inspectOnly = () => toolError('E-CONFIG-01', 'Image watermarks are not available for PDFs with digital signature indicators. Keep the original and choose an unsigned copy.', 'retry-file')
const invalidOutput = () => toolError('E-OUT-01', 'The marked PDF did not pass page verification.', 'retry-job')

export function inspectStampImage(file: InputFile): ImageMetadata {
  validateFile(file.displayName, file.bytes, 'image', { maxBytes: STAMP_IMAGE_MAX_BYTES })
  return readImageMetadata(file.bytes)
}

async function sourceReader(file: InputFile, signal: AbortSignal) {
  validateFile(file.displayName, file.bytes, 'pdf')
  const doc = await openDocument(file.bytes, { strict: true, signal, quiet: true }) as StampReader
  try {
    const [{ info }, signatures] = await Promise.all([doc.getMetadata(), doc.getSignatures()])
    const meta = info as Record<string, unknown>
    if (meta.EncryptFilterName !== null || meta.IsSignaturesPresent !== false || signatures?.length) throw inspectOnly()
    if (signal.aborted) throw new CancelledError()
    return doc
  } catch (error) {
    await doc.destroy()
    throw error
  }
}

/** The workspace may inspect page count before a logo is selected; reject unsafe inputs early. */
export async function inspectImageStampSource(file: InputFile, signal: AbortSignal): Promise<number> {
  const source = await sourceReader(file, signal)
  try { return source.numPages } finally { await source.destroy() }
}

async function pageGeometry(doc: PdfjsDocument, pageNumber: number): Promise<Geometry> {
  const page = await doc.getPage(pageNumber) as PdfPage
  try {
    const viewport = page.getViewport({ scale: 1 }) as OverlayViewport
    const { width, height, transform } = viewport
    return { view: { width, height, transform: [...transform] }, box: [...page.view], rotation: page.rotate, userUnit: page.userUnit }
  } finally { page.cleanup() }
}
function samePage(original: Geometry, output: Geometry): boolean {
  const expected = [original.view.width, original.view.height, original.rotation, original.userUnit, ...original.box]
  const actual = [output.view.width, output.view.height, output.rotation, output.userUnit, ...output.box]
  return expected.length === actual.length && expected.every((value, i) => Number.isFinite(value) && Math.abs(value - actual[i]) < 0.01)
}

/** The browser shows a page from these exact verified bytes; Download never regenerates them. */
export function startImageStamp(input: ImageStampInput, events: JobEvents = {}) {
  const snapshot = { ...input, file: { ...input.file }, image: { ...input.image }, options: { ...input.options } }
  return runJob('image-stamp', snapshot, async (request, ctx): Promise<ImageStampOutcome> => {
    const controller = new AbortController()
    const timer = setInterval(() => { if (ctx.isCancelled()) controller.abort() }, 20)
    const check = () => { if (ctx.isCancelled()) throw new CancelledError() }
    let source: StampReader | undefined, reopened: PdfjsDocument | undefined
    try {
      check()
      const meta = inspectStampImage(request.image), options = normalizeImageStampOptions(request.options)
      const imageBytes = toOffsetZeroU8(request.image.bytes)
      if (typeof window !== 'undefined') {
        if (typeof createImageBitmap !== 'function') throw toolError('E-SYS-01', 'Image decoding is unavailable in this browser.', 'suggest-browser')
        try {
          const bitmap = await createImageBitmap(new Blob([Uint8Array.from(imageBytes).buffer], { type: meta.kind === 'jpeg' ? 'image/jpeg' : 'image/png' }))
          bitmap.close()
        } catch { throw toolError('E-INPUT-03', 'The watermark image could not be decoded.', 'retry-file') }
        check()
      }
      source = await sourceReader(request.file, controller.signal)
      const totalPages = source.numPages
      if (request.pagesExpr.length > 2048) throw toolError('E-CONFIG-01', 'Use a shorter page range.', 'fix-field')
      const appliedPages = parsePageRanges(request.pagesExpr, totalPages).pages.sort((a, b) => a - b)
      const selected = new Set(appliedPages), initial: Geometry[] = [], plans = new Map<number, ImageStampPlacement>()
      for (let i = 1; i <= totalPages; i++) {
        check()
        const g = await pageGeometry(source, i)
        initial.push(g)
        if (selected.has(i)) plans.set(i, planImageStamp(g.view, meta, options))
        ctx.reportProgress(0.35 * i / totalPages, `Reading page ${i} of ${totalPages}`)
      }
      await source.destroy(); source = undefined
      check()
      const writer = await loadWritable(request.file.bytes, { updateMetadata: false })
      if (writer.catalog.has(PDFName.of('Perms'))) throw inspectOnly()
      if (writer.getPageCount() !== totalPages) throw invalidOutput()
      const { image } = await prepareEditorImage(writer, imageBytes)
      for (const [i, number] of appliedPages.entries()) {
        check()
        const page = writer.getPage(number - 1), placement = plans.get(number)!
        page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...placement.viewportMatrix), concatTransformationMatrix(...placement.imageMatrix))
        page.drawImage(image, { x: 0, y: 0, width: 1, height: 1, opacity: options.opacity })
        page.pushOperators(popGraphicsState())
        ctx.reportProgress(0.35 + 0.25 * (i + 1) / plans.size, `Stamping page ${number}`)
      }
      check()
      const bytes = await writer.save({ updateFieldAppearances: false })
      if (bytes.length > QUOTAS.maxInputBytes) throw toolError('E-PROC-02', 'The output exceeds the 50 MiB limit. Try a smaller image or split the PDF first.', 'reduce-scope')
      check()
      reopened = await openDocument(bytes, { strict: true, signal: controller.signal, quiet: true })
      if (reopened.numPages !== totalPages) throw invalidOutput()
      for (let i = 1; i <= totalPages; i++) {
        check()
        if (!samePage(initial[i - 1], await pageGeometry(reopened, i))) throw invalidOutput()
        ctx.reportProgress(0.65 + 0.3 * i / totalPages, `Verified page ${i} of ${totalPages}`)
      }
      check()
      const stem = readableOutputStem(request.file.displayName, 'document')
      const output = await verifyOutput({ name: `${stem}-image-watermark.pdf`, mimeType: 'application/pdf', bytes, expectedPages: totalPages })
      return { output, appliedPages, totalPages }
    } finally { clearInterval(timer); await source?.destroy(); await reopened?.destroy() }
  }, events)
}
