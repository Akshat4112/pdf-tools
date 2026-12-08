import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument, type PdfjsDocument } from '../engines/pdfjs'
import { runPdfRepack } from '../engines/pdfCompressionClient'
import { renderPdfPageImage } from '../engines/pdfRaster'
import { CancelledError, runJob, type JobContext, type JobEvents } from '../jobs/orchestrator'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { verifyRasterImage } from '../outputs/verifyRaster'
import { QUOTAS, toolError } from '../registry'
import { readableOutputStem } from '../security/fileNames'
import { validateFile } from '../validation/validate'
import { normalizePdfImageOptions, PDF_IMAGE_LIMITS, planPdfImagePage, type PdfImagePagePlan } from './pdfImagePlan'

export const RASTER_COMPRESS_LIMITS = { pages: 60, totalPixels: 100_000_000 } as const
export type CompressionOptions = { mode: 'preserve' } | { mode: 'raster'; dpi: number; quality: number; acceptLoss: boolean }
export interface CompressionInput { file: { displayName: string; bytes: Uint8Array }; options: CompressionOptions }
export interface CompressionResult {
  mode: CompressionOptions['mode']
  pages: number
  inputBytes: number
  candidateBytes: number | null
  originalKept: boolean
  output: VerifiedOutput
}
type InspectablePdf = PdfjsDocument & Pick<PDFDocumentProxy, 'getMetadata' | 'getSignatures'>
type Size = { width: number; height: number }
type Geometry = Size & { rotation: number }

function checkActive(signal: AbortSignal) {
  if (signal.aborted) throw new CancelledError()
}

async function inspectPdf(doc: PdfjsDocument, signal: AbortSignal, output = false) {
  const inspecting = doc as InspectablePdf
  const metadata = await inspecting.getMetadata()
  checkActive(signal)
  const info = metadata.info as Record<string, unknown>
  const signatures = await inspecting.getSignatures()
  checkActive(signal)
  if (info.EncryptFilterName !== null || info.IsSignaturesPresent !== false || (signatures?.length ?? 0) > 0) {
    if (output) throw toolError('E-OUT-01', 'The generated copy did not pass encryption and signature verification.', 'retry-job')
    throw toolError('E-CONFIG-01', 'Compress PDF requires an unsigned, unlocked PDF without detected signature fields.', 'retry-file')
  }
}

async function readGeometry(doc: PdfjsDocument, signal: AbortSignal): Promise<Geometry[]> {
  const result = []
  for (let i = 1; i <= doc.numPages; i++) {
    checkActive(signal)
    const page = await doc.getPage(i)
    try {
      const { width, height } = page.getViewport({ scale: 1 })
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        throw toolError('E-INPUT-03', 'A PDF page has invalid dimensions.', 'retry-file')
      }
      result.push({ width, height, rotation: page.rotate })
    } finally { page.cleanup() }
  }
  return result
}

async function rasterCopy(doc: PdfjsDocument, geometry: readonly Size[], settings: Extract<CompressionOptions, { mode: 'raster' }>, ctx: JobContext, signal: AbortSignal) {
  const options = normalizePdfImageOptions({ dpi: settings.dpi, quality: settings.quality, background: 'white', format: 'jpeg' })
  const { PDFDocument } = await import('pdf-lib')
  const plans: PdfImagePagePlan[] = []
  let pixels = 0
  for (let n = 1; n <= doc.numPages; n++) {
    checkActive(signal)
    const page = await doc.getPage(n)
    try {
      const plan = planPdfImagePage(page, n, options)
      pixels += plan.width * plan.height
      if (pixels > RASTER_COMPRESS_LIMITS.totalPixels) {
        throw toolError('E-PROC-02', 'These pages exceed the total image work limit. Lower the resolution or split the file.', 'reduce-scope')
      }
      plans.push(plan)
    } finally { page.cleanup() }
  }
  const out = await PDFDocument.create({ updateMetadata: false })
  let encoded = 0
  for (const [i, plan] of plans.entries()) {
    checkActive(signal)
    const bytes = await renderPdfPageImage(doc, plan, options, ctx)
    encoded += bytes.byteLength
    if (encoded > QUOTAS.maxInputBytes) throw toolError('E-PROC-02', 'The page images exceed 50 MiB. Lower the resolution or split the file.', 'reduce-scope')
    await verifyRasterImage({ name: 'page.jpg', mimeType: 'image/jpeg', bytes }, plan)
    checkActive(signal)
    const image = await out.embedJpg(bytes)
    const { width, height } = geometry[i]
    const page = out.addPage([width, height])
    page.drawImage(image, { x: 0, y: 0, width, height })
    ctx.reportProgress(0.2 + 0.6 * (i + 1) / plans.length, `Rendered and verified page ${i + 1} of ${plans.length}`)
  }
  return out.save({ updateFieldAppearances: false, addDefaultPage: false, objectsPerTick: 32 })
}

export function startCompression(input: CompressionInput, events: JobEvents = {}) {
  const request = { file: { ...input.file }, options: { ...input.options } }
  return runJob('compress', request, async ({ file, options }, ctx): Promise<CompressionResult> => {
    const meta = validateFile(file.displayName, file.bytes, 'pdf')
    if (options.mode === 'raster' && options.acceptLoss !== true) {
      throw toolError('E-CONFIG-01', 'Confirm that the image-only copy will lose selectable text and interactive features.', 'fix-field')
    }
    const controller = new AbortController()
    const { signal } = controller
    const monitor = setInterval(() => { if (ctx.isCancelled()) controller.abort() }, 20)
    const cancelCheck = () => { if (ctx.isCancelled()) controller.abort(); checkActive(signal) }
    const readOptions = {
      signal, strict: true, maxCanvasBytes: PDF_IMAGE_LIMITS.maxPixels * 4,
      maxPages: options.mode === 'raster' ? RASTER_COMPRESS_LIMITS.pages : QUOTAS.maxPages,
    }
    try {
      cancelCheck()
      const doc = await openDocument(file.bytes, readOptions)
      let geometry: Geometry[], candidate: Uint8Array | null = null
      let attemptedBytes: number | null = null
      try {
        await inspectPdf(doc, signal)
        if (!doc.numPages) throw toolError('E-INPUT-03', 'The PDF has no readable pages.', 'retry-file')
        geometry = await readGeometry(doc, signal)
        ctx.reportProgress(0.15, 'Checked the source pages')
        if (options.mode === 'raster') {
          await runPdfRepack(file.bytes, geometry.length, signal, true)
          cancelCheck()
          candidate = await rasterCopy(doc, geometry, options, ctx, signal)
        }
      } finally { await doc.destroy() }
      cancelCheck()
      if (options.mode === 'preserve') {
        ctx.reportProgress(0.35, 'Repacking and checking the PDF objects')
        const packed = await runPdfRepack(file.bytes, geometry.length, signal)
        candidate = packed.bytes
        attemptedBytes = packed.attemptedBytes
      }
      cancelCheck()
      if (candidate && candidate.byteLength > QUOTAS.maxInputBytes) {
        throw toolError('E-PROC-02', 'The attempted copy exceeds 50 MiB. Lower the resolution or split the file.', 'reduce-scope')
      }
      if (candidate) {
        ctx.reportProgress(0.87, 'Checking the generated PDF')
        const reader = await openDocument(candidate, readOptions)
        try {
          await inspectPdf(reader, signal, true)
          const rendered = await readGeometry(reader, signal)
          if (rendered.length !== geometry.length || rendered.some((actual, i) =>
            Math.abs(actual.width - geometry[i].width) > 0.01 || Math.abs(actual.height - geometry[i].height) > 0.01 ||
            actual.rotation !== (options.mode === 'raster' ? 0 : geometry[i].rotation))) {
            throw toolError('E-OUT-01', 'The generated page count or dimensions did not match. Keep the original.', 'retry-job')
          }
        } finally { await reader.destroy() }
      }
      cancelCheck()
      const originalKept = !candidate || candidate.byteLength >= file.bytes.byteLength
      const suffix = options.mode === 'raster' ? 'image-only' : 'optimized'
      const output = await verifyOutput({
        name: originalKept ? meta.displayName : `${readableOutputStem(meta.displayName, 'document')}-${suffix}.pdf`,
        mimeType: 'application/pdf', bytes: originalKept ? file.bytes : candidate!, expectedPages: geometry.length,
      })
      cancelCheck()
      return { pages: geometry.length, mode: options.mode, inputBytes: file.bytes.byteLength, candidateBytes: candidate?.byteLength ?? attemptedBytes, originalKept, output }
    } finally { clearInterval(monitor) }
  }, events)
}
