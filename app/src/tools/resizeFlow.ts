import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument, type PdfjsDocument } from '../engines/pdfjs'
import { loadWritable } from '../engines/pdflib'
import { CancelledError, runJob, type JobEvents } from '../jobs/orchestrator'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { QUOTAS, toolError } from '../registry'
import { readableOutputStem } from '../security/fileNames'
import { validateFile } from '../validation/validate'
import type { Box, CropPage } from './cropPlan'
import { makeResizePlan, resizeTransform, type ResizeOptions } from './resizePlan'

type Reader = PdfjsDocument & Pick<PDFDocumentProxy, 'getMetadata' | 'getSignatures'>
type InputFile = { displayName: string; bytes: Uint8Array }
export type ResizeInput = { file: InputFile; options: ResizeOptions }
const signed = () => toolError('E-CONFIG-01', 'This PDF contains a digital signature indicator. Use an unsigned copy.', 'retry-file')
const unsupported = (message: string) => toolError('E-CONFIG-01', message, 'retry-file')

async function readGeometry(doc: PdfjsDocument, signal: AbortSignal): Promise<CropPage[]> {
  if (doc.numPages < 1 || doc.numPages > QUOTAS.maxPages) {
    throw toolError('E-INPUT-04', 'Choose a PDF with 1 to 300 pages.', 'show-limits')
  }
  const pages: CropPage[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    if (signal.aborted) throw new CancelledError()
    const page = await doc.getPage(i) as unknown as PDFPageProxy
    try {
      const box = [...page.view] as Box
      const rotation = page.rotate, userUnit = page.userUnit
      if (box.length !== 4 || !box.every(Number.isFinite) || box[2] <= box[0] || box[3] <= box[1]
        || ![0, 90, 180, 270].includes(rotation) || !Number.isFinite(userUnit) || userUnit <= 0
        || !Number.isFinite((box[2] - box[0]) * userUnit) || !Number.isFinite((box[3] - box[1]) * userUnit)) {
        throw toolError('E-INPUT-03', 'A page has invalid geometry. Try a different PDF.', 'retry-file')
      }
      pages.push({ box, rotation, userUnit })
    } finally { page.cleanup() }
  }
  return pages
}

export async function inspectResizeSource(bytes: Uint8Array, signal: AbortSignal): Promise<CropPage[]> {
  const reader = await openDocument(bytes, { strict: true, signal }) as Reader
  try {
    const { info } = await reader.getMetadata()
    const signatures = await reader.getSignatures()
    if (('IsSignaturesPresent' in info && info.IsSignaturesPresent) || signatures?.length) throw signed()
    return await readGeometry(reader, signal)
  } finally { await reader.destroy() }
}

export function startResize(input: ResizeInput, events: JobEvents = {}) {
  const options = input.options.kind === 'margins' ? { ...input.options, margins: { ...input.options.margins } } : { ...input.options }
  return runJob('resize-pages', { file: { ...input.file }, options } as ResizeInput, async ({ file, options }, ctx): Promise<VerifiedOutput> => {
    const meta = validateFile(file.displayName, file.bytes, 'pdf')
    const controller = new AbortController()
    const check = () => { if (ctx.isCancelled()) throw new CancelledError() }
    const timer = setInterval(() => { if (ctx.isCancelled()) controller.abort() }, 20)
    try {
      check()
      const original = await inspectResizeSource(file.bytes, controller.signal)
      const plan = makeResizePlan(original, options)
      const pdf = await loadWritable(file.bytes, { updateMetadata: false })
      const { PDFDict, PDFName, PDFNumber, degrees } = await import('pdf-lib')
      const N = PDFName.of
      if (pdf.catalog.has(N('Perms'))) throw signed()
      if (pdf.getPageCount() !== original.length) throw unsupported('The PDF readers disagree on the page count.')
      if (pdf.catalog.has(N('StructTreeRoot'))) {
        throw unsupported('This tool does not change tagged PDFs because their document structure must be preserved.')
      }
      if (options.kind === 'blank') {
        if (pdf.catalog.has(N('PageLabels'))) throw unsupported('This PDF uses custom page labels. Blank-page insertion cannot preserve them yet.')
        pdf.insertPage(options.after, [options.width, options.height])
      } else {
        const names = pdf.catalog.lookupMaybe(N('Names'), PDFDict)
        if (pdf.catalog.has(N('Outlines')) || pdf.catalog.has(N('Dests')) || names?.has(N('Dests'))) {
          throw unsupported('This PDF has bookmarks or named destinations. Resizing cannot preserve their exact positions yet.')
        }
        const sourcePages = pdf.getPages()
        for (const inputPage of sourcePages) {
          const annotations = inputPage.node.Annots()
          for (let i = 0; annotations && i < annotations.size(); i++) {
            const annotation = annotations.lookupMaybe(i, PDFDict)
            const action = annotation?.lookupMaybe(N('A'), PDFDict)
            if (annotation?.has(N('Dest')) || action?.get(N('S')) === N('GoTo')) {
              throw unsupported('This PDF contains links to page positions. Resizing cannot preserve those positions yet.')
            }
          }
        }
        for (const [index, item] of plan.entries()) {
          if (!item.placement || item.source === undefined) continue
          check()
          const page = sourcePages[item.source - 1]
          if (page.node.Annots()?.size()) {
            throw unsupported(`Page ${item.source} contains annotations, links or form fields. Choose pages without those objects or insert a blank page instead.`)
          }
          const old = original[item.source - 1]
          const [left, bottom, right, top] = old.box
          if (page.node.Contents()) {
            const embedded = await pdf.embedPage(page, { left, bottom, right, top }, resizeTransform(old, item.placement))
            // A form BBox clips to the original visible page; a new margin cannot expose hidden edges.
            // Embed before replacing the page's resource dictionary, preserving the original resources.
            await embedded.embed()
            const resources = pdf.context.obj({ XObject: { ResizedSource: embedded.ref } })
            page.node.set(N('Resources'), resources)
            const stream = pdf.context.flateStream('q\n/ResizedSource Do\nQ\n')
            page.node.set(N('Contents'), pdf.context.register(stream))
          }
          const [, , w, h] = item.geometry.box
          page.setMediaBox(0, 0, w, h)
          page.setCropBox(0, 0, w, h)
          // Old printer boxes belong to a different coordinate system. Leave them at the new PDF defaults.
          page.node.delete(N('BleedBox')); page.node.delete(N('TrimBox')); page.node.delete(N('ArtBox'))
          page.setRotation(degrees(0))
          page.node.set(N('UserUnit'), PDFNumber.of(1))
          ctx.reportProgress(0.35 + index / plan.length * 0.3, `Changing page ${item.source}…`)
        }
      }
      check()
      const bytes = await pdf.save({ updateFieldAppearances: false })
      if (bytes.length > QUOTAS.maxInputBytes) throw toolError('E-PROC-02', 'The result exceeds 50 MiB. Try fewer pages.', 'reduce-scope')
      check()
      ctx.reportProgress(0.75, 'Checking the new page geometry…')
      const reopened = await openDocument(bytes, { strict: true, signal: controller.signal })
      try {
        const result = await readGeometry(reopened, controller.signal)
        if (result.length !== plan.length || result.some((page, i) => {
          const expected = plan[i].geometry
          return page.rotation !== expected.rotation || page.userUnit !== expected.userUnit
            || page.box.some((edge, j) => Math.abs(edge - expected.box[j]) * expected.userUnit > 0.001)
        })) throw toolError('E-OUT-01', 'The PDF did not pass page geometry verification.', 'retry-job')
      } finally { await reopened.destroy() }
      check()
      return verifyOutput({ name: `${readableOutputStem(meta.displayName, 'document')}-pages.pdf`, mimeType: 'application/pdf', bytes, expectedPages: plan.length })
    } finally { clearInterval(timer) }
  }, events)
}
