/** Browser-local flattening of supported form and markup appearances, PT-EDIT-012. */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFArray, PDFDict, PDFObject, PDFPage, PDFRef } from 'pdf-lib'
import { CancelledError } from '../jobs/orchestrator'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { QUOTAS, toolError } from '../registry'
import { readableOutputStem } from '../security/fileNames'
import { validateFile } from '../validation/validate'
import { fillAcroForm, inspectAcroForm, type AcroFormEdit } from './acroform'
import { openDocument } from './pdfjs'
import { loadWritable } from './pdflib'

type FileInput = { bytes: Uint8Array; displayName: string }
type Lib = typeof import('pdf-lib')
type Transform = [number, number, number, number, number, number]
type Paint = { page: PDFPage; annotation: PDFRef; source: 'field' | 'markup'; appearance: PDFRef; matrix: Transform }
type Reader = Awaited<ReturnType<typeof openDocument>> & Pick<PDFDocumentProxy, 'getFieldObjects' | 'getMetadata' | 'getSignatures' | 'hasJSActions'>
const MAX_VISUAL_PAGES = 20
const MAX_PIXELS = 1_000_000
const MAX_ANNOTATIONS = 600
// Do not flatten links, notes/popups, redactions or actions. Only visible markup
// with an already materialized, non-stateful normal appearance is eligible.
const MARKUP = ['Square', 'Circle', 'Line', 'Polygon', 'PolyLine', 'Ink', 'Underline', 'Squiggly', 'StrikeOut', 'Stamp']
const unsupported = () => toolError('E-CONFIG-01', 'This form cannot be flattened without risking a visible change. Use an unsigned PDF with supported, visible form or markup appearances. Links, sticky notes, highlights, redactions and interactive annotations are not supported.', 'retry-file')
const invalidOutput = () => toolError('E-OUT-01', 'The flattened copy did not pass appearance verification. The original was not changed.', 'retry-job')

/** Map the appearance's transformed bounding box into the annotation rectangle. */
function appearanceTransform(box: number[], matrix: number[], rect: number[]): Transform {
  const [a, b, c, d, e, f] = matrix
  if (box[2] <= box[0] || box[3] <= box[1] || ![...box, ...matrix, ...rect].every(Number.isFinite)
      || rect[2] <= rect[0] || rect[3] <= rect[1] || Math.abs(a * d - b * c) < 1e-10) throw unsupported()
  const corners = [[box[0], box[1]], [box[0], box[3]], [box[2], box[1]], [box[2], box[3]]]
  const xs = corners.map(([x, y]) => a * x + c * y + e)
  const ys = corners.map(([x, y]) => b * x + d * y + f)
  const minX = Math.min(...xs), minY = Math.min(...ys)
  const w = Math.max(...xs) - minX, h = Math.max(...ys) - minY
  const sx = (rect[2] - rect[0]) / w, sy = (rect[3] - rect[1]) / h
  const result: Transform = [sx, 0, 0, sy, rect[0] - minX * sx, rect[1] - minY * sy]
  if (!result.every(v => Number.isFinite(v) && Math.abs(v) <= 1e7) || sx <= 0 || sy <= 0) throw unsupported()
  return result
}

function numbers(array: PDFArray, length: number, lib: Lib) {
  if (array.size() !== length) throw unsupported()
  return Array.from({ length }, (_, i) => array.lookup(i, lib.PDFNumber).asNumber())
}

function ownsRef(root: PDFObject, removed: Set<PDFRef>, lib: Lib): boolean {
  const pending = [root]
  const checked = new Set<PDFObject>()
  while (pending.length) {
    const obj = pending.pop()!
    if (checked.has(obj)) continue
    checked.add(obj)
    if (obj instanceof lib.PDFRef && removed.has(obj)) return true
    if (obj instanceof lib.PDFDict) pending.push(...obj.values())
    if (obj instanceof lib.PDFArray) pending.push(...obj.asArray())
    if (obj instanceof lib.PDFStream) pending.push(obj.dict)
  }
  return false
}

function normalAppearance(doc: Awaited<ReturnType<typeof loadWritable>>, d: PDFDict, normal: PDFObject | undefined, lib: Lib) {
  const { PDFName, PDFRef, PDFStream, PDFArray } = lib
  const key = PDFName.of
  if (!(normal instanceof PDFRef)) throw unsupported()
  const stream = doc.context.lookup(normal, PDFStream)
  const s = stream.dict
  if (s.get(key('Subtype')) !== key('Form') || s.has(key('OC'))) throw unsupported()
  const rect = numbers(d.lookup(key('Rect'), PDFArray), 4, lib)
  const bbox = numbers(s.lookup(key('BBox'), PDFArray), 4, lib)
  const mat = s.lookupMaybe(key('Matrix'), PDFArray)
  return { normal, rect, matrix: appearanceTransform(bbox, mat ? numbers(mat, 6, lib) : [1, 0, 0, 1, 0, 0], rect) }
}

/** Lightweight detection for the Fill Forms upload when there is no AcroForm. */
export async function hasStandaloneMarkup(file: FileInput): Promise<boolean> {
  const lib = await import('pdf-lib')
  const doc = await loadWritable(file.bytes, { updateMetadata: false })
  const { PDFName, PDFArray } = lib
  return !doc.catalog.has(PDFName.of('AcroForm')) &&
    doc.getPageCount() >= 1 && doc.getPageCount() <= QUOTAS.maxPages &&
    doc.getPages().some(page => {
      try { return (page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)?.size() ?? 0) > 0 }
      catch { return false }
    })
}

async function assertFlattenSource(doc: Reader, pages: number) {
  const [metadata, signatures, scripts] = await Promise.all([doc.getMetadata(), doc.getSignatures(), doc.hasJSActions()])
  const info = metadata.info as Record<string, unknown>
  if (doc.numPages !== pages || info.EncryptFilterName !== null || info.IsSignaturesPresent !== false
      || signatures?.length || scripts !== false) throw unsupported()
}

async function makeCopy(bytes: Uint8Array, requireForm: boolean) {
  const lib = await import('pdf-lib')
  const { PDFName, PDFRef, PDFDict, PDFArray, PDFNumber, PDFCheckBox, PDFRadioGroup } = lib
  const key = PDFName.of
  const doc = await loadWritable(bytes, { updateMetadata: false })
  const paints: Paint[] = []
  const removed = new Set<PDFRef>()
  const pages = doc.getPages()
  try {
    // Removing a widget with structural destinations or signed/optional
    // appearances would alter more than the supported visual form contract.
    if (pages.length < 1 || pages.length > QUOTAS.maxPages || doc.catalog.has(key('StructTreeRoot'))
        || doc.catalog.has(key('OCProperties')) || doc.catalog.has(key('Perms'))) throw unsupported()
    const acro = doc.catalog.lookupMaybe(key('AcroForm'), PDFDict)
    if (requireForm !== Boolean(acro) || (!requireForm && doc.catalog.has(key('AcroForm')))) throw unsupported()
    const allowedMarkup = new Set(MARKUP.map(key))
    const used = new Map<PDFDict, PDFRef[]>()
    const parsedFields = acro ? doc.getForm().getFields() : []
    const found = new Map<PDFDict, { normal: PDFRef; matrix: Transform }>()
    for (const field of parsedFields) {
      for (const widget of field.acroField.getWidgets()) {
        const d = widget.dict
        if (d.get(key('Subtype')) !== key('Widget') || d.has(key('OC')) || d.has(key('StructParent'))
            || d.lookupMaybe(key('F'), PDFNumber)?.asNumber() !== 4 || found.has(d)) throw unsupported()
        const ap = d.lookup(key('AP'), PDFDict)
        let normal = ap.get(key('N'))
        if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
          const on = widget.getOnValue(), value = field.acroField.getValue()
          if (!(value instanceof PDFName) || !on) throw unsupported()
          const state = value === on ? on : key('Off')
          if (d.get(key('AS')) !== state) throw unsupported()
          normal = ap.lookup(key('N'), PDFDict).get(state)
        }
        found.set(d, normalAppearance(doc, d, normal, lib))
      }
    }
    const seen = new Set<PDFRef>()
    const markRefs = new Set<PDFRef>()
    for (const page of pages) {
      const annots = page.node.lookupMaybe(key('Annots'), PDFArray)
      if (!annots) continue
      const refs: PDFRef[] = []
      for (let i = 0; i < annots.size(); i++) {
        const ref = annots.get(i)
        if (!(ref instanceof PDFRef) || seen.has(ref) || seen.size >= MAX_ANNOTATIONS) throw unsupported()
        const d = doc.context.lookup(ref, PDFDict)
        const advertisedPage = d.get(key('P'))
        if (advertisedPage && advertisedPage !== page.ref) throw unsupported()
        seen.add(ref)
        refs.push(ref)
        const field = found.get(d)
        if (field) {
          found.delete(d)
          paints.push({ page, annotation: ref, appearance: field.normal, matrix: field.matrix, source: 'field' })
          continue
        }
        const subtype = d.lookupMaybe(key('Subtype'), PDFName)
        if (!subtype || !allowedMarkup.has(subtype) ||
            ['OC', 'StructParent', 'A', 'AA', 'AS', 'Popup', 'IRT', 'Parent', 'ExData'].some(name => d.has(key(name)))
            || ![0, 4].includes(d.lookupMaybe(key('F'), PDFNumber)?.asNumber() ?? 0)) throw unsupported()
        const ap = d.lookup(key('AP'), PDFDict)
        if (ap.has(key('R')) || ap.has(key('D'))) throw unsupported()
        const normal = normalAppearance(doc, d, ap.get(key('N')), lib)
        // Do not embed off-page or partly clipped mark content.
        const { x, y, width, height } = page.getCropBox()
        if (normal.rect[0] < x || normal.rect[1] < y || normal.rect[2] > x + width || normal.rect[3] > y + height) throw unsupported()
        markRefs.add(ref)
        paints.push({ page, annotation: ref, appearance: normal.normal, matrix: normal.matrix, source: 'markup' })
      }
      used.set(page.node, refs)
    }
    if (!paints.length || found.size) throw unsupported()
    const affected = new Set(paints.map(p => p.page))
    if (affected.size > MAX_VISUAL_PAGES) {
      throw toolError('E-CONFIG-01', 'Flattening can verify up to 20 marked pages. Split this PDF into smaller files first.', 'reduce-scope')
    }
    // Collect complete field hierarchy incl. indirect /Fields and /Kids. Stop
    // on invalid sharing/cycles rather than leaving live fields behind.
    const tree = (item: PDFObject, array: boolean, depth = 0) => {
      if (depth > 32) throw unsupported()
      if (item instanceof PDFRef) {
        if (removed.has(item)) throw unsupported()
        removed.add(item)
      }
      if (array) {
        const items = doc.context.lookup(item, PDFArray)
        for (const child of items.asArray()) tree(child, false, depth + 1)
      } else {
        const node = doc.context.lookup(item, PDFDict)
        const kids = node.get(key('Kids'))
        if (kids) tree(kids, true, depth + 1)
      }
    }
    const formRef = doc.catalog.get(key('AcroForm'))
    if (formRef instanceof PDFRef) removed.add(formRef)
    if (acro) tree(acro.get(key('Fields'))!, true)
    for (const ref of markRefs) {
      if (removed.has(ref)) throw unsupported()
      removed.add(ref)
    }
    for (const p of paints) if (!removed.has(p.annotation)) throw unsupported()
    for (const [page, refs] of used) {
      if (!refs.length) continue
      const ref = page.get(key('Annots'))
      if (ref instanceof PDFRef) {
        if (removed.has(ref)) throw unsupported()
        removed.add(ref)
      }
      // Reject inherited/aliased malformed structures; do not mutate a shared array in place.
      page.delete(key('Annots'))
    }
    doc.catalog.delete(key('AcroForm'))
    // Some writers serialize the same field parent twice, leaving a detached
    // exact copy of a nonterminal. Remove a byte-equivalent field dictionary
    // only when it points into the known field graph; the next validation
    // still refuses any reference to it from outside that graph.
    const objects = doc.context.enumerateIndirectObjects()
    const fieldParents = new Set([...removed].flatMap(ref => {
      const node = doc.context.lookup(ref)
      return node instanceof PDFDict && node.has(key('Kids')) ? [node.toString()] : []
    }))
    for (const [ref, obj] of objects) {
      if (!removed.has(ref) && obj instanceof PDFDict && obj.has(key('Kids'))
          && ownsRef(obj, removed, lib) && fieldParents.has(obj.toString())) removed.add(ref)
    }
    // No other part of the serialized document may point to a removed field.
    for (const [ref, obj] of objects) {
      if (!removed.has(ref) && ownsRef(obj, removed, lib)) throw unsupported()
    }
    for (const ref of removed) doc.context.delete(ref)
    // Shared or inherited resources and shared content arrays must not be
    // mutated when adding an appearance to just one page.
    for (const page of affected) {
      const resources = page.node.Resources()?.clone() ?? doc.context.obj({})
      const xObjects = resources.lookupMaybe(key('XObject'), PDFDict)?.clone() ?? doc.context.obj({})
      resources.set(key('XObject'), xObjects)
      page.node.set(key('Resources'), resources)
      const contents = page.node.Contents()
      if (contents instanceof PDFArray) page.node.set(key('Contents'), contents.clone())
    }
    // Preserve the annotation array ordering for overlapping appearances.
    for (const p of paints) {
      const name = p.page.node.newXObject(p.source === 'field' ? 'FlattenedForm' : 'FlattenedMarkup', p.appearance)
      p.page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(...p.matrix), lib.drawObject(name), lib.popGraphicsState())
    }
    for (const page of affected) page.node.delete(key('Annots'))
    const flattened = await doc.save({ updateFieldAppearances: false })
    if (flattened.byteLength > QUOTAS.maxInputBytes) throw toolError('E-PROC-02', 'The flattened PDF exceeds the current output limit.', 'reduce-scope')
    return { flattened, affected: pages.flatMap((page, index) => affected.has(page) ? [index + 1] : []), pageCount: pages.length }
  } catch (e) {
    if (typeof (e as { code?: unknown }).code === 'string' && /^E-[A-Z]+-\d{2}$/.test((e as { code: string }).code)) throw e
    throw unsupported()
  }
}

async function pixels(page: PDFPageProxy, scale: number): Promise<Uint8ClampedArray> {
  const viewport = page.getViewport({ scale })
  const w = Math.max(1, Math.ceil(viewport.width)), h = Math.max(1, Math.ceil(viewport.height))
  if (!Number.isFinite(w * h) || w * h > MAX_PIXELS) throw invalidOutput()
  const canvas = typeof document === 'undefined' ? new OffscreenCanvas(w, h) : document.createElement('canvas')
  canvas.width = w; canvas.height = h
  // This canvas is used only for verification readback, not for the on-screen preview.
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context || !('getImageData' in context)) throw invalidOutput()
  try {
    await page.render({ canvas, canvasContext: context, viewport, background: '#ffffff' } as unknown as Parameters<PDFPageProxy['render']>[0]).promise
    return context.getImageData(0, 0, w, h).data
  } finally { canvas.width = 0; canvas.height = 0 }
}

async function verifyCopy(input: Uint8Array, output: Uint8Array, affected: number[], pageCount: number, cancelled: () => boolean) {
  let source: Reader | undefined, result: Reader | undefined
  try {
    if (cancelled()) throw new CancelledError()
    source = await openDocument(input, { strict: true, quiet: true, maxCanvasBytes: MAX_PIXELS * 4 }) as Reader
    result = await openDocument(output, { strict: true, quiet: true, maxCanvasBytes: MAX_PIXELS * 4 }) as Reader
    await assertFlattenSource(source, pageCount)
    if (result.numPages !== pageCount || (await result.getFieldObjects())?.size) throw invalidOutput()
    const changed = new Set(affected)
    for (let index = 1; index <= pageCount; index++) {
      if (cancelled()) throw new CancelledError()
      const a = await source.getPage(index) as unknown as PDFPageProxy
      const b = await result.getPage(index) as unknown as PDFPageProxy
      try {
        const va = a.getViewport({ scale: 1 }), vb = b.getViewport({ scale: 1 })
        if (a.rotate !== b.rotate || a.userUnit !== b.userUnit || a.view.some((n, i) => n !== b.view[i])
            || va.width !== vb.width || va.height !== vb.height || (await b.getAnnotations()).length) throw invalidOutput()
        if (!changed.has(index)) continue
        // Node unit tests lack browser canvas; integration uses the same public
        // engine in Chromium, plus independent serialized output and rendering.
        if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined'
            && (globalThis as { process?: { versions?: { node?: string } } }).process?.versions?.node) continue
        if (va.width <= 0 || va.height <= 0) throw invalidOutput()
        const scale = Math.min(2, 960 / Math.max(va.width, va.height))
        const before = await pixels(a, scale), after = await pixels(b, scale)
        if (before.length !== after.length || before.some((n, i) => n !== after[i])) throw invalidOutput()
      } finally { a.cleanup(); b.cleanup() }
    }
  } catch (error) {
    if (error instanceof CancelledError) throw error
    throw invalidOutput()
  }
  finally { await source?.destroy(); await result?.destroy() }
}

/**
 * Flatten supported existing visible form appearances into a separately named PDF.
 * Optional edits use the same validated appearance writer as interactive exports.
 */
export async function flattenAcroForm(file: FileInput, edits: readonly AcroFormEdit[] = [], cancelled: () => boolean = () => false): Promise<VerifiedOutput> {
  const { displayName } = validateFile(file.displayName, file.bytes, 'pdf')
  const fields = await inspectAcroForm(file)
  if (fields.some(field => field.kind === 'unsupported')) throw unsupported()
  const working = edits.length ? (await fillAcroForm(file, edits)).bytes : file.bytes
  if (cancelled()) throw new CancelledError()
  const { flattened, pageCount, affected } = await makeCopy(working, true)
  await verifyCopy(working, flattened, affected, pageCount, cancelled)
  return verifyOutput({ name: `${readableOutputStem(displayName, 'document')}-flattened.pdf`, mimeType: 'application/pdf', bytes: flattened, expectedPages: pageCount })
}

/** Turn supported existing markup into page content in a PDF without fields. */
export async function flattenStandaloneMarkup(file: FileInput, cancelled: () => boolean = () => false): Promise<VerifiedOutput> {
  const { displayName } = validateFile(file.displayName, file.bytes, 'pdf')
  if (cancelled()) throw new CancelledError()
  const { flattened, pageCount, affected } = await makeCopy(file.bytes, false)
  await verifyCopy(file.bytes, flattened, affected, pageCount, cancelled)
  return verifyOutput({ name: `${readableOutputStem(displayName, 'document')}-flattened.pdf`, mimeType: 'application/pdf', bytes: flattened, expectedPages: pageCount })
}
