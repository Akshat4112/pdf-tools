import { toolError } from '../registry'
import { safeDownloadName } from '../security/fileNames'
import { verifyOutput, type ZipEntry } from '../outputs/verify'

export const EMBEDDED_IMAGE_ARCHIVE_LIMITS = { entries: 64, bytes: 16 * 1024 * 1024 } as const

type ArchiveResult = { kind: 'complete'; blob: Blob } | { kind: 'over-limit' }

/**
 * Bounded optional mixed-image ZIP. The byte limit is for the complete stored ZIP,
 * including its headers and directory, not just the image payloads. This does
 * not limit upstream PDF parsing or replace the public JPEG-only archive.
 */
export async function buildEmbeddedImageArchive(
  entries: readonly ZipEntry[],
  maxBytes: number = EMBEDDED_IMAGE_ARCHIVE_LIMITS.bytes,
  signal?: AbortSignal,
): Promise<ArchiveResult> {
  signal?.throwIfAborted()
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > EMBEDDED_IMAGE_ARCHIVE_LIMITS.bytes) {
    throw new RangeError('Invalid embedded image archive limit')
  }
  if (entries.length === 0) throw toolError('E-INPUT-05', 'Nothing to package.', 'focus-picker')
  if (entries.length > EMBEDDED_IMAGE_ARCHIVE_LIMITS.entries) return { kind: 'over-limit' }

  let payloadBytes = 0
  const names = new Set<string>()
  for (const entry of entries) {
    signal?.throwIfAborted()
    if ((entry.mimeType !== 'image/png' && entry.mimeType !== 'image/jpeg') ||
        entry.bytes.length === 0 ||
        entry.name !== safeDownloadName(entry.name, entry.mimeType)) {
      throw toolError('E-OUT-01', 'An archive entry failed verification.', 'retry-job')
    }
    await verifyOutput(entry) // magic/format checks even for standalone archive callers
    const key = entry.name.normalize('NFC').toLowerCase()
    if (names.has(key)) throw toolError('E-OUT-01', 'Duplicate archive entry name.', 'retry-job')
    names.add(key)
    if (entry.bytes.length > maxBytes - payloadBytes) return { kind: 'over-limit' }
    payloadBytes += entry.bytes.length
  }

  const { Uint8ArrayReader, ZipWriter } = await import('@zip.js/zip.js')
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let retainedBytes = 0
  let overLimit = false
  const sink = new WritableStream<Uint8Array>({
    write(chunk) {
      signal?.throwIfAborted()
      if (chunk.length > maxBytes - retainedBytes) {
        overLimit = true
        throw new RangeError('Embedded image ZIP exceeds its output limit')
      }
      chunks.push(Uint8Array.from(chunk))
      retainedBytes += chunk.length
    },
  })
  const writer = new ZipWriter(sink, { level: 0, useWebWorkers: false })
  try {
    for (const entry of entries) {
      signal?.throwIfAborted()
      await writer.add(entry.name, new Uint8ArrayReader(entry.bytes), { lastModDate: new Date(2000, 0, 1) })
    }
    await writer.close()
    signal?.throwIfAborted()
    return { kind: 'complete', blob: new Blob(chunks, { type: 'application/zip' }) }
  } catch (error) {
    signal?.throwIfAborted()
    if (overLimit) return { kind: 'over-limit' }
    throw error
  } finally {
    chunks.length = 0
  }
}
