import { PDFArray, PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, type PDFObject } from 'pdf-lib'
import { unzlibSync, zlibSync } from 'fflate'
import { toOffsetZeroU8, toolError } from '../registry'
import { parsedRewriteHazard } from './pdfRewriteSafety'

const name = PDFName.of
const maxObjects = 20_000
const maxRawStreamBytes = 8 * 1024 * 1024
const unsupported = () => toolError('E-CONFIG-01', 'This PDF contains structures that cannot be safely repacked. Try a simple, unsigned PDF.', 'retry-file')
const loadOptions = { updateMetadata: false, throwOnInvalidObject: true, parseSpeed: 128 }
const invalidOutput = () => toolError('E-OUT-01', 'The optimized copy did not pass content verification. Keep the original.', 'retry-job')
const equalBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, i) => value === b[i])

/**
 * Do not consolidate incremental or linearized revisions through a writer
 * that normalizes the entire file. A line-shaped marker inside a raw stream
 * can also trigger this conservative guard; the input then stays untouched.
 */
function assertSingleRevision(bytes: Uint8Array) {
  let endings = 0
  for (let at = bytes.indexOf(37); at !== -1; at = bytes.indexOf(37, at + 1)) {
    const atLineStart = at > 0 && (bytes[at - 1] === 10 || bytes[at - 1] === 13)
    if (atLineStart && bytes[at + 1] === 37 && bytes[at + 2] === 69 && bytes[at + 3] === 79 &&
      bytes[at + 4] === 70 && (at + 5 === bytes.length || [10, 13, 32, 9].includes(bytes[at + 5]))) {
      if (++endings > 1) throw unsupported()
    }
  }
  if (endings !== 1) throw unsupported()
}

function inspectGraph(doc: PDFDocument, check: () => void) {
  const entries = doc.context.enumerateIndirectObjects()
  if (entries.length > maxObjects) throw toolError('E-PROC-02', 'This PDF exceeds the content-preserving mode’s object limit.', 'reduce-scope')
  if (doc.catalog.has(name('Perms'))) throw toolError('E-CONFIG-01', 'This PDF contains document permission or digital signature indicators. Use an unsigned, unlocked copy.', 'retry-file')
  if (doc.context.trailerInfo.Encrypt || doc.catalog.has(name('Collection'))) throw unsupported()
  const form = doc.catalog.lookupMaybe(name('AcroForm'), PDFDict)
  if (form?.has(name('XFA'))) throw unsupported()
  const seen = new Set<PDFObject>()
  const pending = entries.map(([, value]) => value)
  while (pending.length) {
    check()
    const value = pending.pop()!
    if (seen.has(value)) continue
    seen.add(value)
    if (seen.size > 200_000) throw toolError('E-PROC-02', 'This PDF’s content graph exceeds the work limit.', 'reduce-scope')
    if (value instanceof PDFInvalidObject) throw unsupported()
    if (value instanceof PDFRef && !doc.context.lookup(value)) throw unsupported()
    if (value instanceof PDFDict) {
      if (value.has(name('ByteRange')) || value.get(name('Type')) === name('Sig') ||
        value.get(name('FT')) === name('Sig') || value.get(name('Type')) === name('DocTimeStamp')) {
        throw toolError('E-CONFIG-01', 'This PDF contains a digital signature indicator. Use an unsigned copy.', 'retry-file')
      }
      if (value.has(name('Linearized'))) throw unsupported()
      for (const [, child] of value.entries()) pending.push(child)
    } else if (value instanceof PDFArray) pending.push(...value.asArray())
    else if (value instanceof PDFStream) pending.push(value.dict)
  }
  return entries
}

/** Only rewrite unfiltered, untyped page content streams with a simple direct length. */
function contentRefs(doc: PDFDocument) {
  const refs = new Set<PDFRef>()
  for (const page of doc.getPages()) {
    const contents = page.node.get(name('Contents'))
    const resolved = doc.context.lookup(contents)
    const members = resolved instanceof PDFArray ? resolved.asArray() : [contents]
    for (const ref of members) {
      if (!(ref instanceof PDFRef)) continue
      const stream = doc.context.lookup(ref)
      if (stream instanceof PDFRawStream && stream.dict.keys().length === 1 && stream.dict.get(name('Length')) instanceof PDFNumber &&
        stream.getContentsSize() > 128 && stream.getContentsSize() <= maxRawStreamBytes) refs.add(ref)
    }
  }
  return refs
}

function assertSafeCompressionGraph(doc: PDFDocument, check: () => void = () => {}) {
  const hazard = parsedRewriteHazard(doc, check)
  if (hazard === 'signature-indicator') throw toolError('E-CONFIG-01', 'This PDF contains a digital signature indicator. Use an unsigned copy.', 'retry-file')
  if (hazard) throw unsupported()
}

/** Exclude protected, signed and unsupported PDFs before deliberately rasterizing. */
export async function assertCompressionSource(source: Uint8Array, expectedPages: number) {
  let doc: PDFDocument
  try { doc = await PDFDocument.load(toOffsetZeroU8(source), loadOptions) }
  catch { throw unsupported() }
  assertSafeCompressionGraph(doc)
  if (doc.getPageCount() !== expectedPages) throw unsupported()
  inspectGraph(doc, () => {})
}

export interface RepackResult { bytes: Uint8Array | null; attemptedBytes: number }

/** Best-effort exact-byte Flate compression plus object-stream packing; never reduces picture quality. */
export async function repackPdf(source: Uint8Array, expectedPages: number, check: () => void = () => {}): Promise<RepackResult> {
  const bytes = toOffsetZeroU8(source)
  assertSingleRevision(bytes)
  let original: PDFDocument
  try { original = await PDFDocument.load(bytes, loadOptions) }
  catch { throw unsupported() }
  check()
  assertSafeCompressionGraph(original, check)
  if (original.getPageCount() !== expectedPages) throw unsupported()
  const entries = inspectGraph(original, check)
  const transformed = new Map<PDFRef, PDFRawStream>()
  for (const ref of contentRefs(original)) {
    check()
    const stream = original.context.lookup(ref)
    if (!(stream instanceof PDFRawStream)) throw unsupported()
    const raw = stream.getContents()
    const packed = zlibSync(raw, { level: 8 })
    if (packed.length + 36 >= raw.length) continue
    const dict = stream.dict.clone(original.context)
    dict.set(name('Filter'), name('FlateDecode'))
    const replacement = PDFRawStream.of(dict, packed)
    transformed.set(ref, stream)
    original.context.assign(ref, replacement)
  }
  const candidate = await original.save({ useObjectStreams: true, updateFieldAppearances: false, addDefaultPage: false, objectsPerTick: 64 })
  check()
  if (candidate.length >= bytes.length) return { bytes: null, attemptedBytes: candidate.length }

  let readback: PDFDocument
  try { readback = await PDFDocument.load(candidate, loadOptions) }
  catch { throw invalidOutput() }
  check()
  if (readback.getPageCount() !== expectedPages ||
      Object.keys(original.context.trailerInfo).some(key => {
        const k = key as keyof typeof original.context.trailerInfo
        return original.context.trailerInfo[k]?.toString() !== readback.context.trailerInfo[k]?.toString()
      }) || readback.context.enumerateIndirectObjects().length !== entries.length) throw invalidOutput()
  // Compare every parsed indirect object (including unmodified encoded bytes,
  // links/forms and resources), not only the downloaded file's page count.
  for (const [ref] of entries) {
    check()
    const expected = original.context.lookup(ref), actual = readback.context.lookup(ref)
    if (expected instanceof PDFRawStream && actual instanceof PDFRawStream) {
      if (expected.dict.toString() !== actual.dict.toString() || !equalBytes(expected.getContents(), actual.getContents())) throw invalidOutput()
      const before = transformed.get(ref)
      // Only our own bounded streams are inflated, never a document-supplied compressed stream.
      if (before && !equalBytes(before.getContents(), unzlibSync(actual.getContents()))) throw invalidOutput()
    } else if (!expected || !actual || expected instanceof PDFStream || actual instanceof PDFStream ||
      expected.toString() !== actual.toString()) throw invalidOutput()
  }
  return { bytes: candidate, attemptedBytes: candidate.length }
}
