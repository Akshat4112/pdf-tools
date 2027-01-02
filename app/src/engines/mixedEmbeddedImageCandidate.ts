import { PDFName, type PDFRawStream } from 'pdf-lib'
import { verifyOutput, zipEntryName, type VerifiedOutput } from '../outputs/verify'
import { QUOTAS } from '../registry'
import { sanitizeFileName } from '../security/fileNames'
import { FLATE_PNG_BATCH_LIMITS, probeEmbeddedFlateBatch } from './embeddedFlatePng'
import { buildEmbeddedImageArchive, EMBEDDED_IMAGE_ARCHIVE_LIMITS } from './embeddedImageArchive'
import { probeEmbeddedJpegs, type EmbeddedJpegProbe } from './embeddedJpeg'

type Image = VerifiedOutput & { imageObjectIndex: number }
type Diagnostics = {
  imageObjects: number
  skippedJpeg: EmbeddedJpegProbe['skipped']
  skippedFlate: Partial<Record<'unsupported' | 'invalid' | 'unavailable', number>>
}
type Result =
  | { kind: 'complete'; blob: Blob; images: Image[]; diagnostics: Diagnostics }
  | { kind: 'empty'; diagnostics: Diagnostics }
  | { kind: 'over-limit' }
class CandidateLimit extends Error {}

export const MIXED_IMAGE_INPUT_BYTES = 16 * 1024 * 1024

/** Bounded optional mixed mode; default JPEG extraction is unchanged. */
export async function buildMixedEmbeddedImageCandidate(
  input: { displayName: string; bytes: Uint8Array },
  options: { signal?: AbortSignal; maxArchiveBytes?: number; maxInputBytes?: number; verifyJpegDecode?: boolean; onPage?: (page: number, total: number) => void; onPacking?: () => void } = {},
): Promise<Result> {
  const { signal, maxArchiveBytes = EMBEDDED_IMAGE_ARCHIVE_LIMITS.bytes, maxInputBytes = MIXED_IMAGE_INPUT_BYTES, verifyJpegDecode } = options
  signal?.throwIfAborted()
  if (!Number.isSafeInteger(maxArchiveBytes) || maxArchiveBytes < 1 || maxArchiveBytes > EMBEDDED_IMAGE_ARCHIVE_LIMITS.bytes) {
    throw new RangeError('Invalid embedded image archive limit')
  }
  if (!Number.isSafeInteger(maxInputBytes) || maxInputBytes < 1 || maxInputBytes > MIXED_IMAGE_INPUT_BYTES) {
    throw new RangeError('Invalid embedded image input limit')
  }
  const flate: Array<{ object: PDFRawStream; imageObjectIndex: number }> = []
  let attemptedBytes = 0
  let jpeg: EmbeddedJpegProbe
  try {
    jpeg = await probeEmbeddedJpegs(input, signal, {
      decode: verifyJpegDecode,
      onPage: options.onPage,
      maxEncodedBytes: maxArchiveBytes,
      onImageObject(object, imageObjectIndex) {
        if (imageObjectIndex > EMBEDDED_IMAGE_ARCHIVE_LIMITS.entries) throw new CandidateLimit()
        const bytes = object.getContents().byteLength
        if (bytes > maxInputBytes - attemptedBytes) throw new CandidateLimit()
        attemptedBytes += bytes
        const filter = object.dict.lookup(PDFName.of('Filter'))
        if (!(filter instanceof PDFName) || filter.decodeText() !== 'FlateDecode') return false
        flate.push({ object, imageObjectIndex })
        return true
      },
    })
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof CandidateLimit || (error as { code?: string })?.code === 'E-PROC-02') return { kind: 'over-limit' }
    throw error
  }
  const jpegBytes = jpeg.images.reduce((total, image) => total + image.bytes.length, 0)
  const pngBudget = Math.min(FLATE_PNG_BATCH_LIMITS.retainedBytes, maxArchiveBytes - jpegBytes)
  const png = await probeEmbeddedFlateBatch(flate.map(entry => entry.object), signal, pngBudget)
  if (png.kind === 'over-limit') return { kind: 'over-limit' }
  const diagnostics = { imageObjects: jpeg.imageObjects, skippedJpeg: jpeg.skipped, skippedFlate: png.skipped }
  const images: Image[] = [...jpeg.images]
  const displayName = sanitizeFileName(input.displayName)
  for (const result of png.images) {
    signal?.throwIfAborted()
    const { imageObjectIndex } = flate[result.candidateIndex - 1]
    const output = await verifyOutput({
      name: zipEntryName(displayName, imageObjectIndex, QUOTAS.maxPages, 'png'),
      bytes: result.bytes,
      mimeType: 'image/png',
    })
    images.push({ ...output, imageObjectIndex })
  }
  signal?.throwIfAborted()
  if (!images.length) return { kind: 'empty', diagnostics }
  images.sort((a, b) => a.imageObjectIndex - b.imageObjectIndex)
  options.onPacking?.()
  const archive = await buildEmbeddedImageArchive(images, maxArchiveBytes, signal)
  // The writer is not interruptible between every library step, but a late
  // result cannot escape; only return an archive after the final signal check.
  signal?.throwIfAborted()
  return archive.kind === 'complete' ? { ...archive, images, diagnostics } : archive
}
