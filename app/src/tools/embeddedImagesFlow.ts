import { probeEmbeddedJpegs, EMBEDDED_JPEG_LIMITS, type EmbeddedJpegProbe } from '../engines/embeddedJpeg'
import { CancelledError, runJob, type JobEvents } from '../jobs/orchestrator'
import { buildZip, verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { readableOutputStem } from '../security/fileNames'
import { toolError } from '../registry'

export interface EmbeddedImageInput { displayName: string; bytes: Uint8Array; mode?: 'jpeg' | 'mixed' }
export interface EmbeddedImagesOutcome {
  images: VerifiedOutput[]; imageObjects: number; skipped: EmbeddedJpegProbe['skipped'];
  skippedFlate?: Partial<Record<'unsupported' | 'invalid' | 'unavailable', number>>; zip?: VerifiedOutput
}

/** Reopen every stored ZIP entry and check its CRC, name and exact image bytes. */
async function verifyArchive(bytes: Uint8Array, images: readonly VerifiedOutput[], check: () => void) {
  const { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } = await import('@zip.js/zip.js')
  const archive = new ZipReader(new Uint8ArrayReader(bytes))
  try {
    const entries = await archive.getEntries()
    if (entries.length !== images.length) throw Error()
    for (let i = 0; i < entries.length; i++) {
      check()
      const entry = entries[i], image = images[i]
      if (entry.directory || entry.filename !== image.name || entry.uncompressedSize !== image.bytes.length || !entry.getData) throw Error()
      const reopened = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true, useWebWorkers: false })
      if (reopened.length !== image.bytes.length || !reopened.every((value, j) => value === image.bytes[j])) throw Error()
    }
  } catch {
    check()
    throw toolError('E-OUT-01', 'The original-image ZIP failed verification.', 'retry-job')
  } finally { await archive.close() }
}

export function startEmbeddedImageExtraction(input: EmbeddedImageInput, events: JobEvents = {}) {
  const controller = new AbortController()
  return runJob('extract-images', { ...input }, async (file, ctx): Promise<EmbeddedImagesOutcome> => {
    const check = () => { if (ctx.isCancelled()) throw new CancelledError() }
    if (file.mode === 'mixed') {
      const { buildMixedEmbeddedImageCandidate } = await import('../engines/mixedEmbeddedImageCandidate')
      check()
      const result = await buildMixedEmbeddedImageCandidate(file, {
        signal: controller.signal, verifyJpegDecode: true,
        onPage: (page, total) => ctx.reportProgress(0.1 + (0.55 * page) / total, `Checked page resources ${page} of ${total}`),
        onPacking: () => ctx.reportProgress(0.8, 'Packing JPEG and decoded PNG images'),
      })
      check()
      if (result.kind === 'over-limit') throw toolError('E-PROC-02', 'The mixed image extraction exceeds its limits. Try a smaller PDF or JPEG-only mode.', 'reduce-scope')
      const outcome = { imageObjects: result.diagnostics.imageObjects, skipped: result.diagnostics.skippedJpeg, skippedFlate: result.diagnostics.skippedFlate }
      if (result.kind === 'empty') return { ...outcome, images: [] }
      const bytes = new Uint8Array(await result.blob.arrayBuffer())
      check()
      await verifyArchive(bytes, result.images, check)
      const zip = await verifyOutput({ name: `${readableOutputStem(file.displayName, 'document')}-embedded-images.zip`, mimeType: 'application/zip', bytes })
      check()
      return { ...outcome, images: result.images, zip }
    }
    const result = await probeEmbeddedJpegs(file, undefined, {
      check, decode: true,
      onPage: (page, total) => ctx.reportProgress(0.1 + (0.65 * page) / total, `Checked page resources ${page} of ${total}`),
    })
    check()
    if (!result.images.length) return result
    ctx.reportProgress(0.8, 'Packing original images')
    const bytes = await buildZip(result.images)
    check()
    if (bytes.length > EMBEDDED_JPEG_LIMITS.archiveBytes) throw toolError('E-PROC-02', 'The ZIP exceeds 26 MiB. Try a smaller PDF.', 'reduce-scope')
    await verifyArchive(bytes, result.images, check)
    const zip = await verifyOutput({ name: `${readableOutputStem(file.displayName, 'document')}-original-images.zip`, mimeType: 'application/zip', bytes })
    check()
    return { ...result, zip }
  }, { ...events, onState(state) {
    if (state === 'cancelled') controller.abort()
    events.onState?.(state)
  } })
}
