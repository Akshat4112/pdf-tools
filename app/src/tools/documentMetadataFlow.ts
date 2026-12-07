import type { PDFDocument, PDFObject, PDFRef } from 'pdf-lib'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument } from '../engines/pdfjs'
import { loadWritable } from '../engines/pdflib'
import { CancelledError, runJob, type JobEvents } from '../jobs/orchestrator'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { QUOTAS, toolError } from '../registry'
import { readableOutputStem } from '../security/fileNames'
import { validateFile } from '../validation/validate'
import type { DocumentInfo, DocumentInfoInput } from './documentInfoFlow'

export const METADATA_EDIT_LIMIT = 250
export const METADATA_INSPECT_ONLY = 'This PDF is inspection only. Editing requires a readable PDF with no encryption, digital signature indicators or document-level XMP.'

export interface MetadataEditInput extends DocumentInfoInput {
  title?: string
  author?: string
  removeTitle?: boolean
  removeAuthor?: boolean
}

export function canEditDocumentMetadata(report: DocumentInfo): boolean {
  return !report.locked && report.encryption === 'none-reported'
    && report.signatureEntries === 0 && report.signatureFlag === false
    && report.xmp.length === 0 && report.warnings.length === 0
}

function normalize(value: string | undefined): string | undefined {
  const set = value?.trim().normalize('NFC')
  if (!set) return undefined
  if (set.length > METADATA_EDIT_LIMIT || /[\p{Cc}\p{Cs}]/u.test(set)) {
    throw toolError('E-CONFIG-01', 'Use one line of text, up to 250 characters, for each metadata field.', 'fix-field')
  }
  return set
}

type MetadataReader = Awaited<ReturnType<typeof openDocument>> & Pick<PDFDocumentProxy,'getMetadata'|'getSignatures'>
type PdfLib = typeof import('pdf-lib')
type InfoKey = 'Title' | 'Author'
const PRESERVED_FIELDS = ['Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate'] as const

/**
 * pdf-lib writes all context objects, including otherwise unreachable values.
 * Remove only the selected Info keys and their exclusive indirect strings.
 * A shared value or shared Info dictionary is not safe to change.
 */
function removeInfoFields(doc: PDFDocument, keys: readonly InfoKey[], lib: PdfLib, check: () => void): PDFRef[] {
  const { PDFName, PDFRef, PDFDict, PDFArray, PDFStream, PDFString, PDFHexString, PDFInvalidObject } = lib
  const { context } = doc
  const { Info: infoObject, ...rest } = context.trailerInfo
  if (!infoObject) return []
  const unsupported = () => toolError('E-CONFIG-01', 'This PDF uses shared or unsupported metadata references. No copy was prepared.', 'retry-file')
  const info = context.lookup(infoObject)
  if (!(info instanceof PDFDict)) throw unsupported()
  const removed = new Set<PDFRef>()
  for (const key of keys) {
    const name = PDFName.of(key), value = info.get(name, true)
    if (!value) continue
    const resolved = context.lookup(value)
    if (!(resolved instanceof PDFString || resolved instanceof PDFHexString || resolved === lib.PDFNull)) throw unsupported()
    if (value instanceof PDFRef) removed.add(value)
    info.delete(name)
  }
  const watched = new Set(removed)
  if (infoObject instanceof PDFRef) watched.add(infoObject)
  const seen = new Set<PDFObject>()
  const pending: PDFObject[] = []
  for (const value of Object.values(rest)) if (value) pending.push(value)
  pending.push(info)
  for (const [,value] of context.enumerateIndirectObjects()) pending.push(value)
  while (pending.length && watched.size) {
    check()
    const value = pending.pop()!
    if (seen.has(value)) continue
    seen.add(value)
    if (value instanceof PDFInvalidObject) throw unsupported()
    if (value instanceof PDFRef) {
      if (watched.has(value)) throw unsupported()
      // The referenced object is already in the enumerated context.
    } else if (value instanceof PDFDict) {
      for (const [,child] of value.entries()) pending.push(child)
    } else if (value instanceof PDFArray) {
      for (let i = 0; i < value.size(); i++) pending.push(value.get(i))
    } else if (value instanceof PDFStream) {
      pending.push(value.dict)
    }
  }
  for (const ref of removed) context.delete(ref)
  return [...removed]
}

async function abortable<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  let rejectAbort: (error: CancelledError) => void = () => {}
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject })
  const abort = () => rejectAbort(new CancelledError())
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) abort()
  try { return await Promise.race([pending, aborted]) }
  finally { signal.removeEventListener('abort', abort) }
}

export function startDocumentMetadataEdit(input: MetadataEditInput, events: JobEvents = {}) {
  return runJob('doc-info-edit', { ...input, file: { ...input.file } }, async (request, ctx): Promise<VerifiedOutput> => {
    const title = normalize(request.title), author = normalize(request.author)
    const removals: InfoKey[] = []
    if (request.removeTitle) removals.push('Title')
    if (request.removeAuthor) removals.push('Author')
    if ((request.removeTitle && title !== undefined) || (request.removeAuthor && author !== undefined)) {
      throw toolError('E-CONFIG-01', 'Choose either a new value or Remove for each metadata field.', 'fix-field')
    }
    if (title === undefined && author === undefined && !removals.length) {
      throw toolError('E-CONFIG-01', 'Enter a new title or author, or select a field to remove.', 'fix-field')
    }
    const file = validateFile(request.file.displayName, request.file.bytes, 'pdf')
    const check = () => { if (ctx.isCancelled()) throw new CancelledError() }
    const controller = new AbortController()
    const monitor = setInterval(() => { if (ctx.isCancelled()) controller.abort() }, 20)

    async function inspect(bytes: Uint8Array, output = false) {
      const doc = await openDocument(bytes, { strict: true, quiet: true, signal: controller.signal }) as MetadataReader
      try {
        const metadata = await abortable(doc.getMetadata(), controller.signal)
        check()
        const info = metadata.info as Record<string, unknown>
        const signatures = await abortable(doc.getSignatures(), controller.signal)
        check()
        if (info.EncryptFilterName !== null || info.IsSignaturesPresent !== false || (signatures?.length ?? 0) || metadata.metadata) {
          if (output) throw toolError('E-OUT-01', 'The PDF copy did not pass metadata verification.', 'retry-job')
          throw toolError('E-CONFIG-01', METADATA_INSPECT_ONLY, 'retry-file')
        }
        const geometry: number[][] = []
        if (removals.length) {
          for (let i = 1; i <= doc.numPages; i++) {
            check()
            const page = await abortable(doc.getPage(i), controller.signal) as unknown as PDFPageProxy
            try { geometry.push([...page.view, page.rotate, page.userUnit]) }
            finally { page.cleanup() }
          }
        }
        return { info, pages: doc.numPages, geometry }
      } finally { await doc.destroy() }
    }

    try {
      check()
      const source = await inspect(request.file.bytes)
      if (source.pages < 1 || source.pages > QUOTAS.maxPages) {
        throw toolError('E-INPUT-04', 'This PDF does not meet the current page count limits.', 'show-limits')
      }
      ctx.reportProgress(0.35, 'Preparing the PDF copy…')
      const writer = await loadWritable(request.file.bytes, { updateMetadata: false })
      // A malformed/undecodable catalog metadata packet may be invisible to the
      // inspector; refuse rather than create conflicting Info and XMP values.
      const lib = await import('pdf-lib')
      const { PDFDocument, PDFDict, PDFName } = lib
      if (writer.catalog.has(PDFName.of('Metadata')) || writer.catalog.has(PDFName.of('Perms'))) {
        throw toolError('E-CONFIG-01', METADATA_INSPECT_ONLY, 'retry-file')
      }
      const removed = removals.length ? removeInfoFields(writer, removals, lib, check) : []
      if (title !== undefined) writer.setTitle(title)
      if (author !== undefined) writer.setAuthor(author)
      check()
      const bytes = await writer.save({ updateFieldAppearances: false })
      ctx.reportProgress(0.75, 'Verifying the PDF copy…')
      const stem = readableOutputStem(file.displayName, 'document')
      const result = await verifyOutput({ name: `${stem}-metadata.pdf`, mimeType: 'application/pdf', bytes, expectedPages: source.pages })
      const roundtrip = await inspect(bytes, true)
      const verificationError = () => toolError('E-OUT-01', 'The PDF copy did not pass metadata verification.', 'retry-job')
      if (removals.length) {
        try {
          const output = await PDFDocument.load(bytes, { updateMetadata: false })
          const info = output.context.lookup(output.context.trailerInfo.Info)
          if (info && !(info instanceof PDFDict)) throw verificationError()
          if (removals.some(key => info?.get(PDFName.of(key), true) !== undefined)
            || removed.some(ref => output.context.lookup(ref) !== undefined)) throw verificationError()
        } catch { throw verificationError() }
      }
      if (
        roundtrip.pages !== source.pages
        || roundtrip.info.Title !== (request.removeTitle ? undefined : title ?? source.info.Title)
        || roundtrip.info.Author !== (request.removeAuthor ? undefined : author ?? source.info.Author)
        || roundtrip.geometry.some((page, i) => page.some((value, j) => value !== source.geometry[i]?.[j]))
        || PRESERVED_FIELDS.some(key => roundtrip.info[key] !== source.info[key])
      ) {
        throw verificationError()
      }
      check()
      return result
    } finally { clearInterval(monitor) }
  }, events)
}
