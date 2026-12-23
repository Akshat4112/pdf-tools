/** Additive text and image painters for the browser-local PDF editor (PT-EDIT-002). */
import type { PDFDocument, PDFFont, PDFImage, PDFPage } from 'pdf-lib'
import { OVERLAY_SUPPORTED_CODEPOINTS } from '../assets/overlayCoverage'
import { IMAGE_LIMITS, readImageMetadata, type ImageMetadata } from '../engines/imageMetadata'
import { QUOTAS, toolError } from '../registry'
import { pagePointToPdf, type PageGeometry, type Rect } from './geometry'
import type { EditorObject } from './model'
import { isEditorFontFace, type EditorFontFace } from './fontChoice'

export type EditorContentObject = Extract<EditorObject, { kind: 'text' | 'image' }>
export type EditorAsset = { id: string; bytes: Uint8Array }
type TextLine = { text: string; x: number; baseline: number }
type Matrix = [number, number, number, number, number, number]
type PaintData =
  | { kind: 'text'; object: Extract<EditorContentObject, { kind: 'text' }>; font: PDFFont; lines: readonly TextLine[] }
  | { kind: 'image'; object: Extract<EditorContentObject, { kind: 'image' }>; image: PDFImage; matrix: Matrix }
export type PreparedEditorContent = {
  readonly document: PDFDocument
  readonly lib: typeof import('pdf-lib')
  readonly placements: ReadonlyMap<string, PaintData>
}

const MAX_OBJECTS = 300
const MAX_TEXT_POINTS = 1000
const MAX_TOTAL_TEXT_POINTS = 20_000
const MAX_IMAGE_BYTES = 16 * 1024 * 1024
const MAX_ASSETS = 100
const supported = new Set(OVERLAY_SUPPORTED_CODEPOINTS)
const bad = (message: string) => toolError('E-CONFIG-01', message, 'fix-field')
const tooMuch = () => toolError('E-INPUT-04', 'The images exceed this editor’s current size or pixel limit.', 'show-limits')

export function normalizeEditorText(value: string) {
  if (typeof value !== 'string' || value.length > MAX_TEXT_POINTS * 3) throw bad('Enter up to 1,000 characters for this text box.')
  const text = value.replace(/\r\n?/g, '\n').normalize('NFC')
  const chars = Array.from(text)
  if (chars.length > MAX_TEXT_POINTS || !text.trim()) throw bad('Enter 1–1,000 characters for this text box.')
  if (chars.some(char => char !== '\n' && !supported.has(char.codePointAt(0)!))) {
    throw bad('Some characters are not supported by this editor’s bundled font.')
  }
  return text
}

type Metrics = Pick<PDFFont, 'widthOfTextAtSize' | 'heightAtSize'>
/** PDF-local bottom-left coordinates, preserving explicit newlines and wrapping at spaces. */
export function layoutEditorText(font: Metrics, text: string, size: number, width: number, height: number): readonly TextLine[] {
  const valid = normalizeEditorText(text)
  if (![size, width, height].every(Number.isFinite) || size < 6 || size > 120 || width <= 0 || height <= 0) {
    throw bad('Choose a valid text size and box.')
  }
  const lines: string[] = []
  const measure = (s: string) => font.widthOfTextAtSize(s, size)
  const ascent = font.heightAtSize(size, { descender: false })
  const fullHeight = font.heightAtSize(size, { descender: true })
  const pitch = Math.max(fullHeight, size * 1.2)
  if (![ascent, fullHeight, pitch].every(n => Number.isFinite(n) && n > 0) || fullHeight < ascent) {
    throw bad('This font has invalid text metrics.')
  }
  for (const paragraph of valid.split('\n')) {
    if (!paragraph) { lines.push(''); continue }
    let pending = Array.from(paragraph)
    while (pending.length) {
      // Positive bundled-font advances permit bounded prefix search; remeasure
      // the emitted line as a final no-clipping check.
      let lo = 0, hi = pending.length
      while (lo < hi) {
        const mid = Math.floor((lo+hi+1)/2)
        if (measure(pending.slice(0,mid).join('')) <= width + 1e-6) lo = mid
        else hi = mid-1
      }
      const fit = lo
      if (!fit) throw bad('The text box is too narrow for this font size.')
      const lastSpace = pending.slice(0,fit).lastIndexOf(' ') + 1
      const take = fit < pending.length && lastSpace ? lastSpace : fit
      const line = pending.slice(0, take).join('').trimEnd()
      if (measure(line) > width + 1e-6) throw bad('The text does not fit this box.')
      lines.push(line)
      pending = pending.slice(take)
      // Only spaces separating wrapped lines are discarded.
      if (take === lastSpace) while (pending[0] === ' ') pending.shift()
    }
  }
  if (fullHeight + pitch * (lines.length - 1) > height + 1e-6) {
    throw bad('The text does not fit this box. Enlarge it, shorten the text, or reduce the font size.')
  }
  return Object.freeze(lines.map((line, i) => Object.freeze({ text: line, x: 0, baseline: height - ascent - i * pitch })))
}

// PDF images are drawn in a bottom-left coordinate frame. These unit-square
// maps implement all eight EXIF orientations; the output is always contain-fit.
const ORIENTATION = [[1,0,0,1,0,0],[-1,0,0,1,1,0],[-1,0,0,-1,1,1],[1,0,0,-1,0,1],[0,-1,-1,0,1,1],[0,-1,1,0,0,1],[0,1,1,0,0,0],[0,1,-1,0,1,0]] as const
export function layoutEditorImage(meta: ImageMetadata, width: number, height: number): Matrix {
  const transform = ORIENTATION[meta.orientation - 1]
  if (!transform || ![meta.width, meta.height, width, height].every(n => Number.isFinite(n) && n > 0)) throw bad('This image or its placement is invalid.')
  const swap = meta.orientation >= 5
  const ow = swap ? meta.height : meta.width, oh = swap ? meta.width : meta.height
  const scale = Math.min(width / ow, height / oh)
  const w = ow * scale, h = oh * scale
  const [a,b,c,d,e,f] = transform
  return [a*w,b*h,c*w,d*h,(width-w)/2+e*w,(height-h)/2+f*h]
}

/** Convert the drawing frame’s lower-left origin and physical-point axes exactly. */
export function editorContentFrame(page: PageGeometry, rect: Rect): Matrix {
  const o = pagePointToPdf(page, { x: rect.x, y: rect.y + rect.height })
  const r = pagePointToPdf(page, { x: rect.x + rect.width, y: rect.y + rect.height })
  const t = pagePointToPdf(page, { x: rect.x, y: rect.y })
  return [(r.x-o.x)/rect.width,(r.y-o.y)/rect.width,(t.x-o.x)/rect.height,(t.y-o.y)/rect.height,o.x,o.y]
}

async function editorFont(doc: PDFDocument, face: EditorFontFace) {
  const { default: fontkit } = await import('@pdf-lib/fontkit')
  const encoded = face === 'bold'
    ? (await import('../assets/editorBoldFont')).EDITOR_BOLD_FONT_BASE64
    : (await import('../assets/overlayFont')).OVERLAY_FONT_BASE64
  doc.registerFontkit(fontkit)
  return doc.embedFont(Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0)), { subset: true })
}

/** Validates dimensions/EXIF before embedding an asset; allows a caller to enforce batch quotas. */
export async function prepareEditorImage(doc: PDFDocument, bytes: Uint8Array, checkBudget?: (metadata: ImageMetadata) => void): Promise<{ image: PDFImage; metadata: ImageMetadata }> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_IMAGE_BYTES) throw tooMuch()
  const metadata = readImageMetadata(bytes)
  checkBudget?.(metadata)
  let image: PDFImage
  try { image = metadata.kind === 'jpeg' ? await doc.embedJpg(bytes) : await doc.embedPng(bytes) }
  catch { throw toolError('E-INPUT-03', 'An image could not be decoded.', 'retry-file') }
  if (image.width !== metadata.width || image.height !== metadata.height) throw bad('An image decoder reported different dimensions.')
  return { image, metadata }
}

function validId(id: string) { return typeof id === 'string' && id.length > 0 && id.length <= 120 }
function validateObject(object: EditorContentObject, pageCount: number) {
  const { id, pageNumber, opacity, rect } = object
  if (!validId(id) || !Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > pageCount ||
      !Number.isFinite(opacity) || opacity <= 0 || opacity > 1 ||
      !rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
      rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0 ||
      rect.x+rect.width > IMAGE_LIMITS.maxPagePt || rect.y+rect.height > IMAGE_LIMITS.maxPagePt) {
    throw bad('An editor placement does not fit within the supported document bounds.')
  }
}

/** Validate and embed resources once per output copy. Paint in mixed editor z-order separately. */
export async function prepareEditorContent(doc: PDFDocument, objects: readonly EditorContentObject[], assets: readonly EditorAsset[]): Promise<PreparedEditorContent> {
  const pageCount = doc.getPageCount()
  if (objects.length > MAX_OBJECTS || assets.length > MAX_ASSETS || pageCount < 1 || pageCount > QUOTAS.maxPages) throw tooMuch()
  const lib = await import('pdf-lib')
  const catalog = doc.catalog
  if (doc.isEncrypted || catalog.has(lib.PDFName.of('Perms'))) throw bad('Use an unsigned, unencrypted copy before adding content.')
  const source = new Map<string, Uint8Array>()
  let inputBytes = 0, pixels = 0, textPoints = 0
  for (const { id, bytes } of assets) {
    if (!validId(id) || source.has(id) || !(bytes instanceof Uint8Array)) throw bad('The image selection contains a missing or duplicate asset.')
    inputBytes += bytes.byteLength
    if (bytes.byteLength > MAX_IMAGE_BYTES || inputBytes > IMAGE_LIMITS.totalBytes) throw tooMuch()
    source.set(id, bytes.slice())
  }
  const placements = new Map<string, PaintData>()
  const fonts = new Map<EditorFontFace, PDFFont>()
  const photos = new Map<string, { image: PDFImage; meta: ImageMetadata }>()
  for (const object of objects) {
    validateObject(object, pageCount)
    const { id, rect } = object
    if (placements.has(id)) throw bad('There are duplicate editor object IDs.')
    if (object.kind === 'text') {
      const face = object.fontFace === undefined ? 'regular' : object.fontFace
      if (!isEditorFontFace(face)) throw bad('Choose a supported editor font face.')
      if (!/^#[0-9a-f]{6}$/i.test(object.color)) throw bad('Choose a valid text color.')
      let font = fonts.get(face)
      if (!font) {
        font = await editorFont(doc, face)
        fonts.set(face, font)
      }
      const value = normalizeEditorText(object.text)
      textPoints += Array.from(value).length
      if (textPoints > MAX_TOTAL_TEXT_POINTS) throw bad('The added text exceeds the current editor limit. Split it into separate edits.')
      const lines = layoutEditorText(font, value, object.fontSize, rect.width, rect.height)
      placements.set(id, { kind: 'text', object: { ...object, rect: { ...rect } }, font, lines })
    } else if (object.kind === 'image') {
      let photo = photos.get(object.assetId)
      if (!photo) {
        const bytes = source.get(object.assetId)
        if (!bytes) throw bad('An image was removed. Select the image again.')
        const prepared = await prepareEditorImage(doc, bytes, meta => {
          pixels += meta.width * meta.height
          if (pixels > IMAGE_LIMITS.totalPixels) throw tooMuch()
        })
        photo = { image: prepared.image, meta: prepared.metadata }
        photos.set(object.assetId, photo)
      }
      placements.set(id, { kind: 'image', object: { ...object, rect: { ...rect } }, image: photo.image, matrix: layoutEditorImage(photo.meta, rect.width, rect.height) })
    } else throw bad('This editor object is not a text or image placement.')
  }
  return { document: doc, lib, placements }
}

/**
 * Paint one prepared object in caller order. Uses the validated snapshot, not
 * any subsequently mutable editor input. The public flow must independently
 * validate the original PDF and verify the completed mixed-content download.
 */
export function paintEditorContent(page: PDFPage, geometry: PageGeometry, object: EditorContentObject, prepared: PreparedEditorContent) {
  const op = prepared.placements.get(object.id)
  if (!op || op.kind !== object.kind || prepared.document.getPage(op.object.pageNumber-1) !== page) throw bad('This editor placement was not prepared for that page.')
  const { rect, opacity } = op.object
  const lib = prepared.lib
  const [x0,y0,x1,y1] = geometry.view
  if (rect.x+rect.width > (x1-x0)*geometry.userUnit+1e-6 || rect.y+rect.height > (y1-y0)*geometry.userUnit+1e-6) {
    throw bad('An editor object is outside the visible page.')
  }
  const frame = editorContentFrame(geometry, rect)
  page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(...frame))
  try {
    if (op.kind === 'text') {
      const color = op.object.color.slice(1)
      const rgb = lib.rgb(parseInt(color.slice(0,2),16)/255, parseInt(color.slice(2,4),16)/255, parseInt(color.slice(4,6),16)/255)
      for (const line of op.lines) if (line.text) page.drawText(line.text, { x: line.x, y: line.baseline, font: op.font, size: op.object.fontSize, opacity, color: rgb })
    } else {
      page.pushOperators(lib.concatTransformationMatrix(...op.matrix))
      page.drawImage(op.image, { x: 0, y: 0, width: 1, height: 1, opacity })
    }
  } finally { page.pushOperators(lib.popGraphicsState()) }
}
