/** Browser-local flattening of supported standard form appearances, PT-EDIT-012. */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFArray, PDFDict, PDFObject, PDFPage, PDFRef } from 'pdf-lib'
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
type Paint = { page: PDFPage; widget: PDFRef; appearance: PDFRef; matrix: Transform }
type Reader = Awaited<ReturnType<typeof openDocument>> & Pick<PDFDocumentProxy, 'getFieldObjects'>
const MAX_VISUAL_PAGES = 20
const MAX_PIXELS = 1_000_000
const unsupported = () => toolError('E-CONFIG-01', 'This form cannot be flattened without risking a visible change. Use a standard unsigned form with complete, visible appearances and no other annotations.', 'retry-file')
const invalidOutput = () => toolError('E-OUT-01', 'The flattened copy did not pass appearance verification. The original was not changed.', 'retry-job')

/** Map the appearance's transformed bounding box into the widget rectangle. */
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

async function makeCopy(bytes: Uint8Array) {
  const lib = await import('pdf-lib')
  const { PDFName, PDFRef, PDFDict, PDFArray, PDFStream, PDFNumber, PDFCheckBox, PDFRadioGroup } = lib
  const key = PDFName.of
  const doc = await loadWritable(bytes, { updateMetadata: false })
  const paints: Paint[] = []
  const removed = new Set<PDFRef>()
  const pages = doc.getPages()
  try {
    // Removing a widget with structural destinations or signed/optional
    // appearances would alter more than the supported visual form contract.
    if (doc.catalog.has(key('StructTreeRoot')) || doc.catalog.has(key('OCProperties'))) throw unsupported()
    const acro = doc.catalog.lookup(key('AcroForm'), PDFDict)
    const used = new Map<PDFDict, PDFRef[]>()
    const parsedFields = doc.getForm().getFields()
    const found = new Map<PDFDict, { normal: PDFRef; box: Transform }>()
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
        if (!(normal instanceof PDFRef)) throw unsupported()
        const stream = doc.context.lookup(normal, PDFStream)
        const s = stream.dict
        if (s.get(key('Subtype')) !== key('Form') || s.has(key('OC'))) throw unsupported()
        const rect = numbers(d.lookup(key('Rect'), PDFArray), 4, lib)
        // Reject imaginary or reversed widget rectangles instead of guessing placement.
        const bbox = numbers(s.lookup(key('BBox'), PDFArray), 4, lib)
        const mat = s.lookupMaybe(key('Matrix'), PDFArray)
        const mapping = appearanceTransform(bbox, mat ? numbers(mat, 6, lib) : [1, 0, 0, 1, 0, 0], rect)
        found.set(d, { normal, box: mapping })
      }
    }
    const duplicateWidgets = new Set<PDFRef>()
    for (const page of pages) {
      const annots = page.node.lookupMaybe(key('Annots'), PDFArray)
      if (!annots) continue
      const refs: PDFRef[] = []
      for (let i = 0; i < annots.size(); i++) {
        const ref = annots.get(i)
        if (!(ref instanceof PDFRef) || duplicateWidgets.has(ref)) throw unsupported()
        const d = doc.context.lookup(ref, PDFDict)
        const ap = found.get(d)
        const advertisedPage = d.get(key('P'))
        if (!ap || (advertisedPage && advertisedPage !== page.ref)) throw unsupported()
        duplicateWidgets.add(ref)
        found.delete(d)
        refs.push(ref)
        paints.push({ page, widget: ref, appearance: ap.normal, matrix: ap.box })
      }
      used.set(page.node, refs)
    }
    if (!paints.length || found.size) throw unsupported()
    const affected = new Set(paints.map(p => p.page))
    if (affected.size > MAX_VISUAL_PAGES) {
      throw toolError('E-CONFIG-01', 'Flattening can verify up to 20 pages with form fields. Split this form into smaller files first.', 'reduce-scope')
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
    tree(acro.get(key('Fields'))!, true)
    for (const p of paints) if (!removed.has(p.widget)) throw unsupported()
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
    // Follow page annotation order, which determines stacking between widgets.
    for (const p of paints) {
      const name = p.page.node.newXObject('FlattenedForm', p.appearance)
      p.page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(...p.matrix), lib.drawObject(name), lib.popGraphicsState())
    }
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
  const context = canvas.getContext('2d')
  if (!context || !('getImageData' in context)) throw invalidOutput()
  try {
    await page.render({ canvas, canvasContext: context, viewport, background: '#ffffff' } as unknown as Parameters<PDFPageProxy['render']>[0]).promise
    return context.getImageData(0, 0, w, h).data
  } finally { canvas.width = 0; canvas.height = 0 }
}

async function verifyCopy(input: Uint8Array, output: Uint8Array, affected: number[], pageCount: number) {
  let source: Reader | undefined, result: Reader | undefined
  try {
    source = await openDocument(input, { strict: true, quiet: true, maxCanvasBytes: MAX_PIXELS * 4 }) as Reader
    result = await openDocument(output, { strict: true, quiet: true, maxCanvasBytes: MAX_PIXELS * 4 }) as Reader
    if (source.numPages !== pageCount || result.numPages !== pageCount || (await result.getFieldObjects())?.size) throw invalidOutput()
    const changed = new Set(affected)
    for (let index = 1; index <= pageCount; index++) {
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
  } catch { throw invalidOutput() }
  finally { await source?.destroy(); await result?.destroy() }
}

/**
 * Flatten supported existing visible form appearances into a separately named PDF.
 * Optional edits use the same validated appearance writer as interactive exports.
 */
export async function flattenAcroForm(file: FileInput, edits: readonly AcroFormEdit[] = []): Promise<VerifiedOutput> {
  const { displayName } = validateFile(file.displayName, file.bytes, 'pdf')
  const fields = await inspectAcroForm(file)
  if (fields.some(field => field.kind === 'unsupported')) throw unsupported()
  const working = edits.length ? (await fillAcroForm(file, edits)).bytes : file.bytes
  const { flattened, pageCount, affected } = await makeCopy(working)
  await verifyCopy(working, flattened, affected, pageCount)
  return verifyOutput({ name: `${readableOutputStem(displayName, 'document')}-flattened.pdf`, mimeType: 'application/pdf', bytes: flattened, expectedPages: pageCount })
}
