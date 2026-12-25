import { PDFArray, PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFRawStream, PDFRef } from 'pdf-lib'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument } from '../engines/pdfjs'
import { loadWritable } from '../engines/pdflib'
import { parsedRewriteHazard,independentContentEvidence,MAX_DOCUMENT_EVIDENCE } from '../engines/pdfRewriteSafety'
import { CancelledError, runJob, type JobEvents } from '../jobs/orchestrator'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { toolError } from '../registry'
import { readableOutputStem } from '../security/fileNames'
import { validateFile } from '../validation/validate'
import type { DocumentInfo, DocumentInfoInput } from './documentInfoFlow'

export const PAGE_LAYOUTS = [
  ['SinglePage', 'Single page'], ['OneColumn', 'Single column (continuous)'],
  ['TwoColumnLeft', 'Two columns (first page left)'], ['TwoColumnRight', 'Two columns (first page right)'],
  ['TwoPageLeft', 'Two pages (first page left)'], ['TwoPageRight', 'Two pages (first page right)'],
] as const
export const PAGE_MODES = [['UseNone', 'No navigation pane'], ['UseOutlines', 'Bookmarks'], ['UseThumbs', 'Page thumbnails']] as const
export const OPENING_ZOOM = [['Fit', 'Fit page'], ['FitH', 'Fit width'], ['100', '100%'], ['125', '125%'], ['150', '150%'], ['200', '200%']] as const
export type PageLayout = typeof PAGE_LAYOUTS[number][0]
export type PageMode = typeof PAGE_MODES[number][0]
export type OpeningZoom = typeof OPENING_ZOOM[number][0]
export interface ViewerPreferencesInput extends DocumentInfoInput {
  opening?: { page: number; zoom: OpeningZoom }
  layout?: PageLayout
  pane?: PageMode
}

const N = PDFName.of
export const VIEWER_INSPECT_ONLY = 'Viewer preference editing requires a readable, unencrypted PDF with no digital signature indicators.'
const unsupported = () => toolError('E-CONFIG-01', 'This PDF contains unsupported document structures or opening actions. No copy was prepared.', 'retry-file')
const invalid = () => toolError('E-CONFIG-01', 'Choose supported viewer settings and an existing opening page.', 'fix-field')
const verificationError = () => toolError('E-OUT-01', 'The PDF copy did not pass viewer preference and content preservation verification.', 'retry-job')

export function canEditViewerPreferences(report: DocumentInfo) {
  return !report.locked && report.encryption === 'none-reported' && report.signatureEntries === 0
    && report.signatureFlag === false && report.warnings.length === 0 && Boolean(report.pageCount)
}

function checkRequest(input: ViewerPreferencesInput, pages: number) {
  if (!input.opening && input.layout === undefined && input.pane === undefined) throw invalid()
  if (input.opening && (!Number.isInteger(input.opening.page) || input.opening.page < 1 || input.opening.page > pages
    || !OPENING_ZOOM.some(([option]) => option === input.opening!.zoom))) throw invalid()
  if (input.layout !== undefined && !PAGE_LAYOUTS.some(([option]) => option === input.layout)) throw invalid()
  if (input.pane !== undefined && !PAGE_MODES.some(([option]) => option === input.pane)) throw invalid()
}

/** No action dictionaries, named destinations, remote destinations, or arbitrary actions are overwritten. */
function checkExistingOpening(doc: PDFDocument) {
  if (!doc.catalog.has(N('OpenAction'))) return
  const action = doc.catalog.lookup(N('OpenAction'))
  if (!(action instanceof PDFArray)) throw unsupported()
  // Only an explicit local destination can be replaced. The independent reader
  // must also understand this array (see inspect below) before we change it.
  const target = action.get(0)
  if (!(target instanceof PDFRef) || !doc.getPages().some(page => page.ref.tag === target.tag)) throw unsupported()
}

function dictionaryEntries(dict: PDFDict, omit: ReadonlySet<string> = new Set()) {
  return dict.entries().filter(([key]) => !omit.has(key.decodeText()))
    .map(([key, value]) => [key.toString(), value.toString()] as const).sort(([a],[b]) => a.localeCompare(b))
}

/** Verify the full existing object set and untouched catalog fields. Stream bytes
 * are checked exactly without decoding private content or allocating string copies. */
function assertOnlyCatalogChanges(before: PDFDocument, after: PDFDocument, changed: ReadonlySet<string>, check: () => void) {
  const root = before.context.trailerInfo.Root
  if (!(root instanceof PDFRef) || after.context.trailerInfo.Root?.toString() !== root.toString()) throw verificationError()
  if (JSON.stringify(dictionaryEntries(before.catalog, changed)) !== JSON.stringify(dictionaryEntries(after.catalog, changed))) throw verificationError()
  const oldObjects = before.context.enumerateIndirectObjects().filter(([ref]) => ref.tag !== root.tag)
  const newObjects = after.context.enumerateIndirectObjects().filter(([ref]) => ref.tag !== root.tag)
  if (oldObjects.length !== newObjects.length) throw verificationError()
  for (const [ref, oldObject] of oldObjects) {
    check()
    const newObject = after.context.lookup(ref)
    if (!newObject || oldObject instanceof PDFInvalidObject || newObject instanceof PDFInvalidObject) throw verificationError()
    if (oldObject instanceof PDFRawStream) {
      if (!(newObject instanceof PDFRawStream)) throw verificationError()
      // A writer may recompute Length, but the encoded content and all other
      // stream dictionary entries must be identical, including Filter.
      const length = new Set(['Length'])
      if (JSON.stringify(dictionaryEntries(oldObject.dict, length)) !== JSON.stringify(dictionaryEntries(newObject.dict, length))) throw verificationError()
      const a = oldObject.getContents(), b = newObject.getContents()
      if (a.length !== b.length) throw verificationError()
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) throw verificationError()
        if (i % 65536 === 0) check()
      }
    } else if (oldObject instanceof PDFDict && newObject instanceof PDFDict) {
      if (JSON.stringify(dictionaryEntries(oldObject)) !== JSON.stringify(dictionaryEntries(newObject))) throw verificationError()
    } else if (oldObject.constructor !== newObject.constructor || oldObject.toString() !== newObject.toString()) throw verificationError()
  }
  for (const key of ['Info', 'ID'] as const) {
    if (before.context.trailerInfo[key]?.toString() !== after.context.trailerInfo[key]?.toString()) throw verificationError()
  }
  if (before.getPages().map(page => page.ref.tag).join(',') !== after.getPages().map(page => page.ref.tag).join(',')) throw verificationError()
}

type IndependentReader = Awaited<ReturnType<typeof openDocument>> & Pick<PDFDocumentProxy, 'getMetadata' | 'getSignatures' | 'getOpenAction' | 'getPageLayout' | 'getPageMode' | 'getPageIndex'>
async function abortable<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  let rejectAbort: (reason: CancelledError) => void = () => {}
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject })
  const abort = () => rejectAbort(new CancelledError())
  signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort()
  try { return await Promise.race([pending, aborted]) }
  finally { signal.removeEventListener('abort', abort) }
}

export function startDocumentViewerPreferences(input: ViewerPreferencesInput, events: JobEvents = {}) {
  return runJob('doc-info-viewer-preferences', { ...input, file: { ...input.file }, opening: input.opening && { ...input.opening } }, async (request, ctx): Promise<VerifiedOutput> => {
    const file = validateFile(request.file.displayName, request.file.bytes, 'pdf')
    const controller = new AbortController()
    const monitor = setInterval(() => { if (ctx.isCancelled()) controller.abort() }, 20)
    const check = () => { if (ctx.isCancelled()) throw new CancelledError() }
    const wait = <T>(promise: Promise<T>) => abortable(promise, controller.signal)
    async function inspect(bytes: Uint8Array, output = false) {
      const doc = await openDocument(bytes, { strict: true, quiet: true, signal: controller.signal, maxCanvasBytes: 4_000_000 }) as IndependentReader
      try {
        const info = (await wait(doc.getMetadata())).info as Record<string, unknown>
        const signatures = await wait(doc.getSignatures())
        if (info.EncryptFilterName !== null || info.IsSignaturesPresent !== false || (signatures?.length ?? 0)) {
          throw output ? verificationError() : toolError('E-CONFIG-01', VIEWER_INSPECT_ONLY, 'retry-file')
        }
        const action = await wait(doc.getOpenAction()), layout = await wait(doc.getPageLayout()), pane = await wait(doc.getPageMode())
        const geometry: number[][] = [], contentEvidence:string[]=[]
        let evidenceLength=0
        for (let i = 1; i <= doc.numPages; i++) {
          check(); const page = await wait(doc.getPage(i)) as unknown as PDFPageProxy
          try { geometry.push([...page.view, page.rotate, page.userUnit]);const proof=await independentContentEvidence(page,check);evidenceLength+=proof.length;if(evidenceLength>MAX_DOCUMENT_EVIDENCE)throw toolError('E-CONFIG-01','The PDF page-content preservation check exceeds the supported inspection limit.','reduce-scope');contentEvidence.push(proof) }
          finally { page.cleanup() }
        }
        if (output && request.opening) {
          const dest = action?.get('dest')
          const expected = request.opening.zoom
          if (!Array.isArray(dest) || !dest[0] || typeof dest[0] !== 'object'
            || (await wait(doc.getPageIndex(dest[0]))) + 1 !== request.opening.page
            || (expected === 'Fit' ? dest.length !== 2 || dest[1]?.name !== 'Fit'
              : expected === 'FitH' ? dest.length !== 3 || dest[1]?.name !== 'FitH' || dest[2] !== null
              : dest.length !== 5 || dest[1]?.name !== 'XYZ' || dest[2] !== null || dest[3] !== null || dest[4] !== Number(expected) / 100)) throw verificationError()
        }
        return { pages: doc.numPages, geometry, action, layout, pane, contentEvidence }
      } finally { await doc.destroy() }
    }
    try {
      check()
      const source = await inspect(request.file.bytes)
      checkRequest(request, source.pages)
      ctx.reportProgress(0.25, 'Preparing the PDF copy…')
      const writer = await loadWritable(request.file.bytes, { updateMetadata: false })
      const hazard=parsedRewriteHazard(writer,check)
      if(hazard==='signature-indicator')throw toolError('E-CONFIG-01',VIEWER_INSPECT_ONLY,'retry-file')
      if(hazard==='ambiguous-stream-length')throw toolError('E-CONFIG-01','A parsed PDF stream length does not match the declared length. No copy was prepared.','retry-file')
      if(hazard)throw unsupported()
      if (writer.catalog.has(N('Perms'))) throw toolError('E-CONFIG-01', VIEWER_INSPECT_ONLY, 'retry-file')
      if (writer.getPageCount() !== source.pages) throw unsupported()
      const changed = new Set<string>()
      if (request.opening) {
        checkExistingOpening(writer)
        if (writer.catalog.has(N('OpenAction')) && !Array.isArray(source.action?.get('dest'))) throw unsupported()
        const { page, zoom } = request.opening
        const ref = writer.getPage(page - 1).ref
        const dest = zoom === 'Fit' ? [ref,N('Fit')] : zoom === 'FitH' ? [ref,N('FitH'),null] : [ref,N('XYZ'),null,null,Number(zoom)/100]
        writer.catalog.set(N('OpenAction'), writer.context.obj(dest)); changed.add('OpenAction')
      }
      if (request.layout) { writer.catalog.set(N('PageLayout'), N(request.layout)); changed.add('PageLayout') }
      if (request.pane) { writer.catalog.set(N('PageMode'), N(request.pane)); changed.add('PageMode') }
      check()
      const bytes = await writer.save({ updateFieldAppearances: false, useObjectStreams: false })
      ctx.reportProgress(0.6, 'Verifying the PDF copy…')
      const result = await verifyOutput({ name: `${readableOutputStem(file.displayName, 'document')}-viewer-preferences.pdf`, mimeType: 'application/pdf', bytes, expectedPages: source.pages })
      const roundtrip = await inspect(bytes, true)
      if (roundtrip.pages !== source.pages || JSON.stringify(roundtrip.geometry) !== JSON.stringify(source.geometry)
        || JSON.stringify(roundtrip.contentEvidence)!==JSON.stringify(source.contentEvidence)
        || roundtrip.layout !== (request.layout ?? source.layout) || roundtrip.pane !== (request.pane ?? source.pane)) throw verificationError()
      const before = await loadWritable(request.file.bytes, { updateMetadata: false })
      const after = await loadWritable(bytes, { updateMetadata: false })
      if(parsedRewriteHazard(after,check))throw verificationError()
      assertOnlyCatalogChanges(before, after, changed, check)
      for (const [key, expected] of [['PageLayout',request.layout],['PageMode',request.pane]] as const) {
        if (expected !== undefined && after.catalog.get(N(key)) !== N(expected)) throw verificationError()
      }
      check(); return result
    } finally { clearInterval(monitor) }
  }, events)
}
