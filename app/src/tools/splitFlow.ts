/**
 * Split PDF tool flow — PT-CORE-004.
 *
 * Full journey (PT-PD-002 §4 PT-FT-002) as a typed, testable flow:
 *   parse the split mode -> resolve page groups (shared range module,
 *   PT-CORE-003) -> run splits in a cancellable job with a BOUND output
 *   count -> verify EVERY output (structure + independent page-count
 *   readback against its own group) -> deterministic ZIP packaging.
 *
 * Modes: 'ranges' | 'every' | 'single' | 'odd-even'
 * - ranges: explicit groups from a comma expression, order preserved
 * - every:  fixed chunk size covering the whole document (short tail allowed)
 * - single: one PDF per page
 * - odd-even: separate physical odd and even pages, omitting an empty group
 *
 * The UI layer (PT-CORE-005) composes this flow with the shared screens;
 * this module owns flow logic so unit tests and the UI share one truth.
 */

import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { splitPdf } from '../engines/pdflib'
import { independentContentEvidence, MAX_DOCUMENT_EVIDENCE } from '../engines/pdfRewriteSafety'
import { parseRangeGroups, splitEveryN, splitOnePerPage } from '../lib/pageRanges'
import { runJob, CancelledError } from '../jobs/orchestrator'
import type { Job, JobProgress } from '../jobs/orchestrator'
import { buildZip, verifyOutput, verifyPdfPageCount, zipEntryName, type VerifiedOutput } from '../outputs/verify'
import { openDocument } from '../engines/pdfjs'
import { QUOTAS, toolError } from '../registry'
import { readableOutputStem } from '../security/fileNames'
import { splitByMaximumBytes, validateMaxSplitBytes } from './splitBySize'

export type SplitMode = 'ranges' | 'every' | 'single' | 'odd-even' | 'max-size'

export interface SplitInput {
  /** original PDF bytes (never mutated — a copy is written) */
  file: { displayName: string; bytes: Uint8Array }
  mode: SplitMode
  /** mode 'ranges': comma expression like '1-5, 8, 12-30'; ignored otherwise */
  rangesExpr?: string
  /** mode 'every': chunk size; ignored otherwise */
  everyN?: number
  /** mode 'max-size': exact byte cap per final PDF, not the ZIP */
  maxPartBytes?: number
}

/** Resolved 1-based page groups for a split request (pure — unit tested). */
export function resolveSplitGroups(input: SplitInput, pageCount: number): number[][] {
  switch (input.mode) {
    case 'ranges':
      return parseRangeGroups(input.rangesExpr ?? '', pageCount)
    case 'every':
      return splitEveryN(pageCount, input.everyN ?? 0)
    case 'single':
      return splitOnePerPage(pageCount)
    case 'odd-even': {
      if (!Number.isInteger(pageCount) || pageCount < 1) {
        throw toolError('E-INPUT-03', 'This PDF has no pages.', 'retry-file')
      }
      if (pageCount > QUOTAS.maxPages) {
        throw toolError('E-INPUT-04', `The current limit is ${QUOTAS.maxPages} pages.`, 'show-limits')
      }
      const odd: number[] = [], even: number[] = []
      for (let position = 1; position <= pageCount; position++) (position % 2 ? odd : even).push(position)
      return even.length ? [odd, even] : [odd]
    }
    case 'max-size':
      throw toolError('E-CONFIG-01', 'Size-based parts are measured during processing.', 'fix-field')
    default:
      throw toolError('E-CONFIG-01', 'Unknown split mode.', 'fix-field')
  }
}

export interface SplitPartReceipt { name: string; firstPage: number; lastPage: number; actualBytes: number }
export interface SplitOutcome extends VerifiedOutput {
  /** Exact serialized PDF sizes and contiguous page spans for size-based mode. */
  partReceipts?: SplitPartReceipt[]
  maxPartBytes?: number
}

/**
 * Deterministic ZIP + entry names derived from the input file name
 * (collision-safe within the archive — PT-FND-007 naming).
 */
function namesFor(input: SplitInput, total: number) {
  if (input.mode === 'odd-even') {
    const stem = readableOutputStem(input.file.displayName)
    return {
      zipName: `${stem}-odd-even.zip`,
      entryName: (i: number) => `${stem}-${i === 0 ? 'odd' : 'even'}.pdf`,
    }
  }
  const stem = (input.file.displayName ?? 'document')
    .replace(/\.[^.]*$/, '')
    .replace(/\s+/g, '_') || 'document'
  return {
    zipName: `${stem}-split.zip`,
    entryName: (i: number) => zipEntryName(`${stem}.pdf`, i + 1, total, 'pdf'),
  }
}

/**
 * Start the split flow. Progress is per output part. Output count is bounded
 * by QUOTAS.maxPages (PT-SP-002 quota mirrored for split parts).
 */
export function startSplit(
  input: SplitInput,
  events: {
    onProgress?: (p: JobProgress) => void
    onState?: (s: string) => void
  } = {},
): Job<SplitInput, SplitOutcome> {
  return runJob(
    'split',
    input,
    async (inp, ctx) => {
      const maxBytes = inp.mode === 'max-size' ? validateMaxSplitBytes(inp.maxPartBytes) : undefined
      const check = () => { if (ctx.isCancelled()) throw new CancelledError() }
      check()
      // The size-based mode independently records bounded text/operator
      // evidence before rewriting. Existing non-size modes keep their flow.
      const doc = await openDocument(inp.file.bytes, { strict: maxBytes !== undefined, quiet: maxBytes !== undefined })
      const pageCount = doc.numPages
      const contentEvidence: string[] = []
      const evidenceLimit = () => toolError('E-CONFIG-01', 'The PDF page-content preservation check exceeds the supported inspection limit.', 'reduce-scope')
      try {
        if (pageCount < 1) throw toolError('E-INPUT-03', 'This PDF has no pages.', 'retry-file')
        if (maxBytes !== undefined) {
          let total=0
          for(let index=1;index<=pageCount;index++){
            check()
            const page=await doc.getPage(index) as unknown as PDFPageProxy
            try {
              const evidence=await independentContentEvidence(page, check)
              total+=evidence.length
              if(total>MAX_DOCUMENT_EVIDENCE)throw evidenceLimit()
              contentEvidence.push(evidence)
            } finally { page.cleanup() }
          }
        }
      } finally { await doc.destroy() }
      check()
      const measured = maxBytes === undefined ? undefined : await splitByMaximumBytes(inp.file.bytes, pageCount, maxBytes, ctx)

      // Size-based groups come from verified actual allocations; other modes share the pure range module.
      const groups = measured
        ? measured.map(part => Array.from({ length: part.lastPage - part.firstPage + 1 }, (_, i) => part.firstPage + i))
        : resolveSplitGroups(inp, pageCount)
      if (groups.length === 0) {
        throw toolError('E-INPUT-05', 'Select at least one range to continue.', 'focus-picker')
      }
      if (groups.length > QUOTAS.maxPages) {
        throw toolError(
          'E-INPUT-04',
          `This split would create ${groups.length} files; the current limit is ${QUOTAS.maxPages}.`,
          'show-limits',
        )
      }
      // a single group is a plain extract, not a split — point the user at it
      if (groups.length === 1 && inp.mode === 'ranges') {
        throw toolError(
          'E-CONFIG-01',
          'One range produces a single file. Add another range, or use Extract pages for one document.',
          'fix-field',
        )
      }

      const { zipName, entryName } = namesFor(inp, groups.length)

      // engine pass — one output per group, order preserved
      const parts = measured ? measured.map(part => part.bytes) : await splitPdf(inp.file.bytes, groups)
      if (ctx.isCancelled()) throw new CancelledError()
      if (parts.length !== groups.length) {
        throw toolError('E-OUT-01', 'The split did not produce the expected number of parts.', 'retry-job')
      }

      // verify EVERY part before success: structure + page count == group size
      const verifiedParts: Array<{ name: string; bytes: Uint8Array }> = []
      const partReceipts: SplitPartReceipt[] = []
      for (let i = 0; i < parts.length; i++) {
        if (ctx.isCancelled()) throw new CancelledError()
        if (maxBytes !== undefined && parts[i].byteLength > maxBytes) {
          throw toolError('E-OUT-01', 'Could not verify the size-bounded split.', 'retry-job')
        }
        const v = await verifyOutput({
          name: entryName(i),
          mimeType: 'application/pdf',
          bytes: parts[i],
        })
        if (measured) {
          const reopened=await openDocument(parts[i],{strict:true,quiet:true})
          try{
            if(reopened.numPages!==groups[i].length)throw toolError('E-OUT-01','The size-bounded split did not pass independent page-content verification.','retry-job')
            for(let j=0;j<groups[i].length;j++){
              check()
              const page=await reopened.getPage(j+1) as unknown as PDFPageProxy
              try {
                if(await independentContentEvidence(page,check)!==contentEvidence[groups[i][j]-1])throw toolError('E-OUT-01','The size-bounded split did not pass independent page-content verification.','retry-job')
              }finally{page.cleanup()}
            }
          }finally{await reopened.destroy()}
        }else await verifyPdfPageCount(parts[i], groups[i].length)
        verifiedParts.push({ name: v.name, bytes: v.bytes })
        if (measured) partReceipts.push({ name: v.name, firstPage: measured[i].firstPage, lastPage: measured[i].lastPage, actualBytes: v.actualBytes })
        ctx.reportProgress(measured ? .75 + .2 * (i + 1) / parts.length : (i + 1) / (parts.length + 1), `verifying part ${i + 1} of ${parts.length}…`)
      }

      if (ctx.isCancelled()) throw new CancelledError()
      // deterministic ZIP packaging of verified parts
      const zipBytes = await buildZip(
        verifiedParts.map((p) => ({ name: p.name, bytes: p.bytes, mimeType: 'application/pdf' })),
      )
      const out = await verifyOutput({
        name: zipName,
        mimeType: 'application/zip',
        bytes: zipBytes,
      })
      if (ctx.isCancelled()) throw new CancelledError()
      return measured ? { ...out, partReceipts, maxPartBytes: maxBytes } : out
    },
    { onProgress: events.onProgress, onState: events.onState },
  )
}
