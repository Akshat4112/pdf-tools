import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument, type PdfjsDocument } from '../engines/pdfjs'
import { loadWritable } from '../engines/pdflib'
import { CancelledError, runJob, type JobEvents } from '../jobs/orchestrator'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { QUOTAS, toolError } from '../registry'
import { readableOutputStem } from '../security/fileNames'
import { validateFile } from '../validation/validate'
import { makeCropPlan, type Box, type CropMargins, type CropPage } from './cropPlan'

export interface CropInput {
  file: { displayName: string; bytes: Uint8Array }
  margins: CropMargins
  pagesExpr?: string
}

type CropReader = PdfjsDocument & Pick<PDFDocumentProxy, 'getMetadata' | 'getSignatures'>

const SIGNED = 'This PDF contains a digital signature indicator. Use an unsigned copy to crop it.'

export async function inspectCropSource(bytes: Uint8Array, signal: AbortSignal): Promise<CropPage[]> {
  const doc = await openDocument(bytes, { strict: true, signal }) as CropReader
  try {
    const { info } = await doc.getMetadata()
    const signatures = await doc.getSignatures()
    if (('IsSignaturesPresent' in info && info.IsSignaturesPresent) || signatures?.length) throw toolError('E-CONFIG-01', SIGNED, 'retry-file')
    return await readPages(doc, signal)
  } finally { await doc.destroy() }
}

async function readPages(doc: PdfjsDocument, signal: AbortSignal): Promise<CropPage[]> {
  if (doc.numPages < 1) throw toolError('E-INPUT-03', 'The PDF has no readable pages.', 'retry-file')
  if (doc.numPages > QUOTAS.maxPages) throw toolError('E-INPUT-04', `The PDF exceeds the ${QUOTAS.maxPages}-page limit.`, 'show-limits')
  const pages: CropPage[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    if (signal.aborted) throw new CancelledError()
    const page = await doc.getPage(i) as unknown as PDFPageProxy
    try {
      const box = [...page.view] as Box, rotation = page.rotate, userUnit = page.userUnit
      if (box.length !== 4 || !box.every(Number.isFinite) || box[2] <= box[0] || box[3] <= box[1]
        || ![0, 90, 180, 270].includes(rotation) || !Number.isFinite(userUnit) || userUnit <= 0) {
        throw toolError('E-INPUT-03', 'A page has invalid crop geometry. Try a different PDF.', 'retry-file')
      }
      pages.push({ box, rotation, userUnit })
    } finally { page.cleanup() }
  }
  return pages
}

export function startCrop(input: CropInput, events: JobEvents = {}) {
  const request = { ...input, file: { ...input.file }, margins: { ...input.margins } }
  return runJob('crop', request, async ({ file, margins, pagesExpr }, ctx): Promise<VerifiedOutput> => {
    const meta = validateFile(file.displayName, file.bytes, 'pdf')
    const controller = new AbortController()
    const timer = setInterval(() => { if (ctx.isCancelled()) controller.abort() }, 20)
    const check = () => { if (ctx.isCancelled()) throw new CancelledError() }
    try {
      check()
      const source = await inspectCropSource(file.bytes, controller.signal)
      const plan = makeCropPlan(source, margins, pagesExpr)
      ctx.reportProgress(0.35, 'Preparing the PDF copy…')
      const pdf = await loadWritable(file.bytes, { updateMetadata: false })
      const { PDFName } = await import('pdf-lib')
      if (pdf.catalog.has(PDFName.of('Perms'))) throw toolError('E-CONFIG-01', SIGNED, 'retry-file')
      if (pdf.getPageCount() !== source.length) throw toolError('E-INPUT-03', 'The PDF readers disagree on the page count.', 'retry-file')
      for (const number of plan.selected) {
        check()
        const [x0, y0, x1, y1] = plan.pages[number - 1].box
        pdf.getPage(number - 1).setCropBox(x0, y0, x1 - x0, y1 - y0)
      }
      // Only the chosen CropBoxes change. Do not regenerate form appearances or add metadata.
      const bytes = await pdf.save({ updateFieldAppearances: false })
      check()
      if (bytes.length > QUOTAS.maxInputBytes) throw toolError('E-PROC-02', 'The cropped copy exceeds the 50 MiB output limit. Split the PDF first.', 'reduce-scope')
      ctx.reportProgress(0.72, 'Verifying crop geometry…')
      const reopened = await openDocument(bytes, { strict: true, signal: controller.signal })
      try {
        const actual = await readPages(reopened, controller.signal)
        if (actual.length !== plan.pages.length || actual.some((page, i) => {
          const wanted = plan.pages[i]
          return page.rotation !== wanted.rotation || page.userUnit !== wanted.userUnit ||
            page.box.some((edge, j) => Math.abs(edge - wanted.box[j]) * page.userUnit > 0.001)
        })) throw toolError('E-OUT-01', 'The cropped copy did not pass page geometry verification.', 'retry-job')
      } finally { await reopened.destroy() }
      check()
      return verifyOutput({ name: `${readableOutputStem(meta.displayName, 'document')}-cropped.pdf`, mimeType: 'application/pdf', bytes, expectedPages: source.length })
    } finally { clearInterval(timer) }
  }, events)
}
