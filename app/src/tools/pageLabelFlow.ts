import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFDict, PDFDocument, PDFObject } from 'pdf-lib'
import { openDocument, type PdfjsDocument } from '../engines/pdfjs'
import { loadWritable } from '../engines/pdflib'
import { runJob, CancelledError, type JobEvents } from '../jobs/orchestrator'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { QUOTAS, toolError } from '../registry'
import { readableOutputStem } from '../security/fileNames'
import { validateFile } from '../validation/validate'
import { normalizePageLabelSections, previewPageLabels, STARTING_LABEL_SECTION, type PageLabelSection, type PageLabelStyle } from './pageLabelPlan'

type Reader = PdfjsDocument & Pick<PDFDocumentProxy, 'getPageLabels' | 'getSignatures' | 'getMetadata'>
type WriterLib = typeof import('pdf-lib')
type LocalFile = { displayName: string; bytes: Uint8Array }
export type PageLabelInput = { file: LocalFile; sections: readonly PageLabelSection[] }
const unreadable = () => toolError('E-INPUT-03', 'Existing page labels could not be verified and will not be overwritten.', 'retry-file')
const signed = () => toolError('E-CONFIG-01', 'Signed PDFs cannot be relabeled. Use an unsigned copy.', 'retry-file')
const failed = () => toolError('E-OUT-01', 'The exported labels or original page geometry could not be verified.', 'retry-job')

async function openSource(file: LocalFile, signal: AbortSignal) {
  validateFile(file.displayName, file.bytes, 'pdf')
  const pdf = await loadWritable(file.bytes, { updateMetadata: false })
  const lib = await import('pdf-lib')
  const key = lib.PDFName.of
  if (pdf.catalog.has(key('Perms'))) throw signed()
  const doc = await openDocument(file.bytes, { strict: true, signal }) as Reader
  try {
    const signatureFlags = pdf.catalog.lookupMaybe(key('AcroForm'), lib.PDFDict)?.lookupMaybe(key('SigFlags'), lib.PDFNumber)?.asNumber()
    const { info } = await doc.getMetadata()
    const signs = await doc.getSignatures()
    if (signatureFlags || ('IsSignaturesPresent' in info && info.IsSignaturesPresent) || signs?.length) throw signed()
    if (!doc.numPages || doc.numPages > QUOTAS.maxPages || doc.numPages !== pdf.getPageCount()) throw unreadable()
    return { pdf, doc, lib }
  } catch (error) {
    await doc.destroy()
    throw error
  }
}

/** Accept both leaf /Nums and nested /Kids number trees; reject cycles and malformed or ambiguous trees. */
function readSections(pdf: PDFDocument, lib: WriterLib, pageCount: number): PageLabelSection[] {
  const { PDFNumber, PDFName, PDFString, PDFHexString, PDFArray, PDFDict } = lib
  const key = PDFName.of
  const root = pdf.catalog.get(key('PageLabels'), true)
  if (!root) return [{ ...STARTING_LABEL_SECTION }]
  const sections: PageLabelSection[] = []
  const seen = new Set<PDFDict>()
  const readNode = (ref: PDFObject, depth: number) => {
    const node = pdf.context.lookup(ref)
    if (!(node instanceof PDFDict) || depth > 12 || seen.has(node) || seen.size >= 2*pageCount+8) throw unreadable()
    seen.add(node)
    const numbers = node.lookupMaybe(key('Nums'), PDFArray)
    const kids = node.lookupMaybe(key('Kids'), PDFArray)
    if (Boolean(numbers) === Boolean(kids)) throw unreadable()
    if (kids) {
      if (!kids.size() || kids.size() > pageCount) throw unreadable()
      for (let i=0; i<kids.size(); i++) readNode(kids.get(i),depth+1)
    }
    if (!numbers) return
    if (!numbers.size() || numbers.size()%2 || sections.length + numbers.size()/2 > pageCount) throw unreadable()
    for (let i=0; i<numbers.size(); i+=2) {
      const first = numbers.lookup(i, PDFNumber).asNumber()
      const dict = numbers.lookup(i+1, PDFDict)
      const style = dict.lookupMaybe(key('S'), PDFName)?.decodeText() ?? 'prefix'
      const type = dict.lookupMaybe(key('Type'), PDFName)
      if (type && type.decodeText() !== 'PageLabel') throw unreadable()
      const prefix = dict.lookupMaybe(key('P'), PDFString, PDFHexString)?.decodeText() ?? ''
      const start = dict.lookupMaybe(key('St'), PDFNumber)?.asNumber() ?? 1
      if (!Number.isInteger(start) || start < 1) throw unreadable()
      sections.push({ page:first+1, start, prefix, style:style as PageLabelStyle })
    }
  }
  try {
    readNode(root, 0)
    return normalizePageLabelSections(sections, pageCount)
  } catch { throw unreadable() }
}

function same<T>(left: readonly T[], right: readonly T[]): boolean {
  return left.length === right.length && left.every((value,i) => value === right[i])
}

async function verifiedSections(pdf: PDFDocument, doc: Reader, lib: WriterLib) {
  const sections = readSections(pdf, lib, doc.numPages)
  // Call the independent label reader only after bounding the number tree and its runs.
  const actual = await doc.getPageLabels()
  if (pdf.catalog.has(lib.PDFName.of('PageLabels')) &&
    (!actual || !same(actual, previewPageLabels(sections, doc.numPages)))) throw unreadable()
  return sections
}

export async function inspectPageLabels(file: LocalFile, signal: AbortSignal) {
  const { pdf, doc, lib } = await openSource(file,signal)
  try {
    return { count:doc.numPages, sections:await verifiedSections(pdf,doc,lib) }
  } finally { await doc.destroy() }
}

async function pageGeometry(doc: Reader, pageNumber: number) {
  const page = await doc.getPage(pageNumber) as unknown as PDFPageProxy
  try { return [...page.view, page.rotate, page.userUnit] }
  finally { page.cleanup() }
}

export function startPageLabels(input: PageLabelInput, events: JobEvents = {}) {
  const request = { file:{ ...input.file }, sections:input.sections.map(section=>({ ...section })) }
  return runJob('page-labels', request, async ({file,sections}, ctx): Promise<VerifiedOutput> => {
    const control = new AbortController()
    const monitor = setInterval(()=>{ if(ctx.isCancelled()) control.abort() },20)
    const check = () => { if(ctx.isCancelled()) throw new CancelledError() }
    let before: Reader | undefined, after: Reader | undefined
    try {
      check()
      const {pdf,doc,lib} = await openSource(file,control.signal)
      before = doc
      await verifiedSections(pdf,doc,lib)
      const valid = normalizePageLabelSections(sections,doc.numPages)
      const wanted = previewPageLabels(valid,doc.numPages)
      const key = lib.PDFName.of
      const pairs: PDFObject[] = []
      for (const section of valid) {
        const dict = pdf.context.obj({})
        if(section.style !== 'prefix') {
          dict.set(key('S'),key(section.style))
          if(section.start !== 1) dict.set(key('St'),lib.PDFNumber.of(section.start))
        }
        // Prefer plain PDFDocEncoding for simple prefixes. Use the standard
        // Unicode form elsewhere, avoiding literal-string escaping issues.
        if(section.prefix) dict.set(key('P'),/^[a-z0-9 ._:-]+$/i.test(section.prefix)
          ? lib.PDFString.of(section.prefix) : lib.PDFHexString.fromText(section.prefix))
        pairs.push(lib.PDFNumber.of(section.page-1),dict)
      }
      check()
      // Only the catalog's page-label data changes; do not regenerate fields or add metadata.
      pdf.catalog.set(key('PageLabels'),pdf.context.obj({ Nums:pairs }))
      ctx.reportProgress(.4,'Writing page labels…')
      const bytes = await pdf.save({ updateFieldAppearances:false })
      check()
      after = await openDocument(bytes, { strict:true, signal:control.signal }) as Reader
      const actual = await after.getPageLabels()
      if (!actual || !same(actual,wanted) || after.numPages !== before.numPages) throw failed()
      for(let page=1; page<=before.numPages; page++) {
        check()
        if (!same(await pageGeometry(before,page),await pageGeometry(after,page))) throw failed()
        ctx.reportProgress(.4+.55*page/before.numPages, `Verified page ${page}`)
      }
      check()
      return verifyOutput({ name:`${readableOutputStem(file.displayName,'document')}-labeled.pdf`, mimeType:'application/pdf', bytes, expectedPages:before.numPages })
    } finally { clearInterval(monitor); await Promise.all([before?.destroy(),after?.destroy()]) }
  },events)
}
