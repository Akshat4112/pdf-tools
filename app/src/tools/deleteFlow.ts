import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
/**
 * Delete Pages tool flow — PT-CORE-006 (delete side).
 *
 * Full journey (PT-PD-002 §4 PT-FT-004): parse the selection -> reject an
 * all-delete up front (engine enforces too — belt and suspenders) -> remove
 * the pages from a COPY -> verify the remaining page set and content markers
 * through the independent reader -> deterministic output name.
 *
 * Acceptance: "All-delete rejected"; "Exact remaining pages match preview"
 * — the flow proves the remainder equals [1..pageCount] minus selection.
 */

import { readableOutputStem } from '../security/fileNames'
import { deletePages } from '../engines/pdflib'
import { parsePageRanges } from '../lib/pageRanges'
import { runJob, CancelledError } from '../jobs/orchestrator'
import type { Job, JobProgress } from '../jobs/orchestrator'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { openDocument, type PdfjsPage } from '../engines/pdfjs'
import { toolError } from '../registry'

export interface DeleteInput {
  file: { displayName: string; bytes: Uint8Array }
  /** comma expression like '3, 7-9' */
  pagesExpr: string
}

/**
 * Expected remaining pages after deletion — pure, shared with tests.
 * Order preserved (original document order minus the selection).
 */
export function remainingPages(pageCount: number, removed: readonly number[]): number[] {
  const gone = new Set(removed)
  const out: number[] = []
  for (let p = 1; p <= pageCount; p++) {
    if (!gone.has(p)) out.push(p)
  }
  return out
}

interface EvidenceBudget { characters: number }
const EVIDENCE_LIMIT = 'The page verification exceeds the local review limit. Use a smaller PDF.'

export async function collectDeletePageEvidence(page: PdfjsPage, budget: EvidenceBudget, cancelled: () => boolean) {
  const check = () => { if (cancelled()) throw new CancelledError() }
  try {
    const viewport = page.getViewport({ scale: 1, rotation: page.rotate })
    // Shared WebKit-safe bounded reader: exact text runs/positions and operator
    // sequence. Load only when processing; keep heavy PDF engines lazy.
    const {independentContentEvidence, MAX_DOCUMENT_EVIDENCE} = await import('../engines/pdfRewriteSafety')
    const content = await independentContentEvidence(page as unknown as PDFPageProxy, check)
    budget.characters += content.length
    if (budget.characters > MAX_DOCUMENT_EVIDENCE) throw toolError('E-PROC-02', EVIDENCE_LIMIT, 'reduce-scope')
    return { width: viewport.width, height: viewport.height, rotation: page.rotate, content }
  } finally { page.cleanup() }
}

export function startDelete(
  input: DeleteInput,
  events: {
    onProgress?: (p: JobProgress) => void
    onState?: (s: string) => void
  } = {},
): Job<DeleteInput, VerifiedOutput> {
  return runJob(
    'delete-pages',
    input,
    async (inp, ctx) => {
      const doc = await openDocument(inp.file.bytes)
      const pageCount = doc.numPages
      const expected: Awaited<ReturnType<typeof collectDeletePageEvidence>>[] = []
      const sourceBudget: EvidenceBudget = {characters:0}
      let pages: number[]
      try {
        if (pageCount < 2) {
          // deleting from a 1-page document can only yield an empty result
          throw toolError(
            'E-CONFIG-01',
            `This document has ${pageCount} page${pageCount === 1 ? '' : 's'} — nothing can be removed without emptying it.`,
            'fix-field',
          )
        }

        pages = parsePageRanges(inp.pagesExpr, pageCount).pages

        // all-delete guard BEFORE any engine work (PT-FT-004 acceptance)
        const remaining = remainingPages(pageCount, pages)
        if (remaining.length === 0) {
          throw toolError(
            'E-CONFIG-01',
            'Deleting every page would leave an empty document. Keep at least one page.',
            'fix-field',
          )
        }

        for (const page of remaining) {
          if (ctx.isCancelled()) throw new CancelledError()
          expected.push(await collectDeletePageEvidence(await doc.getPage(page), sourceBudget, ctx.isCancelled))
        }
      } finally { await doc.destroy() }
      if (ctx.isCancelled()) throw new CancelledError()
      const result = await deletePages(inp.file.bytes, pages)
      if (ctx.isCancelled()) throw new CancelledError()
      ctx.reportProgress(0.6, 'verifying output…')

      const stem = readableOutputStem(inp.file.displayName ?? 'document', 'document')

      const out = await verifyOutput({
        name: `${stem}-pages-removed.pdf`,
        mimeType: 'application/pdf',
        bytes: result,
      })
      const output = await openDocument(result)
      try {
        const outputBudget: EvidenceBudget = {characters:0}
        if (output.numPages !== expected.length) throw toolError('E-OUT-01','The generated output does not match the reviewed page selection.','retry-job')
        for (let i=0; i<expected.length; i++) {
          if (ctx.isCancelled()) throw new CancelledError()
          const actual=await collectDeletePageEvidence(await output.getPage(i+1), outputBudget, ctx.isCancelled); const wanted=expected[i]
          if (actual.rotation !== wanted.rotation || Math.abs(actual.width-wanted.width) > 0.01 || Math.abs(actual.height-wanted.height) > 0.01 || actual.content !== wanted.content) throw toolError('E-OUT-01','The generated output does not match the reviewed page selection.','retry-job')
          ctx.reportProgress(.6+.35*(i+1)/expected.length)
        }
      } finally { await output.destroy() }
      return out
    },
    { onProgress: events.onProgress, onState: events.onState },
  )
}
