import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument, type PdfjsDocument } from '../engines/pdfjs'
import { loadWritable } from '../engines/pdflib'
import { applyEditorAction, createEditorState, type EditorObject } from '../editor/model'
import { pageSize, type PageGeometry } from '../editor/geometry'
import { prepareEditorContent, paintEditorContent, type EditorAsset, type EditorContentObject } from '../editor/content'
import { paintEditorMark } from '../editor/marks'
import { isNativeShape, NATIVE_SHAPE_ONLY, paintNativeEditorShape, validateNativeShapeDraft, verifyNativeShapeReceipts, type MarkOutput, type NativeShapeReceipt } from '../editor/nativeMarks'
import { CancelledError, runJob, type JobEvents } from '../jobs/orchestrator'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { QUOTAS, toolError } from '../registry'
import { readableOutputStem } from '../security/fileNames'
import { validateFile } from '../validation/validate'

export interface EditorInput {
  file: { displayName: string; bytes: Uint8Array }
  objects: readonly EditorObject[]
  assets: readonly EditorAsset[]
  markOutput?: MarkOutput
}
/** Flattening remains the default; native output is an explicit shape-only choice. Neither redacts. */
export const EDITOR_MARK_MODE = 'flattened'

type EditorReader = PdfjsDocument & Pick<PDFDocumentProxy, 'getMetadata' | 'getSignatures' | 'hasJSActions'>

async function readGeometry(doc: PdfjsDocument, signal: AbortSignal, inspectAnnotations: boolean): Promise<PageGeometry[]> {
  const pages: PageGeometry[] = []
  if (doc.numPages < 1 || doc.numPages > QUOTAS.maxPages) {
    throw toolError('E-INPUT-04', 'The document exceeds the page limit or has no readable pages.', 'show-limits')
  }
  for (let i = 1; i <= doc.numPages; i++) {
    if (signal.aborted) throw new CancelledError()
    const page = await doc.getPage(i) as unknown as PDFPageProxy
    try {
      if (inspectAnnotations && (await page.getAnnotations()).length) {
        throw toolError('E-CONFIG-01', 'This editor does not rewrite pages with existing annotations or form controls.', 'retry-file')
      }
      const geometry: PageGeometry = { view: [...page.view] as [number, number, number, number], rotation: page.rotate, userUnit: page.userUnit }
      try { pageSize(geometry) }
      catch { throw toolError('E-INPUT-03', 'A page has unsupported geometry.', 'retry-file') }
      pages.push(geometry)
    } finally { page.cleanup() }
  }
  return pages
}

export async function inspectEditorSource(bytes: Uint8Array, signal: AbortSignal) {
  const doc = await openDocument(bytes, { strict: true, signal }) as EditorReader
  try {
    const { info } = await doc.getMetadata()
    const signatures = await doc.getSignatures()
    if (('IsSignaturesPresent' in info && info.IsSignaturesPresent) || signatures?.length) {
      throw toolError('E-CONFIG-01', 'Use an unsigned copy to add content. This PDF has a signature indicator; rewriting could invalidate its digital signature.', 'retry-file')
    }
    if (await doc.hasJSActions()) throw toolError('E-CONFIG-01', 'PDF files with interactive scripts are not supported by this editor.', 'retry-file')
    return await readGeometry(doc, signal, true)
  } finally { await doc.destroy() }
}

/** Build only a new local copy. Every successful download is the exact copy reviewed. */
export function startEditorExport(input: EditorInput, events: JobEvents = {}, tool: 'edit-pdf' | 'sign-pdf' = 'edit-pdf') {
  const request = { file: { ...input.file }, objects: [...input.objects], assets: [...input.assets], markOutput: input.markOutput === undefined ? EDITOR_MARK_MODE : input.markOutput }
  return runJob(tool, request, async ({ file, objects, assets, markOutput }, ctx): Promise<VerifiedOutput> => {
    if (markOutput !== 'flattened' && markOutput !== 'native-shapes' || markOutput === 'native-shapes' && tool !== 'edit-pdf') {
      throw toolError('E-CONFIG-01', 'Choose a supported mark output.', 'fix-field')
    }
    const meta = validateFile(file.displayName, file.bytes, 'pdf')
    if (!objects.length) throw toolError('E-CONFIG-01', 'Add an item before reviewing the PDF copy.', 'fix-field')
    const controller = new AbortController()
    const timer = setInterval(() => { if (ctx.isCancelled()) controller.abort() }, 20)
    const check = () => { if (ctx.isCancelled()) throw new CancelledError() }
    try {
      const geometry = await inspectEditorSource(file.bytes, controller.signal)
      let validated = createEditorState(geometry)
      try {
        for (const object of objects) validated = applyEditorAction(validated, { type: 'add', object })
      } catch {
        throw toolError('E-CONFIG-01', 'One or more edits are outside the allowed page or size limits.', 'fix-field')
      }
      const native = markOutput === 'native-shapes'
      if (native) validateNativeShapeDraft(validated.objects, geometry)
      const receipts: NativeShapeReceipt[][] = geometry.map(() => [])
      check()
      ctx.reportProgress(0.25, 'Preparing the PDF copy…')
      const pdf = await loadWritable(file.bytes, { updateMetadata: false })
      const { PDFArray, PDFName } = await import('pdf-lib')
      if (pdf.catalog.has(PDFName.of('Perms')) || pdf.catalog.has(PDFName.of('AcroForm'))) {
        throw toolError('E-CONFIG-01', 'This editor cannot rewrite signed or interactive form PDFs.', 'retry-file')
      }
      if (native && pdf.getPages().some(page => {
        if (!page.node.has(PDFName.of('Annots'))) return false
        const annots = page.node.lookup(PDFName.of('Annots'))
        return !(annots instanceof PDFArray) || annots.size() !== 0
      })) throw toolError('E-CONFIG-01', 'Editable shape output requires a PDF without existing annotations.', 'retry-file')
      if (pdf.getPageCount() !== geometry.length) throw toolError('E-INPUT-03', 'The PDF readers disagree on the page count.', 'retry-file')
      const isContent = (object: EditorObject): object is EditorContentObject => object.kind === 'text' || object.kind === 'image'
      const content = validated.objects.filter(isContent)
      const imageIds = new Set(content.flatMap(object => object.kind === 'image' ? [object.assetId] : []))
      const preparation = await prepareEditorContent(pdf, content, assets.filter(asset => imageIds.has(asset.id)))
      for (const object of validated.objects) {
        check()
        const index = object.pageNumber - 1
        const page = pdf.getPage(index)
        if (native) {
          if (!isNativeShape(object)) throw toolError('E-CONFIG-01', NATIVE_SHAPE_ONLY, 'fix-field')
          receipts[index].push(paintNativeEditorShape(page, geometry[index], object))
        } else if (isContent(object)) paintEditorContent(page, geometry[index], object, preparation)
        else paintEditorMark(page, geometry[index], object)
      }
      const bytes = await pdf.save({ updateFieldAppearances: false })
      check()
      if (bytes.length > QUOTAS.maxInputBytes) throw toolError('E-PROC-02', 'The edited copy exceeds the 50 MiB output limit. Try fewer images.', 'reduce-scope')
      ctx.reportProgress(0.8, 'Verifying the edited copy…')
      const reopened = await openDocument(bytes, { strict: true, signal: controller.signal })
      try {
        const actual = await readGeometry(reopened, controller.signal, !native)
        if (actual.length !== geometry.length || actual.some((page, i) => {
          const wanted = geometry[i]
          return page.rotation !== wanted.rotation || page.userUnit !== wanted.userUnit ||
            page.view.some((edge, j) => Math.abs(edge - wanted.view[j]) * page.userUnit > 0.001)
        })) throw toolError('E-OUT-01', 'The edited copy did not pass page verification.', 'retry-job')
        if (native) for (let i=0; i<actual.length; i++) {
          check()
          const page = await reopened.getPage(i+1) as unknown as PDFPageProxy
          try {
            if (!verifyNativeShapeReceipts(await page.getAnnotations(), receipts[i])) {
              throw toolError('E-OUT-01', 'The editable annotations did not pass verification. No copy was prepared.', 'retry-job')
            }
          } finally { page.cleanup() }
        }
      } finally { await reopened.destroy() }
      check()
      return verifyOutput({ name: `${readableOutputStem(meta.displayName, 'document')}-${tool === 'sign-pdf' ? 'visually-signed' : 'edited'}.pdf`, mimeType: 'application/pdf', bytes, expectedPages: geometry.length })
    } finally { clearInterval(timer) }
  }, events)
}
