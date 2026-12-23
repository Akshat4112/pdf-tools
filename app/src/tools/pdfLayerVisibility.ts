/** Strict browser-local default visibility editing for flat PDF OCGs only. */
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFRawStream, PDFRef, PDFStream, PDFString } from 'pdf-lib'
import type { PDFObject } from 'pdf-lib'
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument } from '../engines/pdfjs'
import { independentContentEvidence, MAX_DOCUMENT_EVIDENCE, parsedRewriteHazard } from '../engines/pdfRewriteSafety'
import { CancelledError } from '../jobs/orchestrator'
import { QUOTAS, toOffsetZeroU8, toolError } from '../registry'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { readableOutputStem } from '../security/fileNames'

export const MAX_LAYER_BYTES = 20 * 1024 * 1024
const MAX_GROUPS = 64, MAX_OBJECTS = 20_000, MAX_DIRECT_NODES = 100_000, MAX_OPERATORS = 1_000_000
const N = PDFName.of
export interface PdfLayer { id: string; name: string; visible: boolean }
export type LayerVisibility = Readonly<Record<string, boolean>>
export interface PdfLayers { layers: PdfLayer[]; pageCount: number }
type ParsedLayers = { layers: PdfLayer[]; refs: Map<string, PDFRef>; properties: PDFDict; defaults: PDFDict }
interface PageEvidence { ref: string; geometry: number[]; operators: number[]; marks: string[]; contentEvidence: string }
const unsupported = () => toolError('E-CONFIG-01', 'This PDF uses unsupported, signed, or ambiguous layer settings. No visibility edit is available.', 'retry-file')
const verificationError = () => toolError('E-OUT-01', 'The layer visibility copy did not pass verification. No download was prepared.', 'retry-job')
const checkAbort = (signal: AbortSignal) => { if (signal.aborted) throw new CancelledError() }
const refId = (ref: PDFRef) => `${ref.objectNumber}R${ref.generationNumber || ''}`
const allowed = (dict: PDFDict, keys: string[]) => dict.keys().every(k => keys.includes(k.decodeText()))
const lookup = (doc: PDFDocument, dict: PDFDict, key: string) => doc.context.lookup(dict.get(N(key), true))
const safeString = (value: unknown): string => {
  if (!(value instanceof PDFString || value instanceof PDFHexString)) throw unsupported()
  const text = value.decodeText()
  if (!text.trim() || text.length > 256 || /[\p{Cc}\p{Cs}\p{Cf}]/u.test(text)) throw unsupported()
  return text
}
function validIntent(doc: PDFDocument, dict: PDFDict) {
  if (!dict.has(N('Intent'))) return
  const intent = lookup(doc, dict, 'Intent')
  if (intent !== N('View') && !(intent instanceof PDFArray && intent.size() === 1 && intent.lookup(0) === N('View'))) throw unsupported()
}
function readRefs(doc: PDFDocument, value: unknown, limit: number, known?: ReadonlyMap<string, PDFRef>): PDFRef[] {
  if (!(value instanceof PDFArray) || value.size() > limit) throw unsupported()
  const result: PDFRef[] = [], seen = new Set<string>()
  for (const ref of value.asArray()) {
    if (!(ref instanceof PDFRef) || seen.has(ref.tag) || !doc.context.lookup(ref) || (known && !known.has(refId(ref)))) throw unsupported()
    seen.add(ref.tag); result.push(ref)
  }
  return result
}
function parseLayers(doc: PDFDocument): ParsedLayers | null {
  if (!doc.catalog.has(N('OCProperties'))) return null
  const properties = lookup(doc, doc.catalog, 'OCProperties')
  if (!(properties instanceof PDFDict) || !allowed(properties, ['OCGs', 'D'])) throw unsupported()
  const groupRefs = readRefs(doc, lookup(doc, properties, 'OCGs'), MAX_GROUPS)
  if (!groupRefs.length) throw unsupported()
  const refs = new Map(groupRefs.map(ref => [refId(ref), ref]))
  const defaults = lookup(doc, properties, 'D')
  if (!(defaults instanceof PDFDict) || !allowed(defaults, ['Name', 'Creator', 'BaseState', 'ON', 'OFF', 'Order', 'Intent', 'ListMode'])) throw unsupported()
  validIntent(doc, defaults)
  for (const key of ['Name', 'Creator']) if (defaults.has(N(key))) safeString(lookup(doc, defaults, key))
  if (defaults.has(N('ListMode')) && lookup(doc, defaults, 'ListMode') !== N('AllPages')) throw unsupported()
  const base = defaults.has(N('BaseState')) ? lookup(doc, defaults, 'BaseState') : N('ON')
  if (base !== N('ON') && base !== N('OFF')) throw unsupported()
  const refList = (key: string) => defaults.has(N(key)) ? readRefs(doc, lookup(doc, defaults, key), MAX_GROUPS, refs) : []
  const on = new Set(refList('ON').map(refId)), off = new Set(refList('OFF').map(refId))
  if ([...on].some(id => off.has(id))) throw unsupported()
  const order = defaults.has(N('Order')) ? refList('Order') : groupRefs
  if (order.length !== groupRefs.length) throw unsupported()
  const layers = order.map(ref => {
    const group = doc.context.lookup(ref)
    if (!(group instanceof PDFDict) || !allowed(group, ['Type', 'Name', 'Intent']) || lookup(doc, group, 'Type') !== N('OCG')) throw unsupported()
    validIntent(doc, group)
    const id = refId(ref)
    return { id, name: safeString(lookup(doc, group, 'Name')), visible: on.has(id) || (!off.has(id) && base === N('ON')) }
  })
  // The saved catalog receives fresh direct dictionaries, not mutations of
  // any other references to the original configuration.
  return { layers, refs, properties, defaults }
}

/** Reject layer membership dictionaries, embedded-layer objects/annotations,
 * toggling actions, hidden usage policies and signature indicators anywhere in
 * the parsed graph. Unrelated ordinary resources are preserved, not modified. */
function inspectGraph(doc: PDFDocument, parsed: ParsedLayers, signal: AbortSignal) {
  if (doc.catalog.has(N('Perms')) || doc.catalog.has(N('AcroForm')) || doc.context.trailerInfo.Encrypt) throw unsupported()
  const objects = doc.context.enumerateIndirectObjects()
  if (objects.length > MAX_OBJECTS) throw unsupported()
  const groups = new Set([...parsed.refs.values()].map(ref => doc.context.lookup(ref)))
  const seen = new Set<PDFObject>(), stack = objects.map(([,obj]) => obj)
  while (stack.length) {
    checkAbort(signal)
    const obj = stack.pop()!
    if (seen.has(obj)) continue
    if (seen.size >= MAX_DIRECT_NODES || obj instanceof PDFInvalidObject) throw unsupported()
    seen.add(obj)
    if (obj instanceof PDFRef) {
      if (!doc.context.lookup(obj)) throw unsupported()
    } else if (obj instanceof PDFStream) {
      stack.push(obj.dict)
    } else if (obj instanceof PDFDict) {
      const type = lookup(doc, obj, 'Type'), action = lookup(doc, obj, 'S')
      if (type === N('OCMD') || (type === N('OCG') && !groups.has(obj)) || type === N('Sig') || action === N('SetOCGState')
        || lookup(doc, obj, 'FT') === N('Sig') || obj.has(N('ByteRange')) || obj.has(N('OC'))) throw unsupported()
      for (const [,value] of obj.entries()) stack.push(value)
    } else if (obj instanceof PDFArray) {
      for (const value of obj.asArray()) stack.push(value)
    }
  }
}
function checkVisibility(layers: PdfLayer[], values: LayerVisibility) {
  if (Object.keys(values).length !== layers.length || layers.some(layer => !Object.hasOwn(values, layer.id) || typeof values[layer.id] !== 'boolean')) throw unsupported()
}
export function initialLayerVisibility(layers: PdfLayer[]): LayerVisibility { return Object.fromEntries(layers.map(layer => [layer.id, layer.visible])) }
async function verifyConfig(native: PDFDocumentProxy, layers: PdfLayer[], signal: AbortSignal) {
  const config = await native.getOptionalContentConfig({ intent: 'display' })
  checkAbort(signal)
  const actual = [...config]
  if (actual.length !== layers.length || layers.some(layer => {
    const group = config.getGroup(layer.id)
    return !group || group.name !== layer.name || group.visible !== layer.visible
  })) throw unsupported()
  return config
}
async function assertUnsigned(native: PDFDocumentProxy, signal: AbortSignal) {
  const metadata = await native.getMetadata(), signatures = await native.getSignatures()
  checkAbort(signal)
  const info = metadata.info as Record<string, unknown>
  if (info.EncryptFilterName !== null || info.IsSignaturesPresent !== false || (signatures?.length ?? 0)) throw unsupported()
}
async function inspectPages(native: PDFDocumentProxy, writer: PDFDocument, layers: PdfLayer[], signal: AbortSignal): Promise<PageEvidence[]> {
  if (writer.getPageCount() !== native.numPages || !native.numPages || native.numPages > QUOTAS.maxPages) throw unsupported()
  const known = new Set(layers.map(layer => layer.id)), results: PageEvidence[] = []
  let total = 0, evidenceLength = 0
  for (let i = 1; i <= native.numPages; i++) {
    checkAbort(signal)
    const page = await native.getPage(i)
    try {
      checkAbort(signal)
      const id = refId(writer.getPage(i - 1).ref)
      const nativeId = page.ref ? `${page.ref.num}R${page.ref.gen || ''}` : ''
      if (nativeId !== id) throw unsupported()
      const { fnArray, argsArray } = await page.getOperatorList({ intent: 'display', annotationMode: 1 })
      checkAbort(signal)
      total += fnArray.length
      if (total > MAX_OPERATORS) throw unsupported()
      const marks: string[] = [], stack: boolean[] = []
      for (let j = 0; j < fnArray.length; j++) {
        const op = fnArray[j], args = argsArray[j]
        if (op === OPS.beginMarkedContent || op === OPS.beginMarkedContentProps) {
          const isLayer = args?.[0] === 'OC'
          if (isLayer) {
            const group = args?.[1] as { type?: string; id?: string } | undefined
            if (op !== OPS.beginMarkedContentProps || stack.includes(true) || group?.type !== 'OCG' || !group.id || !known.has(group.id)) throw unsupported()
            marks.push(`start:${group.id}`)
          }
          if (stack.length >= 64) throw unsupported()
          stack.push(isLayer)
        } else if (op === OPS.endMarkedContent) {
          if (!stack.length) throw unsupported()
          if (stack.pop()) marks.push('end')
        }
      }
      if (stack.length) throw unsupported()
      // PDF.js text extraction and operator lists include hidden OCG content;
      // compare their independent all-content evidence across visibility states.
      const contentEvidence = await independentContentEvidence(page, () => checkAbort(signal))
      evidenceLength += contentEvidence.length
      if (evidenceLength > MAX_DOCUMENT_EVIDENCE) throw unsupported()
      results.push({ ref: id, geometry: [...page.view, page.rotate, page.userUnit], operators: Array.from(fnArray), marks, contentEvidence })
    } finally { page.cleanup() }
  }
  return results
}
async function parseInput(bytes: Uint8Array, signal: AbortSignal) {
  checkAbort(signal)
  if (!bytes.length || bytes.length > MAX_LAYER_BYTES) throw toolError('E-INPUT-04', 'Layer review supports PDFs up to 20 MiB.', 'reduce-scope')
  const writer = await PDFDocument.load(toOffsetZeroU8(bytes), { updateMetadata: false, throwOnInvalidObject: true })
  checkAbort(signal)
  return writer
}
async function checkedLayers(writer: PDFDocument, native: PDFDocumentProxy, signal: AbortSignal) {
  const parsed = parseLayers(writer)
  if (!parsed) return null
  if (parsedRewriteHazard(writer, () => checkAbort(signal))) throw unsupported()
  inspectGraph(writer, parsed, signal)
  await assertUnsigned(native, signal)
  await verifyConfig(native, parsed.layers, signal)
  const pageEvidence = await inspectPages(native, writer, parsed.layers, signal)
  return { parsed, pageEvidence }
}
export async function inspectPdfLayers(bytes: Uint8Array, native: PDFDocumentProxy, signal: AbortSignal): Promise<PdfLayers> {
  const writer = await parseInput(bytes, signal)
  const checked = await checkedLayers(writer, native, signal)
  return { layers: checked?.parsed.layers ?? [], pageCount: native.numPages }
}
/** Build a fresh PDF.js config so the separate preview never mutates the reader. */
export async function layerPreviewConfiguration(native: PDFDocumentProxy, layers: PdfLayer[], values: LayerVisibility, signal: AbortSignal) {
  checkVisibility(layers, values)
  const config = await verifyConfig(native, layers, signal)
  for (const layer of layers) config.setVisibility(layer.id, values[layer.id], false)
  if (layers.some(layer => config.getGroup(layer.id)?.visible !== values[layer.id])) throw unsupported()
  return config
}

const cloneDict = (writer: PDFDocument, source: PDFDict) => {
  const result = PDFDict.withContext(writer.context)
  for (const [key, value] of source.entries()) result.set(key, value)
  return result
}
const dictExcept = (dict: PDFDict, keys: string[]) => dict.entries().filter(([key]) => !keys.includes(key.decodeText())).map(([key, value]) => [key.toString(), value.toString()])
const equalBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i])
function equalObject(a: PDFObject, b: PDFObject) {
  if (a instanceof PDFRawStream || b instanceof PDFRawStream) return a instanceof PDFRawStream && b instanceof PDFRawStream && a.dict.toString() === b.dict.toString() && equalBytes(a.contents, b.contents)
  if (a instanceof PDFStream || b instanceof PDFStream) return false
  return a.toString() === b.toString()
}
function assertOtherObjectsUnchanged(source: PDFDocument, out: PDFDocument, signal: AbortSignal) {
  const sourceObjects = source.context.enumerateIndirectObjects(), outObjects = out.context.enumerateIndirectObjects()
  if (sourceObjects.length !== outObjects.length || JSON.stringify(dictExcept(source.catalog, ['OCProperties'])) !== JSON.stringify(dictExcept(out.catalog, ['OCProperties']))) throw verificationError()
  const outByRef = new Map(outObjects.map(([ref, object]) => [ref.tag, object]))
  for (const [ref, object] of sourceObjects) {
    checkAbort(signal)
    const actual = outByRef.get(ref.tag)
    if (!actual || (object === source.catalog ? actual !== out.catalog : !equalObject(object, actual))) throw verificationError()
  }
  const trailer = (doc: PDFDocument) => Object.entries(doc.context.trailerInfo).map(([key,value]) => [key, value?.toString()]).sort(([a],[b]) => String(a).localeCompare(String(b)))
  if (JSON.stringify(trailer(source)) !== JSON.stringify(trailer(out))) throw verificationError()
}

/** Change only the catalog's default layer config in a new, verified copy. No
 * layer content is removed. Reopen with an independent reader and also compare
 * all other serialized objects/streams against the original. */
export async function savePdfLayerVisibility(file: { bytes: Uint8Array; displayName: string }, values: LayerVisibility, signal: AbortSignal): Promise<VerifiedOutput> {
  const requested = { ...values }, writer = await parseInput(file.bytes, signal)
  const sourceNative = await openDocument(file.bytes, { strict: true, maxCanvasBytes: 8_000_000, signal }) as unknown as PDFDocumentProxy & { destroy(): Promise<void> }
  let source: NonNullable<Awaited<ReturnType<typeof checkedLayers>>>
  try {
    const found = await checkedLayers(writer, sourceNative, signal)
    if (!found) throw unsupported()
    source = found
  } finally { await sourceNative.destroy() }
  const { parsed, pageEvidence } = source
  checkVisibility(parsed.layers, requested)
  if (parsed.layers.every(layer => requested[layer.id] === layer.visible)) throw toolError('E-CONFIG-01', 'Change at least one layer before creating a copy.', 'fix-field')
  const properties = cloneDict(writer, parsed.properties), defaults = cloneDict(writer, parsed.defaults)
  defaults.set(N('BaseState'), N('ON'))
  defaults.set(N('ON'), writer.context.obj(parsed.layers.filter(layer => requested[layer.id]).map(layer => parsed.refs.get(layer.id)!)))
  defaults.set(N('OFF'), writer.context.obj(parsed.layers.filter(layer => !requested[layer.id]).map(layer => parsed.refs.get(layer.id)!)))
  properties.set(N('D'), defaults)
  writer.catalog.set(N('OCProperties'), properties)
  checkAbort(signal)
  const bytes = await writer.save({ updateFieldAppearances: false, addDefaultPage: false, useObjectStreams: false })
  checkAbort(signal)
  if (bytes.length > QUOTAS.maxInputBytes) throw verificationError()
  const original = await parseInput(file.bytes, signal)
  const outputWriter = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true })
  checkAbort(signal)
  assertOtherObjectsUnchanged(original, outputWriter, signal)
  const outputNative = await openDocument(bytes, { strict: true, maxCanvasBytes: 8_000_000, signal }) as unknown as PDFDocumentProxy & { destroy(): Promise<void> }
  try {
    const verified = await checkedLayers(outputWriter, outputNative, signal)
    if (!verified || JSON.stringify(dictExcept(parsed.properties, ['D'])) !== JSON.stringify(dictExcept(verified.parsed.properties, ['D']))
      || JSON.stringify(dictExcept(parsed.defaults, ['BaseState', 'ON', 'OFF'])) !== JSON.stringify(dictExcept(verified.parsed.defaults, ['BaseState', 'ON', 'OFF']))
      || lookup(outputWriter, verified.parsed.defaults, 'BaseState') !== N('ON')
      || ['ON','OFF'].some(key => {
        const actual = readRefs(outputWriter, lookup(outputWriter, verified.parsed.defaults, key), MAX_GROUPS, verified.parsed.refs).map(refId)
        return JSON.stringify(actual) !== JSON.stringify(parsed.layers.filter(layer => requested[layer.id] === (key === 'ON')).map(layer => layer.id))
      })
      || JSON.stringify(verified.pageEvidence) !== JSON.stringify(pageEvidence)
      || JSON.stringify(verified.parsed.layers) !== JSON.stringify(parsed.layers.map(layer => ({ ...layer, visible: requested[layer.id] })))) throw verificationError()
  } finally { await outputNative.destroy() }
  checkAbort(signal)
  return verifyOutput({ name: `${readableOutputStem(file.displayName, 'document')}-layer-visibility.pdf`, mimeType: 'application/pdf', bytes, expectedPages: pageEvidence.length })
}
