import type { PDFDocument } from 'pdf-lib'
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument, type PdfjsDocument } from '../engines/pdfjs'
import { loadWritable } from '../engines/pdflib'
import { CancelledError, runJob, type JobEvents } from '../jobs/orchestrator'
import { verifyOutput } from '../outputs/verify'
import { QUOTAS, toolError } from '../registry'
import { readableOutputStem } from '../security/fileNames'
import { validateFile } from '../validation/validate'
import { planPrintSheets, uprightMatrix, type PrintOptions, type PrintPage } from './printLayoutPlan'

interface PrintInput { file: { displayName: string; bytes: Uint8Array }; options: PrintOptions }

async function readPages(doc: PdfjsDocument, signal: AbortSignal): Promise<PrintPage[]> {
  if (!doc.numPages) throw toolError('E-INPUT-03', 'The PDF has no readable pages.', 'retry-file')
  const result: PrintPage[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    if (signal.aborted) throw new CancelledError()
    const page = await doc.getPage(n) as unknown as PDFPageProxy
    try { result.push({ box: [...page.view] as PrintPage['box'], rotation: page.rotate }) }
    finally { page.cleanup() }
  }
  return result
}

async function sourceDocument(file: PrintInput['file'], signal: AbortSignal) {
  validateFile(file.displayName, file.bytes, 'pdf')
  const reader = await openDocument(file.bytes, { strict: true, signal })
  try {
    const pages = await readPages(reader, signal)
    const pdf = await loadWritable(file.bytes, { updateMetadata: false })
    const { PDFName, PDFArray } = await import('pdf-lib')
    if (signal.aborted) throw new CancelledError()
    if (pdf.getPageCount() !== pages.length) throw toolError('E-INPUT-03', 'The PDF readers disagree on the page count.', 'retry-file')
    if (pdf.catalog.has(PDFName.of('AcroForm')) || pdf.catalog.has(PDFName.of('Perms'))) {
      throw toolError('E-CONFIG-01', 'Interactive or digitally signed PDFs are not supported. Use an unsigned, static copy.', 'retry-file')
    }
    if (pdf.catalog.has(PDFName.of('OCProperties')) || pdf.getPages().some(page => {
      const annots = page.node.get(PDFName.of('Annots'))
      const array = annots && pdf.context.lookup(annots)
      return page.node.has(PDFName.of('Group')) || (annots && (!(array instanceof PDFArray) || array.size() > 0))
    })) throw toolError('E-CONFIG-01', 'This PDF contains links, annotations, layers or a page transparency group. Use a static copy.', 'retry-file')
    return { pdf, pages }
  } finally { await reader.destroy() }
}

export async function inspectPrintSource(file: PrintInput['file'], signal: AbortSignal) {
  return (await sourceDocument(file, signal)).pages
}

async function drawSheets(source: PDFDocument, pages: PrintPage[], plan: ReturnType<typeof planPrintSheets>, cancelled: () => boolean, report: (fraction: number) => void) {
  const { PDFDocument, PDFName, degrees } = await import('pdf-lib')
  const output = await PDFDocument.create()
  for (const [i, slots] of plan.sheets.entries()) {
    if (cancelled()) throw new CancelledError()
    const sheet = output.addPage([plan.width, plan.height])
    for (const slot of slots) {
      if (slot.page === null) continue // explicit booklet padding: leave this cell white
      const sourcePage = source.getPage(slot.page - 1)
      if (!sourcePage.node.has(PDFName.of('Contents'))) continue // an intentional blank still occupies its slot
      const geometry = pages[slot.page - 1]
      const [left, bottom, right, top] = geometry.box
      const form = await output.embedPage(sourcePage, { left, bottom, right, top }, uprightMatrix(geometry))
      sheet.drawPage(form, { x: slot.x + (slot.rotation ? slot.width : 0), y: slot.y + (slot.rotation ? slot.height : 0), xScale: slot.scale, yScale: slot.scale, ...(slot.rotation ? { rotate: degrees(slot.rotation) } : {}) })
    }
    report((i + 1) / plan.sheets.length)
    // Let cancellation/progress paint between sheets, even for simple vector PDFs.
    if (!(i % 4)) await new Promise(resolve => setTimeout(resolve, 0))
  }
  return output.save()
}

export function startPrintLayout(input: PrintInput, events: JobEvents = {}) {
  const request = { file: { ...input.file }, options: { ...input.options, booklet: input.options.booklet && { ...input.options.booklet } } }
  return runJob('print-layout', request, async ({ file, options }, ctx) => {
    const controller = new AbortController()
    const timer = setInterval(() => { if (ctx.isCancelled()) controller.abort() }, 20)
    try {
      const { pdf, pages } = await sourceDocument(file, controller.signal)
      const plan = planPrintSheets(pages, options)
      const bytes = await drawSheets(pdf, pages, plan, ctx.isCancelled, fraction => ctx.reportProgress(0.15 + 0.6 * fraction, 'Arranging pages…'))
      if (ctx.isCancelled()) throw new CancelledError()
      if (bytes.length > QUOTAS.maxInputBytes) throw toolError('E-PROC-02', 'The new PDF exceeds the 50 MiB output limit. Split the source first.', 'reduce-scope')
      ctx.reportProgress(0.85, 'Verifying sheet count and size…')
      const reader = await openDocument(bytes, { strict: true, signal: controller.signal })
      try {
        const actual = await readPages(reader, controller.signal)
        if (actual.length !== plan.sheets.length || actual.some(({box: [x0, y0, x1, y1], rotation}) =>
          rotation !== 0 || Math.abs(x1 - x0 - plan.width) > 0.01 || Math.abs(y1 - y0 - plan.height) > 0.01)) {
          throw toolError('E-OUT-01', 'The generated PDF did not pass sheet-size verification.', 'retry-job')
        }
      } finally { await reader.destroy() }
      if (ctx.isCancelled()) throw new CancelledError()
      return verifyOutput({ name: `${readableOutputStem(file.displayName, 'document')}-${options.booklet ? `booklet-${options.booklet.binding}-${options.booklet.flip}-edge` : `${options.perSheet}-up`}.pdf`, mimeType: 'application/pdf', bytes, expectedPages: plan.sheets.length })
    } finally { clearInterval(timer) }
  }, events)
}
