/** Size-bounded split planning based on actual serialized PDFs, not estimates. */
import { loadWritable } from '../engines/pdflib'
import { assertPageCopyGraph } from '../engines/pageCopyGuard'
import { parsedRewriteHazard } from '../engines/pdfRewriteSafety'
import { CancelledError, type JobContext } from '../jobs/orchestrator'
import { QUOTAS, toolError } from '../registry'

export function validateMaxSplitBytes(limit: number | undefined): number {
  if (!Number.isSafeInteger(limit) || limit! < 1 || limit! > QUOTAS.maxInputBytes) {
    throw toolError('E-CONFIG-01', 'Enter a whole number from 1 to 52428800 bytes.', 'fix-field')
  }
  return limit!
}

export interface SizeSplitPart {
  firstPage: number
  lastPage: number
  bytes: Uint8Array
}

/**
 * Serialize a contiguous range; if its actual bytes exceed the limit, halve
 * and try each half in order. Never assume size monotonicity when pages share
 * resources. At most 2N-1 serialization attempts and ceil(log2(N))+1 levels.
 * This intentionally makes no claim to the minimum number of output parts.
 *
 * The original PDF is never modified. No rasterizing or image recompression.
 * Refuse the whole job if even one standalone page cannot fit, or if the
 * combined serialized parts exceed the local 50 MiB output memory bound.
 */
export async function splitByMaximumBytes(
  source: Uint8Array,
  expectedPageCount: number,
  maxBytes: number,
  ctx: JobContext,
): Promise<SizeSplitPart[]> {
  const limit = validateMaxSplitBytes(maxBytes)
  const checkCancelled = () => { if (ctx.isCancelled()) throw new CancelledError() }
  checkCancelled()
  const src = await loadWritable(source, { updateMetadata: false })
  const hazard = parsedRewriteHazard(src, checkCancelled)
  if (hazard === 'signature-indicator') throw toolError('E-CONFIG-01', 'This PDF contains a digital signature indicator. Use an unsigned copy.', 'retry-file')
  if (hazard) throw toolError('E-CONFIG-01', 'The PDF source stream or object structure cannot be safely rewritten. Choose a different PDF.', 'retry-file')
  const total = src.getPageCount()
  if (total < 1 || total > QUOTAS.maxPages || total !== expectedPageCount) {
    throw toolError('E-INPUT-03', 'Could not verify the source page count.', 'retry-file')
  }
  const lib = await import('pdf-lib')
  const { PDFDocument } = lib
  const parts: SizeSplitPart[] = []
  let retainedBytes = 0

  async function tryRange(firstPage: number, lastPage: number): Promise<Uint8Array | undefined> {
    checkCancelled()
    // Suppress generated timestamps: the byte cap is stable across retries.
    const out = await PDFDocument.create({ updateMetadata: false })
    const indices = Array.from({ length: lastPage - firstPage + 1 }, (_, index) => firstPage - 1 + index)
    assertPageCopyGraph(src, indices, lib)
    const copied = await out.copyPages(src, indices)
    for (const page of copied) out.addPage(page)
    const bytes = await out.save()
    checkCancelled()
    if (bytes.length <= limit) return bytes
    if (firstPage === lastPage) {
      throw toolError('E-CONFIG-01', `Page ${firstPage} alone needs ${bytes.length} bytes, above the ${limit}-byte limit. Increase the limit or use a separately compressed copy.`, 'fix-field')
    }
    // Never retain an oversized intermediate while processing descendants.
    return undefined
  }

  async function partition(firstPage: number, lastPage: number): Promise<void> {
    const bytes = await tryRange(firstPage, lastPage)
    if (bytes) {
      retainedBytes += bytes.length
      if (retainedBytes > QUOTAS.maxInputBytes) {
        throw toolError('E-PROC-02', 'The combined PDF parts exceed the 50 MiB output limit. Use a larger maximum part size or a smaller source PDF.', 'reduce-scope')
      }
      parts.push({ firstPage, lastPage, bytes })
      ctx.reportProgress(lastPage / total * .75)
      return
    }
    const midpoint = Math.floor((firstPage + lastPage) / 2)
    await partition(firstPage, midpoint)
    await partition(midpoint + 1, lastPage)
  }

  await partition(1, total)
  checkCancelled()
  // Cross-check the range partition before any result is made available.
  let next = 1
  for (const part of parts) {
    if (part.firstPage !== next || part.lastPage < next || part.bytes.length > limit) {
      throw toolError('E-OUT-01', 'Could not verify the size-bounded split.', 'retry-job')
    }
    next = part.lastPage + 1
  }
  if (next !== total + 1) throw toolError('E-OUT-01', 'Could not verify the size-bounded split.', 'retry-job')
  return parts
}
