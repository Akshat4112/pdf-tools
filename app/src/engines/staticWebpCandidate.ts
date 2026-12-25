/** Bounded static WebP admission and normalization for the explicit candidate mode. */
export const WEBP_CANDIDATE_LIMITS = Object.freeze({
  maxFiles: 12,
  maxFileBytes: 8 * 1024 * 1024,
  totalFileBytes: 16 * 1024 * 1024,
  maxSide: 4096,
  maxPixels: 4_000_000,
  totalPixels: 8_000_000,
  maxTotalPngBytes: 36 * 1024 * 1024,
})

type Reason = 'container' | 'animation' | 'profile' | 'limits' | 'decode' | 'cancelled'
export class StaticWebpError extends Error {
  readonly reason: Reason
  constructor(reason: Reason, message: string) { super(message); this.reason = reason }
}
const container = (): never => { throw new StaticWebpError('container', 'This WebP container or frame header is damaged.') }
const unsupported = (): never => { throw new StaticWebpError('profile', 'Export this WebP as a static PNG before adding it. Embedded metadata and color profiles are not supported by this candidate.') }
const animation = (): never => { throw new StaticWebpError('animation', 'Animated WebP is not supported. Export a still frame to PNG first.') }
const limits = (): never => { throw new StaticWebpError('limits', 'The WebP selection exceeds the candidate image or batch limits.') }
const decode = (): never => { throw new StaticWebpError('decode', 'The browser could not normalize this WebP safely. Convert it to PNG first.') }
const check = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new StaticWebpError('cancelled', 'WebP conversion was cancelled.')
}

export interface WebpDimensions { width: number; height: number }
const fourcc = (bytes: Uint8Array, offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4))
const u24 = (bytes: Uint8Array, offset: number) => bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)
function bounded(width: number, height: number): WebpDimensions {
  if (width <= 0 || height <= 0) return container()
  if (width > WEBP_CANDIDATE_LIMITS.maxSide || height > WEBP_CANDIDATE_LIMITS.maxSide ||
      width * height > WEBP_CANDIDATE_LIMITS.maxPixels) return limits()
  return { width, height }
}

/** Inspect the RIFF envelope and frame dimensions before trusting a native decoder.
 * Not a full VP8 entropy validator. Accept only simple VP8/VP8L and static VP8X
 * with no metadata: a single VP8L or an optional ALPH chunk followed by one VP8. */
export function inspectStaticWebp(bytes: Uint8Array): WebpDimensions {
  if (bytes.byteLength > WEBP_CANDIDATE_LIMITS.maxFileBytes) return limits()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 20 || fourcc(bytes, 0) !== 'RIFF' || fourcc(bytes, 8) !== 'WEBP' ||
      view.getUint32(4, true) !== bytes.length - 8) return container()
  let pos = 12, flags = 0, canvas: WebpDimensions | undefined, alph = false, frame: WebpDimensions | undefined
  while (pos < bytes.length) {
    if (pos + 8 > bytes.length) return container()
    const chunk = fourcc(bytes, pos), size = view.getUint32(pos + 4, true)
    const start = pos + 8, end = start + size, next = end + (size & 1)
    if (next > bytes.length || ((size & 1) !== 0 && bytes[end] !== 0)) return container()
    if (chunk === 'ANIM' || chunk === 'ANMF') return animation()
    if (frame) return ['VP8 ', 'VP8L', 'VP8X', 'ALPH'].includes(chunk) ? container() : unsupported()
    if (chunk === 'VP8X') {
      if (pos !== 12 || size !== 10 || bytes[start + 1] || bytes[start + 2] || bytes[start + 3]) return container()
      flags = bytes[start]
      if (flags & 0x02) return animation()
      if (flags & 0xc1) return container()
      if (flags & 0x2c) return unsupported()
      canvas = bounded(u24(bytes, start + 4) + 1, u24(bytes, start + 7) + 1)
    } else if (chunk === 'ALPH') {
      if ((flags & 0x10) === 0 || alph || !canvas || size < 2) return container()
      const mode = bytes[start] & 3, pre = (bytes[start] >> 4) & 3
      if (mode > 1 || pre > 1 || (bytes[start] & 0xc0) !== 0 ||
          (mode === 0 && size !== 1 + canvas.width * canvas.height)) return container()
      alph = true
    } else if (chunk === 'VP8L') {
      if (size <= 5 || bytes[start] !== 0x2f || alph) return container()
      const header = view.getUint32(start + 1, true)
      if (header >>> 29) return container()
      frame = bounded((header & 0x3fff) + 1, ((header >>> 14) & 0x3fff) + 1)
      // VP8L's alpha header bit is a hint, not a basis for transparency decisions.
    } else if (chunk === 'VP8 ') {
      if (size <= 10 || bytes[start + 3] !== 0x9d || bytes[start + 4] !== 1 || bytes[start + 5] !== 0x2a) return container()
      const tag = u24(bytes, start)
      const width = view.getUint16(start + 6, true), height = view.getUint16(start + 8, true)
      if ((tag & 1) !== 0 || ((tag >>> 1) & 7) > 3 || (tag & 0x10) === 0 || (tag >>> 5) === 0 || (tag >>> 5) > size - 10 ||
          (width & 0xc000) !== 0 || (height & 0xc000) !== 0 || Boolean(flags & 0x10) !== alph) return container()
      frame = bounded(width, height)
    } else return unsupported()
    pos = next
  }
  if (!frame || (canvas && (canvas.width !== frame.width || canvas.height !== frame.height))) return container()
  return frame
}

/** Read no File bytes until encoded limits pass; finish admission of the entire
 * batch before native decode. Convert sequentially so canvases don't overlap.
 * An in-flight platform bitmap/blob operation is not interruptible; wait for its
 * return, release it and discard the batch instead of handing off a late result. */
export interface NormalizedWebp { blob: Blob; dimensions: WebpDimensions }

export async function normalizeStaticWebpEntries(files: readonly Blob[], signal?: AbortSignal): Promise<NormalizedWebp[]> {
  check(signal)
  if (!files.length || files.length > WEBP_CANDIDATE_LIMITS.maxFiles ||
      files.some(file => file.size > WEBP_CANDIDATE_LIMITS.maxFileBytes) ||
      files.reduce((total, file) => total + file.size, 0) > WEBP_CANDIDATE_LIMITS.totalFileBytes) return limits()

  const inputs = []
  let pixels = 0
  for (const file of files) {
    check(signal)
    let data: ArrayBuffer
    try { data = await file.arrayBuffer() } catch { check(signal); return decode() }
    check(signal)
    if (data.byteLength !== file.size) return container()
    const dims = inspectStaticWebp(new Uint8Array(data))
    pixels += dims.width * dims.height
    if (pixels > WEBP_CANDIDATE_LIMITS.totalPixels) return limits()
    inputs.push({ data, dims })
  }
  if (typeof createImageBitmap !== 'function') return decode()
  const outputs: NormalizedWebp[] = []
  let outputBytes = 0
  for (const { data, dims } of inputs) {
    check(signal)
    let bitmap: ImageBitmap
    try { bitmap = await createImageBitmap(new Blob([data], { type: 'image/webp' })) }
    catch { check(signal); return decode() }
    // Allocate canvas pixels only after checking the actual decoded dimensions.
    let canvas: HTMLCanvasElement | undefined
    try {
      check(signal)
      if (bitmap.width !== dims.width || bitmap.height !== dims.height) return decode()
      const work = canvas = document.createElement('canvas')
      canvas.width = dims.width
      canvas.height = dims.height
      const ctx = canvas.getContext('2d')
      if (!ctx) return decode()
      ctx.drawImage(bitmap, 0, 0)
      const png = await new Promise<Blob | null>(resolve => work.toBlob(resolve, 'image/png'))
      check(signal)
      if (!png || png.type !== 'image/png' || !png.size) return decode()
      outputBytes += png.size
      if (outputBytes > WEBP_CANDIDATE_LIMITS.maxTotalPngBytes) return limits()
      outputs.push({blob:png,dimensions:dims})
    } catch (error) {
      check(signal)
      if (error instanceof StaticWebpError) throw error
      return decode()
    } finally {
      bitmap.close()
      if (canvas) { canvas.width = 0; canvas.height = 0 }
    }
  }
  return outputs
}

/** Historical gated proof keeps its existing Blob-only API. */
export async function normalizeStaticWebpBatch(files: readonly Blob[], signal?: AbortSignal): Promise<Blob[]> {
  return (await normalizeStaticWebpEntries(files,signal)).map(item=>item.blob)
}
