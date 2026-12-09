import { zlibSync } from 'fflate'
import { PDFName, PDFNumber, type PDFRawStream } from 'pdf-lib'

// Experimental single-object conversion. Not wired to the public extractor.
export const FLATE_PNG_LIMITS = { encodedBytes: 8 * 1024 * 1024, pixels: 2_000_000 } as const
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
export async function decodeEmbeddedFlatePng(object: PDFRawStream, signal?: AbortSignal): Promise<Result> {
  signal?.throwIfAborted()
  const lookup = (key: string) => object.dict.context.lookup(object.dict.get(PDFName.of(key)))
  const name = (key: string) => { const v = lookup(key); return v instanceof PDFName ? v.decodeText() : undefined }
  const integer = (key: string) => { const v = lookup(key); return v instanceof PDFNumber ? v.asNumber() : NaN }
  if (object.dict.keys().some(key => !allowedKeys.has(key.decodeText())) ||
      name('Subtype') !== 'Image' || name('Filter') !== 'FlateDecode' ||
      integer('BitsPerComponent') !== 8) return { kind: 'unsupported' }
  const colors = name('ColorSpace')
  const channels = colors === 'DeviceRGB' ? 3 : colors === 'DeviceGray' ? 1 : 0
  if (!channels) return { kind: 'unsupported' }
  const width = integer('Width'), height = integer('Height')
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return { kind: 'invalid' }
  const encoded = object.getContents()
  if (width > Math.floor(FLATE_PNG_LIMITS.pixels / height) ||
      encoded.length > FLATE_PNG_LIMITS.encodedBytes) return { kind: 'over-limit' }
  if (typeof DecompressionStream !== 'function') return { kind: 'unavailable' }

  const stride = width * channels, expected = stride * height
  const rows = new Uint8Array(expected + height) // each row starts with PNG filter 0
  const reader = new Blob([Uint8Array.from(encoded).buffer]).stream()
    .pipeThrough(new DecompressionStream('deflate')).getReader()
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
  return { kind: 'png', bytes: png(rows, width, height, channels), width, height }
}
