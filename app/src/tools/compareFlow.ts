import { assertRenderedImages, openDocument, type PdfjsDocument, type PdfjsPage } from '../engines/pdfjs'
import { CancelledError } from '../jobs/orchestrator'
import { toolError } from '../registry'
import { validateFile } from '../validation/validate'

export const COMPARE_LIMITS = { maxBytes: 25 * 1024 * 1024, maxPages: 40, maxEdge: 1200, maxScale: 1.5 } as const
const maxInternalCanvasBytes = 16 * 1024 * 1024

export type PageComparison = 'same' | 'changed' | 'added' | 'removed'
export interface Comparison {
  original: PdfjsDocument
  revised: PdfjsDocument
  pages: PageComparison[]
}

export function previewScale({ width, height }: { width: number; height: number }): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw toolError('E-INPUT-03', 'A PDF page has invalid dimensions. Choose a different file.', 'retry-file')
  }
  return Math.min(COMPARE_LIMITS.maxScale, COMPARE_LIMITS.maxEdge / Math.max(width, height))
}

export function matchingPixels(before: Uint8ClampedArray, after: Uint8ClampedArray): boolean {
  if (before.length !== after.length) return false
  for (let i = 0; i < before.length; i++) if (before[i] !== after[i]) return false
  return true
}

function check(signal: AbortSignal) {
  if (signal.aborted) throw new CancelledError()
}

export function releaseCompareCanvas(canvas: HTMLCanvasElement) {
  canvas.width = canvas.height = 0
}

async function renderPage(page: PdfjsPage, signal: AbortSignal): Promise<HTMLCanvasElement> {
  const scale = previewScale(page.getViewport({ scale: 1 }))
  const viewport = page.getViewport({ scale })
  const width = Math.min(COMPARE_LIMITS.maxEdge, Math.ceil(viewport.width))
  const height = Math.min(COMPARE_LIMITS.maxEdge, Math.ceil(viewport.height))
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw toolError('E-INPUT-03', 'A PDF page cannot be rendered at the comparison resolution.', 'retry-file')
  }
  check(signal)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true, alpha: false })
  if (!context) { releaseCompareCanvas(canvas); throw toolError('E-SYS-01', 'This browser cannot render page previews.', 'suggest-browser') }
  let task: ReturnType<PdfjsPage['render']> | undefined
  const abort = () => task?.cancel?.()
  try {
    task = page.render({ canvas, canvasContext: context, viewport, background: '#ffffff' })
    signal.addEventListener('abort', abort, { once: true })
    await task.promise
    check(signal)
    await assertRenderedImages(page, () => signal.aborted)
    check(signal)
    return canvas
  } catch (error) {
    releaseCompareCanvas(canvas)
    check(signal)
    throw error
  } finally { signal.removeEventListener('abort', abort) }
}

export async function renderComparePage(doc: PdfjsDocument, index: number, signal: AbortSignal): Promise<HTMLCanvasElement> {
  check(signal)
  const page = await doc.getPage(index + 1)
  try { return await renderPage(page, signal) }
  finally { page.cleanup() }
}

async function compareMatched(original: PdfjsDocument, revised: PdfjsDocument, index: number, signal: AbortSignal): Promise<PageComparison> {
  const pageNumber = index + 1
  const before = await original.getPage(pageNumber)
  let after: PdfjsPage | undefined
  let a: HTMLCanvasElement | undefined
  let b: HTMLCanvasElement | undefined
  try {
    check(signal)
    after = await revised.getPage(pageNumber)
    const dimensions = (page: PdfjsPage) => {
      const viewport = page.getViewport({ scale: 1 })
      previewScale(viewport) // validate both geometries, including size-only comparisons
      return viewport
    }
    const beforeSize = dimensions(before), afterSize = dimensions(after)
    if (beforeSize.width !== afterSize.width || beforeSize.height !== afterSize.height) return 'changed'
    a = await renderPage(before, signal)
    b = await renderPage(after, signal)
    const pixels = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
    return matchingPixels(pixels(a), pixels(b)) ? 'same' : 'changed'
  } finally {
    if (a) releaseCompareCanvas(a)
    if (b) releaseCompareCanvas(b)
    before.cleanup()
    after?.cleanup()
  }
}

export async function comparePages(
  original: PdfjsDocument,
  revised: PdfjsDocument,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<PageComparison[]> {
  const total = Math.max(original.numPages, revised.numPages)
  const pages: PageComparison[] = []
  onProgress(0, total)
  for (let index = 0; index < total; index++) {
    check(signal)
    pages.push(index >= original.numPages ? 'added'
      : index >= revised.numPages ? 'removed'
      : await compareMatched(original, revised, index, signal))
    check(signal)
    onProgress(index + 1, total)
  }
  return pages
}

export function nextChangedPage(
  pages: readonly PageComparison[], index: number, direction: -1 | 1,
): number | undefined {
  for (let i = index + direction; i >= 0 && i < pages.length; i += direction) {
    if (pages[i] !== 'same') return i
  }
  return undefined
}

async function openComparisonFile(file: File, signal: AbortSignal) {
  if (file.size > COMPARE_LIMITS.maxBytes) {
    throw toolError('E-INPUT-04', 'Choose a PDF no larger than 25 MiB.', 'show-limits')
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  check(signal)
  validateFile(file.name, bytes, 'pdf', { maxBytes: COMPARE_LIMITS.maxBytes })
  return openDocument(bytes, { maxPages: COMPARE_LIMITS.maxPages, maxBytes: COMPARE_LIMITS.maxBytes, maxCanvasBytes: maxInternalCanvasBytes, strict: true, signal })
}

export async function comparePdfFiles(
  before: File, after: File, signal: AbortSignal, onProgress: (done: number, total: number) => void,
): Promise<Comparison> {
  let original: PdfjsDocument | undefined
  let revised: PdfjsDocument | undefined
  let retained = false
  try {
    check(signal)
    original = await openComparisonFile(before, signal)
    revised = await openComparisonFile(after, signal)
    const pages = await comparePages(original, revised, signal, onProgress)
    retained = true
    return { original, revised, pages }
  } catch (error) {
    const e = error as ReturnType<typeof toolError> | null
    if (e instanceof CancelledError || signal.aborted) throw new CancelledError()
    if (typeof e?.code === 'string' && e.code.startsWith('E-')) throw e
    throw toolError('E-PROC-01', 'Page comparison failed. Try another PDF or a smaller selection.', 'retry-job')
  } finally {
    // Successful documents are retained by a signal scoped to the comparison workspace.
    if (!retained) void Promise.allSettled([original?.destroy(), revised?.destroy()])
  }
}
