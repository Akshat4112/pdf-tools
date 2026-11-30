import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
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
const PRESERVED_FIELDS = ['Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate'] as const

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
    if (title === undefined && author === undefined) {
      throw toolError('E-CONFIG-01', 'Enter a new title or author before preparing a copy.', 'fix-field')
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
        return { info, pages: doc.numPages }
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
      const { PDFName } = await import('pdf-lib')
      if (writer.catalog.has(PDFName.of('Metadata')) || writer.catalog.has(PDFName.of('Perms'))) {
        throw toolError('E-CONFIG-01', METADATA_INSPECT_ONLY, 'retry-file')
      }
      if (title !== undefined) writer.setTitle(title)
      if (author !== undefined) writer.setAuthor(author)
      check()
      const bytes = await writer.save({ updateFieldAppearances: false })
      ctx.reportProgress(0.75, 'Verifying the PDF copy…')
      const stem = readableOutputStem(file.displayName, 'document')
      const result = await verifyOutput({ name: `${stem}-metadata.pdf`, mimeType: 'application/pdf', bytes, expectedPages: source.pages })
      const roundtrip = await inspect(bytes, true)
      if (
        roundtrip.pages !== source.pages
        || roundtrip.info.Title !== (title ?? source.info.Title)
        || roundtrip.info.Author !== (author ?? source.info.Author)
        || PRESERVED_FIELDS.some(key => roundtrip.info[key] !== source.info[key])
      ) {
        throw toolError('E-OUT-01', 'The PDF copy did not pass metadata verification.', 'retry-job')
      }
      check()
      return result
    } finally { clearInterval(monitor) }
  }, events)
}
