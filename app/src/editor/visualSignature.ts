import { readImageMetadata } from '../engines/imageMetadata'

/** In-memory visual image; not a certificate, cryptographic signature, or saved preset. */
export type VisualSignature = Readonly<{ bytes: Uint8Array; width: number; height: number }>
export type InkPoint = Readonly<{ x: number; y: number }>
export type SignatureSource = { kind: 'draw'; strokes: readonly (readonly InkPoint[])[] }
  | { kind: 'type'; name: string }
  | { kind: 'image'; file: File }

export const DRAW_WIDTH = 720
export const DRAW_HEIGHT = 240
export const MAX_SIGNATURE_STROKES = 48
export const MAX_STROKE_POINTS = 512
const IMAGE_BYTES = 5 * 1024 * 1024
const IMAGE_PIXELS = 4_000_000
const IMAGE_MAX_SIDE = 8192
const OUTPUT_MAX_SIDE = 1440
const INK_COLOR = '#172d50'

export function alphaBounds(rgba: Uint8ClampedArray, width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || rgba.length !== width * height * 4) {
    throw new Error('Invalid image dimensions.')
  }
  let x0 = width, x1 = -1, y0 = height, y1 = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!rgba[4 * (y * width + x) + 3]) continue
      x0 = Math.min(x0, x); x1 = Math.max(x1, x)
      y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }
}

function signatureText(value: string, limit: number, label: string) {
  if (value.length > limit * 4) throw new Error(`${label}: use up to ${limit} characters.`)
  const text = value.normalize('NFC').trim()
  if (Array.from(text).length > limit || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)) {
    throw new Error(`${label}: use up to ${limit} characters on one line.`)
  }
  return text
}

export function signatureDetails(initials: string, date: string) {
  const clean = signatureText(initials, 12, 'Initials')
  if (date) {
    const ms = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date + 'T00:00:00.000Z') : NaN
    if (!Number.isFinite(ms) || date.startsWith('0000-') || new Date(ms).toISOString().slice(0, 10) !== date) {
      throw new Error('Choose a valid date.')
    }
  }
  return [clean, date].filter(Boolean).join('  ·  ')
}

function surface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('This browser could not create a signature image.')
  return { canvas, context }
}

function drawSource(strokes: readonly (readonly InkPoint[])[]) {
  if (!strokes.length) throw new Error('Draw a signature first.')
  if (strokes.length > MAX_SIGNATURE_STROKES) throw new Error('This drawing has too many strokes.')
  const { canvas, context: c } = surface(DRAW_WIDTH, DRAW_HEIGHT)
  c.strokeStyle = INK_COLOR; c.lineWidth = 6; c.lineCap = 'round'; c.lineJoin = 'round'; c.fillStyle = INK_COLOR
  for (const stroke of strokes) {
    if (!stroke.length || stroke.length > MAX_STROKE_POINTS ||
      stroke.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.y < 0 || p.x > DRAW_WIDTH || p.y > DRAW_HEIGHT)) {
      throw new Error('This drawing could not be read.')
    }
    const start = stroke[0]!
    c.beginPath()
    if (stroke.length === 1) {
      c.arc(start.x, start.y, 3, 0, Math.PI * 2); c.fill()
    } else {
      c.moveTo(start.x, start.y)
      for (const p of stroke.slice(1)) c.lineTo(p.x, p.y)
      c.stroke()
    }
  }
  return canvas
}

function typedSource(name: string) {
  const text = signatureText(name, 80, 'Signature text')
  if (!text) throw new Error('Type a name or initials first.')
  const { canvas, context } = surface(1440, 190)
  context.font = 'italic 104px serif'
  context.fillStyle = INK_COLOR
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(text, 720, 93, 1320)
  return canvas
}

async function imageSource(file: File) {
  if (!file.size || file.size > IMAGE_BYTES) throw new Error('Choose a PNG or JPG image up to 5 MiB.')
  const data = await file.arrayBuffer()
  let meta: ReturnType<typeof readImageMetadata>
  try { meta = readImageMetadata(new Uint8Array(data)) }
  catch { throw new Error('Choose a valid static PNG or JPG image.') }
  if (meta.width * meta.height > IMAGE_PIXELS || Math.max(meta.width, meta.height) > IMAGE_MAX_SIDE) {
    throw new Error('Choose an image up to 4 million pixels and 8,192 pixels on either side.')
  }
  const image = new Image()
  const url = URL.createObjectURL(new Blob([data], { type: meta.kind === 'png' ? 'image/png' : 'image/jpeg' }))
  try {
    image.src = url
    await image.decode()
    if (image.naturalWidth * image.naturalHeight !== meta.width * meta.height) throw new Error('Unexpected image dimensions.')
    const { canvas, context } = surface(image.naturalWidth, image.naturalHeight)
    context.drawImage(image, 0, 0)
    return canvas
  } catch {
    throw new Error('This signature image could not be opened.')
  } finally { URL.revokeObjectURL(url) }
}

/** Rasterize locally; strip source metadata and remove only transparent padding, not white pixels. */
export async function makeVisualSignature(source: SignatureSource, initials = '', date = ''): Promise<VisualSignature> {
  const details = signatureDetails(initials, date)
  const input = source.kind === 'draw' ? drawSource(source.strokes) : source.kind === 'type' ? typedSource(source.name) : await imageSource(source.file)
  const rgba = input.getContext('2d')!.getImageData(0, 0, input.width, input.height)
  const bounds = alphaBounds(rgba.data, rgba.width, rgba.height)
  if (!bounds) throw new Error('No visible signature found.')
  const padding = details ? 12 : 0, footer = details ? 48 : 0
  const factor = Math.min(1, (OUTPUT_MAX_SIDE - 2 * padding) / bounds.width, (OUTPUT_MAX_SIDE - 2 * padding - footer) / bounds.height)
  const w = Math.max(1, Math.round(bounds.width * factor)), h = Math.max(1, Math.round(bounds.height * factor))
  const { canvas, context } = surface(Math.max(w, details ? 280 : 0) + 2 * padding, h + 2 * padding + footer)
  context.drawImage(input, bounds.x, bounds.y, bounds.width, bounds.height, Math.round((canvas.width - w) / 2), padding, w, h)
  if (details) {
    context.fillStyle = INK_COLOR
    context.textAlign = 'center'; context.textBaseline = 'middle'; context.font = '28px sans-serif'
    context.fillText(details, canvas.width / 2, h + padding + 30, canvas.width - 2 * padding)
  }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('This browser could not create a signature image.')
  return Object.freeze({ bytes: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height })
}
