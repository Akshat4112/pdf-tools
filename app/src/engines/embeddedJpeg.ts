import { JpegEmbedder, PDFBool, PDFDict, PDFDocument, PDFName, PDFNull, PDFNumber, PDFRawStream } from 'pdf-lib'
import { CancelledError } from '../jobs/orchestrator'
import { verifyOutput, zipEntryName, type VerifiedOutput } from '../outputs/verify'
import { QUOTAS, toOffsetZeroU8, toolError } from '../registry'
import { validateFile } from '../validation/validate'
import { readImageMetadata } from './imageMetadata'

const name = PDFName.of
const refsLimit = 10_000
const formDepthLimit = 24
export const EMBEDDED_JPEG_LIMITS = { encodedBytes: 25 * 1024 * 1024, archiveBytes: 26 * 1024 * 1024, decodedPixels: 64_000_000 } as const

type ProbeOptions = {
  check?: () => void
  decode?: boolean
  onPage?: (page: number, total: number) => void
  /** Optional probe consumer. A true return keeps the object out of the JPEG path. */
  onImageObject?: (object: PDFRawStream, imageObjectIndex: number) => boolean
  /** Optional narrower payload ceiling for the isolated mixed prototype. */
  maxEncodedBytes?: number
}

type Unsupported = 'masked' | 'colorspace' | 'external' | 'filter' | 'decode-override' | 'invalid-jpeg' | 'image-limit'

export interface EmbeddedJpeg extends VerifiedOutput {
  width: number
  height: number
  imageObjectIndex: number
  /** First page whose resource dictionary reaches this object, not a paint-location claim. */
  firstResourcePage: number
}

export interface EmbeddedJpegProbe {
  images: EmbeddedJpeg[]
  skipped: Partial<Record<Unsupported, number>>
  /** Unique Image XObjects encountered, including skipped objects. */
  imageObjects: number
}

function value(dict: PDFDict, key: string) {
  return dict.context.lookup(dict.get(name(key)))
}

function specified(dict: PDFDict, key: string) {
  // A dangling reference is still an unsupported declared PDF-level feature.
  const item = dict.get(name(key))
  return item !== undefined && item !== PDFNull
}

function kind(dict: PDFDict, key: string): string | undefined {
  const item = value(dict, key)
  return item instanceof PDFName ? item.decodeText() : undefined
}

function number(dict: PDFDict, key: string): number | undefined {
  const item = value(dict, key)
  return item instanceof PDFNumber ? item.asNumber() : undefined
}

function unsupported(dict: PDFDict): Unsupported | undefined {
  const stencil = value(dict, 'ImageMask')
  if ((specified(dict, 'ImageMask') && (!(stencil instanceof PDFBool) || stencil.asBoolean())) ||
      specified(dict, 'Mask') || (specified(dict, 'SMask') && kind(dict, 'SMask') !== 'None') ||
      (specified(dict, 'SMaskInData') && number(dict, 'SMaskInData') !== 0)) return 'masked'
  if (['F', 'FFilter', 'FDecodeParms'].some(key => specified(dict, key))) return 'external'
  if (!['DeviceRGB', 'DeviceGray'].includes(kind(dict, 'ColorSpace') ?? '')) return 'colorspace'
  // Do not unwrap chained filters, convert colors or strip author transforms.
  if (kind(dict, 'Filter') !== 'DCTDecode') return 'filter'
  if (specified(dict, 'Decode') || specified(dict, 'DecodeParms')) return 'decode-override'
}

/**
 * PT-ADV-016: reads byte-exact DCT Image XObjects, never renders a page.
 * Enumerates reachable page/form XObject resource dictionaries, not inline or
 * annotation images. See docs/tools/PT-ADV-016-embedded-image-feasibility.md.
 */
export async function probeEmbeddedJpegs(input: { displayName: string; bytes: Uint8Array }, signal?: AbortSignal, options: ProbeOptions = {}): Promise<EmbeddedJpegProbe> {
  const check = () => { if (signal?.aborted) throw new CancelledError(); options.check?.() }
  check()
  const file = validateFile(input.displayName, input.bytes, 'pdf')
  const maxEncodedBytes = options.maxEncodedBytes ?? EMBEDDED_JPEG_LIMITS.encodedBytes
  if (!Number.isSafeInteger(maxEncodedBytes) || maxEncodedBytes < 1 || maxEncodedBytes > EMBEDDED_JPEG_LIMITS.encodedBytes) throw new RangeError('Invalid embedded JPEG payload limit')
  if (options.decode && typeof createImageBitmap !== 'function') throw toolError('E-SYS-01', 'This browser cannot verify embedded JPEGs.', 'suggest-browser')
  let document: PDFDocument
  try {
    document = await PDFDocument.load(toOffsetZeroU8(input.bytes), {
      ignoreEncryption: false, updateMetadata: false, throwOnInvalidObject: true,
    })
  } catch (error) {
    if ((error as Error)?.name === 'EncryptedPDFError') throw toolError('E-INPUT-02', 'Use an unlocked PDF.', 'explain-encryption')
    throw toolError('E-INPUT-03', 'This file could not be read as a PDF.', 'retry-file')
  }
  check()
  const pages = document.getPages()
  if (pages.length > QUOTAS.maxPages) throw toolError('E-INPUT-04', 'Choose a PDF within the 300-page limit.', 'show-limits')

  const images: EmbeddedJpeg[] = [], skipped: EmbeddedJpegProbe['skipped'] = {}
  const omit = (reason: Unsupported) => { skipped[reason] = (skipped[reason] ?? 0) + 1 }
  // Looking up an indirect reference always returns the same parsed object in
  // this PDF context; identity dedup also works for direct in-memory objects.
  const seen = new WeakSet<PDFRawStream>()
  let references = 0, imageObjects = 0, encodedBytes = 0, decodedPixels = 0
  const limit = () => toolError('E-PROC-02', 'This PDF exceeds the original-image extraction limits. Try a smaller PDF.', 'reduce-scope')

  async function readResources(resources: PDFDict, page: number, depth: number): Promise<void> {
    if (depth > formDepthLimit) throw limit()
    const xobjects = value(resources, 'XObject')
    if (!(xobjects instanceof PDFDict)) return
    for (const [, reference] of xobjects.entries()) {
      check()
      if (++references > refsLimit) throw limit()
      const object = xobjects.context.lookup(reference)
      if (!(object instanceof PDFRawStream) || seen.has(object)) continue
      seen.add(object)
      const subtype = kind(object.dict, 'Subtype')
      if (subtype === 'Form') {
        const nested = value(object.dict, 'Resources')
        if (nested instanceof PDFDict) await readResources(nested, page, depth + 1)
        continue
      }
      if (subtype !== 'Image') continue
      if (++imageObjects > QUOTAS.maxPages) throw limit()
      if (options.onImageObject?.(object, imageObjects)) continue
      const reason = unsupported(object.dict)
      if (reason) { omit(reason); continue }
      const bytes = object.getContents()
      // Refuse the job before allocating copies or opening a large decoder.
      if (encodedBytes + bytes.length > maxEncodedBytes) throw limit()
      const width = number(object.dict, 'Width'), height = number(object.dict, 'Height')
      try {
        const metadata = readImageMetadata(bytes)
        if (metadata.kind !== 'jpeg' || metadata.width !== width || metadata.height !== height ||
            number(object.dict, 'BitsPerComponent') !== 8) { omit('invalid-jpeg'); continue }
        const jpeg = await JpegEmbedder.for(toOffsetZeroU8(bytes))
        if (jpeg.colorSpace !== kind(object.dict, 'ColorSpace')) { omit('colorspace'); continue }
        if (options.decode) {
          decodedPixels += metadata.width * metadata.height
          if (decodedPixels > EMBEDDED_JPEG_LIMITS.decodedPixels) throw limit()
          // Decode only to validate readability, then discard the bitmap. Output
          // is the unchanged stream, including its original EXIF orientation.
          const bitmap = await createImageBitmap(new Blob([Uint8Array.from(bytes).buffer], { type: 'image/jpeg' }))
          try {
            const rotated = metadata.orientation >= 5
            if (bitmap.width !== (rotated ? metadata.height : metadata.width) ||
                bitmap.height !== (rotated ? metadata.width : metadata.height)) { omit('invalid-jpeg'); continue }
          } finally { bitmap.close() }
        }
      } catch (error) {
        const code = (error as { code?: string })?.code
        if (code === 'E-PROC-02') throw error
        omit(code === 'E-INPUT-04' ? 'image-limit' : 'invalid-jpeg')
        continue
      }
      check()
      encodedBytes += bytes.length
      const output = await verifyOutput({
        name: zipEntryName(file.displayName, imageObjects, QUOTAS.maxPages, 'jpg'),
        mimeType: 'image/jpeg', bytes: Uint8Array.from(bytes),
      })
      images.push({ ...output, width: width!, height: height!, imageObjectIndex: imageObjects, firstResourcePage: page })
    }
  }

  for (let i = 0; i < pages.length; i++) {
    check()
    const resources = pages[i].node.Resources()
    if (resources) await readResources(resources, i + 1, 0)
    options.onPage?.(i + 1, pages.length)
  }
  check()
  return { images, skipped, imageObjects }
}
