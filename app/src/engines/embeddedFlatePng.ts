import { zlibSync } from 'fflate'
import { PDFName, PDFNumber, type PDFRawStream } from 'pdf-lib'

// Experimental single-object conversion. Not wired to the public extractor.
export const FLATE_PNG_LIMITS = { encodedBytes: 8 * 1024 * 1024, pixels: 2_000_000, dimension: 8192 } as const
export const FLATE_PNG_BATCH_LIMITS = {
  candidates: 64,
  encodedBytes: 16 * 1024 * 1024,
  decodedBytes: 16 * 1024 * 1024,
  retainedBytes: 12 * 1024 * 1024,
} as const
const allowedKeys = new Set(['Type', 'Subtype', 'Length', 'Filter', 'Width', 'Height', 'ColorSpace', 'BitsPerComponent'])
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0)
  return value
})

type Result =
  | { kind: 'png'; bytes: Uint8Array<ArrayBuffer>; width: number; height: number }
  | { kind: 'unsupported' | 'over-limit' | 'invalid' | 'unavailable' }

function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const output = new Uint8Array(12 + data.length)
  const view = new DataView(output.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) output[4 + i] = type.charCodeAt(i)
  output.set(data, 8)
  let crc = 0xffffffff
  for (let i = 4; i < output.length - 4; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ output[i]) & 255]
  view.setUint32(output.length - 4, crc ^ 0xffffffff)
  return output
}

function png(rows: Uint8Array, width: number, height: number, channels: number) {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header[8] = 8
  header[9] = channels === 1 ? 0 : 2
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    chunk('IHDR', header), chunk('IDAT', zlibSync(rows, { level: 1 })), chunk('IEND', new Uint8Array())]
  const bytes = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let offset = 0
  for (const part of parts) { bytes.set(part, offset); offset += part.length }
  return bytes
}

/** Exports sample pixels, not original PNG bytes or a rendered PDF page. */
export function decodeEmbeddedFlatePng(object: PDFRawStream, signal?: AbortSignal): Promise<Result> {
  return decode(object, signal)
}

type Cost = { encoded: number; rows: number }
async function decode(object: PDFRawStream, signal?: AbortSignal, reserve?: (cost: Cost) => boolean): Promise<Result> {
  signal?.throwIfAborted()
  const lookup = (key: string) => object.dict.context.lookup(object.dict.get(PDFName.of(key)))
  const name = (key: string) => { const v = lookup(key); return v instanceof PDFName ? v.decodeText() : undefined }
  const integer = (key: string) => { const v = lookup(key); return v instanceof PDFNumber ? v.asNumber() : NaN }
  if (object.dict.keys().some(key => !allowedKeys.has(key.decodeText())) ||
      (object.dict.has(PDFName.of('Type')) && name('Type') !== 'XObject') ||
      name('Subtype') !== 'Image' || name('Filter') !== 'FlateDecode' ||
      integer('BitsPerComponent') !== 8) return { kind: 'unsupported' }
  const colors = name('ColorSpace')
  const channels = colors === 'DeviceRGB' ? 3 : colors === 'DeviceGray' ? 1 : 0
  if (!channels) return { kind: 'unsupported' }
  const width = integer('Width'), height = integer('Height')
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return { kind: 'invalid' }
  const encoded = object.getContents()
  if (width > FLATE_PNG_LIMITS.dimension || height > FLATE_PNG_LIMITS.dimension ||
      width > Math.floor(FLATE_PNG_LIMITS.pixels / height) ||
      encoded.length > FLATE_PNG_LIMITS.encodedBytes) return { kind: 'over-limit' }
  if (!Number.isSafeInteger(integer('Length')) || integer('Length') !== encoded.length || encoded.length === 0) return { kind: 'invalid' }
  if (typeof DecompressionStream !== 'function') return { kind: 'unavailable' }

  const stride = width * channels, expected = stride * height
  if (reserve && !reserve({ encoded: encoded.length, rows: expected + height })) return { kind: 'over-limit' }
  const rows = new Uint8Array(expected + height) // each row starts with PNG filter 0
  let reader: ReadableStreamDefaultReader<Uint8Array>
  // Some browser engines expose the constructor without supporting this codec.
  try { reader = new Blob([Uint8Array.from(encoded).buffer]).stream().pipeThrough(new DecompressionStream('deflate')).getReader() }
  catch { signal?.throwIfAborted(); return { kind: 'unavailable' } }
  const cancel = () => { void reader.cancel().catch(() => undefined) }
  signal?.addEventListener('abort', cancel, { once: true })
  let offset = 0
  try {
    for (;;) {
      signal?.throwIfAborted()
      const { done, value } = await reader.read()
      signal?.throwIfAborted()
      if (done) break
      if (value.length > expected - offset) return { kind: 'invalid' }
      for (let index = 0; index < value.length;) {
        const col = offset % stride
        const count = Math.min(stride - col, value.length - index)
        rows.set(value.subarray(index, index + count), offset + Math.floor(offset / stride) + 1)
        offset += count
        index += count
      }
    }
    if (offset !== expected) return { kind: 'invalid' }
  } catch {
    signal?.throwIfAborted()
    return { kind: 'invalid' }
  } finally {
    signal?.removeEventListener('abort', cancel)
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  signal?.throwIfAborted()
  const bytes = png(rows, width, height, channels)
  signal?.throwIfAborted()
  return { kind: 'png', bytes, width, height }
}

type Png = Extract<Result, { kind: 'png' }>
type Skipped = 'unsupported' | 'invalid' | 'unavailable'
type BatchResult =
  | { kind: 'complete'; images: Array<Png & { candidateIndex: number }>; skipped: Partial<Record<Skipped, number>> }
  | { kind: 'over-limit' }

/**
 * Unwired batch experiment. The caller supplies already-enumerated objects;
 * this neither bounds PDF parsing nor replaces the public JPEG scanner.
 */
export async function probeEmbeddedFlateBatch(objects: readonly PDFRawStream[], signal?: AbortSignal, maxRetainedBytes: number = FLATE_PNG_BATCH_LIMITS.retainedBytes): Promise<BatchResult> {
  signal?.throwIfAborted()
  if (!Number.isSafeInteger(maxRetainedBytes) || maxRetainedBytes < 0 || maxRetainedBytes > FLATE_PNG_BATCH_LIMITS.retainedBytes) throw new RangeError('Invalid embedded PNG retention limit')
  if (objects.length > FLATE_PNG_BATCH_LIMITS.candidates) return { kind: 'over-limit' }
  const images: Array<Png & { candidateIndex: number }> = []
  const skipped: Partial<Record<Skipped, number>> = {}
  const seen = new WeakSet<PDFRawStream>()
  let encoded = 0, decoded = 0, retained = 0
  const reserve = (cost: Cost) => {
    if (cost.encoded > FLATE_PNG_BATCH_LIMITS.encodedBytes - encoded ||
        cost.rows > FLATE_PNG_BATCH_LIMITS.decodedBytes - decoded) return false
    // Charge accepted attempts before allocation, even if the decoder rejects them.
    encoded += cost.encoded
    decoded += cost.rows
    return true
  }
  for (const [index, object] of objects.entries()) {
    signal?.throwIfAborted()
    if (seen.has(object)) continue
    seen.add(object)
    const result = await decode(object, signal, reserve)
    signal?.throwIfAborted()
    if (result.kind === 'over-limit') return { kind: 'over-limit' }
    if (result.kind === 'png') {
      if (result.bytes.length > maxRetainedBytes - retained) return { kind: 'over-limit' }
      retained += result.bytes.length
      images.push({ ...result, candidateIndex: index + 1 })
    } else {
      skipped[result.kind] = (skipped[result.kind] ?? 0) + 1
    }
  }
  return { kind: 'complete', images, skipped }
}
