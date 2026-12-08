import type { PDFDict, PDFDocument, PDFObject, PDFRef } from 'pdf-lib'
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
export const METADATA_INSPECT_ONLY = 'This PDF is inspection only. Editing requires a readable PDF with no encryption, digital signature indicators or unreadable XMP.'
export const METADATA_XMP_REQUIRED = 'This PDF has document-level XMP. Select Remove document-level XMP to prepare a copy.'
export const ADDITIONAL_INFO_FIELDS = [
  ['Subject', 'Remove subject'],
  ['Keywords', 'Remove keywords'],
  ['Creator', 'Remove creator'],
  ['Producer', 'Remove producer'],
  ['CreationDate', 'Remove creation date'],
  ['ModDate', 'Remove modification date'],
] as const
export type AdditionalInfoKey = typeof ADDITIONAL_INFO_FIELDS[number][0]
type InfoKey = 'Title' | 'Author' | AdditionalInfoKey
const STANDARD_FIELDS: readonly InfoKey[] = ['Title', 'Author', ...ADDITIONAL_INFO_FIELDS.map(([key]) => key)]

export interface MetadataEditInput extends DocumentInfoInput {
  title?: string
  author?: string
  removeTitle?: boolean
  removeAuthor?: boolean
  removeInfo?: readonly AdditionalInfoKey[]
  removeXmp?: boolean
}

export function canEditDocumentMetadata(report: DocumentInfo): boolean {
  return !report.locked && report.encryption === 'none-reported'
    && report.signatureEntries === 0 && report.signatureFlag === false
    && report.xmpReadable !== false && report.warnings.length === 0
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
function unsupported() {
  return toolError('E-CONFIG-01', 'This PDF uses shared or unsupported metadata references. No copy was prepared.', 'retry-file')
}

function infoDictionary(doc: PDFDocument, lib: PdfLib): PDFDict | undefined {
  const { context } = doc
  if (context.trailerInfo.Info === undefined) return undefined
  const info = context.lookup(context.trailerInfo.Info)
  if (!(info instanceof lib.PDFDict)) throw unsupported()
  return info
}

/**
 * pdf-lib can write unreachable context objects. After detaching only the
 * selected fields, reject surviving aliases to the edited Info dictionary,
 * removed Info strings and removed XMP stream before deleting those objects.
 */
function assertExclusiveReferences(doc: PDFDocument, watched: Set<PDFRef>, lib: PdfLib, check: () => void) {
  const { PDFRef, PDFDict, PDFArray, PDFStream, PDFInvalidObject } = lib
  const { context } = doc
  const { Info: infoObject, ...rest } = context.trailerInfo
  const seen = new Set<PDFObject>()
  const pending: PDFObject[] = []
  for (const value of Object.values(rest)) if (value) pending.push(value)
  if (infoObject && !(infoObject instanceof PDFRef)) pending.push(infoObject)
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
}

function detachMetadata(doc: PDFDocument, keys: ReadonlySet<InfoKey>, removeXmp: boolean, lib: PdfLib, check: () => void): Set<PDFRef> {
  const { PDFName, PDFRef, PDFRawStream, PDFNumber, PDFString, PDFHexString } = lib
  const { context } = doc
  const removed = new Set<PDFRef>()
  const info = infoDictionary(doc, lib)
  for (const key of keys) {
    const name = PDFName.of(key), value = info?.get(name, true)
    if (!value) continue
    const resolved = context.lookup(value)
    if (!(resolved instanceof PDFString || resolved instanceof PDFHexString || resolved === lib.PDFNull)) throw unsupported()
    if (value instanceof PDFRef) removed.add(value)
    info?.delete(name)
  }
  if (removeXmp) {
    const metadataKey = PDFName.of('Metadata')
    const ref = doc.catalog.get(metadataKey, true)
    const stream = context.lookup(ref)
    // Restrict writes to a readable, indirect XML packet with a simple stream
    // dictionary. Per-page/embedded XMP is deliberately outside this operation.
    if (!(ref instanceof PDFRef) || !(stream instanceof PDFRawStream)
      || stream.dict.get(PDFName.of('Type')) !== metadataKey
      || stream.dict.get(PDFName.of('Subtype')) !== PDFName.of('XML')
      || !(stream.dict.get(PDFName.of('Length')) instanceof PDFNumber)
      || stream.dict.keys().some(key => !['Type', 'Subtype', 'Length', 'Filter'].includes(key.decodeText()))) throw unsupported()
    const filter = stream.dict.get(PDFName.of('Filter'), true)
    if (filter !== undefined && filter !== PDFName.of('FlateDecode')) throw unsupported()
    doc.catalog.delete(metadataKey)
    removed.add(ref)
  }
  const watched = new Set(removed)
  const infoRef = context.trailerInfo.Info
  if (infoRef instanceof PDFRef) watched.add(infoRef)
  assertExclusiveReferences(doc, watched, lib, check)
  for (const ref of removed) context.delete(ref)
  return removed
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
  return runJob('doc-info-edit', { ...input, file: { ...input.file }, removeInfo: [...(input.removeInfo ?? [])] }, async (request, ctx): Promise<VerifiedOutput> => {
    const title = normalize(request.title), author = normalize(request.author)
    const removals = new Set<InfoKey>()
    for (const key of request.removeInfo) {
      if (!ADDITIONAL_INFO_FIELDS.some(([allowed]) => allowed === key)) {
        throw toolError('E-CONFIG-01', 'Select only supported PDF Info fields to remove.', 'fix-field')
      }
      removals.add(key)
    }
    if (request.removeTitle) removals.add('Title')
    if (request.removeAuthor) removals.add('Author')
    if ((request.removeTitle && title !== undefined) || (request.removeAuthor && author !== undefined)) {
      throw toolError('E-CONFIG-01', 'Choose either a new value or Remove for each metadata field.', 'fix-field')
    }
    if (title === undefined && author === undefined && !removals.size && !request.removeXmp) {
      throw toolError('E-CONFIG-01', 'Enter a new title or author, or select metadata to remove.', 'fix-field')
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
        if (info.EncryptFilterName !== null || info.IsSignaturesPresent !== false || (signatures?.length ?? 0)) {
          if (output) throw toolError('E-OUT-01', 'The PDF copy did not pass metadata verification.', 'retry-job')
          throw toolError('E-CONFIG-01', METADATA_INSPECT_ONLY, 'retry-file')
        }
        if (doc.numPages < 1 || doc.numPages > QUOTAS.maxPages) {
          throw toolError('E-INPUT-04', 'This PDF does not meet the current page count limits.', 'show-limits')
        }
        const geometry: number[][] = []
        if (removals.size || request.removeXmp) {
          for (let i = 1; i <= doc.numPages; i++) {
            check()
            const page = await abortable(doc.getPage(i), controller.signal) as unknown as PDFPageProxy
            try { geometry.push([...page.view, page.rotate, page.userUnit]) }
            finally { page.cleanup() }
          }
        }
        return { info, pages: doc.numPages, geometry, hasXmp: Boolean(metadata.metadata), xmpReadable: Boolean(metadata.metadata && !metadata.metadata[Symbol.iterator]().next().done) }
      } finally { await doc.destroy() }
    }

    try {
      check()
      const source = await inspect(request.file.bytes)
      ctx.reportProgress(0.35, 'Preparing the PDF copy…')
      const writer = await loadWritable(request.file.bytes, { updateMetadata: false })
      const lib = await import('pdf-lib')
      const { PDFDocument, PDFName } = lib
      const xmpKey = PDFName.of('Metadata')
      if (writer.catalog.has(PDFName.of('Perms'))) throw toolError('E-CONFIG-01', METADATA_INSPECT_ONLY, 'retry-file')
      const catalogXmp = writer.catalog.has(xmpKey)
      // Refuse malformed/undecodable packets even if the user requests removal.
      if (catalogXmp !== source.hasXmp || (catalogXmp && !source.xmpReadable)) throw unsupported()
      if (catalogXmp && !request.removeXmp) throw toolError('E-CONFIG-01', METADATA_XMP_REQUIRED, 'fix-field')
      if (!catalogXmp && request.removeXmp) throw toolError('E-CONFIG-01', 'No supported document-level XMP packet was found.', 'fix-field')
      const before = infoDictionary(writer, lib)?.entries()
        .filter(([key]) => !removals.has(key.decodeText() as InfoKey)
          && !(title !== undefined && key === PDFName.of('Title'))
          && !(author !== undefined && key === PDFName.of('Author')))
        .map(([key, value]) => [key, value.toString()] as const) ?? []
      const removed = detachMetadata(writer, removals, Boolean(request.removeXmp), lib, check)
      if (title !== undefined) writer.setTitle(title)
      if (author !== undefined) writer.setAuthor(author)
      check()
      const bytes = await writer.save({ updateFieldAppearances: false })
      ctx.reportProgress(0.75, 'Verifying the PDF copy…')
      const stem = readableOutputStem(file.displayName, 'document')
      const result = await verifyOutput({ name: `${stem}-metadata.pdf`, mimeType: 'application/pdf', bytes, expectedPages: source.pages })
      const roundtrip = await inspect(bytes, true)
      const verificationError = () => toolError('E-OUT-01', 'The PDF copy did not pass metadata verification.', 'retry-job')
      try {
        const output = await PDFDocument.load(bytes, { updateMetadata: false })
        const info = infoDictionary(output, lib)
        if ([...removals].some(key => info?.get(PDFName.of(key), true) !== undefined)
          || [...removed].some(ref => output.context.lookup(ref) !== undefined)
          || before.some(([key, old]) => info?.get(key, true)?.toString() !== old)
          || output.catalog.has(xmpKey)) throw verificationError()
      } catch { throw verificationError() }
      if (
        roundtrip.pages !== source.pages || roundtrip.hasXmp
        || roundtrip.geometry.some((page, i) => page.some((value, j) => value !== source.geometry[i]?.[j]))
        || STANDARD_FIELDS.some(key => {
          const expected = removals.has(key) ? undefined
            : key === 'Title' ? title ?? source.info[key] : key === 'Author' ? author ?? source.info[key] : source.info[key]
          return roundtrip.info[key] !== expected
        })
      ) {
        throw verificationError()
      }
      check()
      return result
    } finally { clearInterval(monitor) }
  }, events)
}
