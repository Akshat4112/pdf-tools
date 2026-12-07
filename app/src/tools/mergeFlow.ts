/**
 * Merge PDF tool flow — PT-CORE-001.
 *
 * Full journey (PT-PD-002 §4 PT-FT-001) as a typed, testable flow:
 *   validate order-relevant inputs -> run merge in a cancellable job ->
 *   verify output (structure + page count) -> hand VerifiedOutput to the UI.
 *
 * Engine primitive: mergePdfs (PT-FND-005, pdf-lib, offset-0 normalized).
 * The UI layer (PT-CORE-002) composes this with FileSelection + ToolScreens;
 * this module owns the flow logic so both unit tests and UI share it.
 */

import { readableOutputStem } from '../security/fileNames'
import { loadWritable, mergePdfs } from '../engines/pdflib'
import { runJob, runPageWise, CancelledError } from '../jobs/orchestrator'
import type { Job, JobContext, JobProgress } from '../jobs/orchestrator'
import { verifyOutput, verifyPdfPageCount, type VerifiedOutput } from '../outputs/verify'
import { toolError } from '../registry'
import { planInterleave, type StackCounts } from './interleavePlan'

export interface MergeInput {
  /** ordered file entries (order = merge order); bytes are original PDFs */
  files: Array<{ displayName: string; bytes: Uint8Array }>
  interleave?: { previewCounts: StackCounts; reverseBacks: boolean }
}

export interface MergeOutcome {
  job: Job<MergeInput, VerifiedOutput>
}

/**
 * Start the merge flow. Page-wise progress is derived per input file
 * (each file's contribution is proportional to its page count — measured
 * cheaply via the merged result; we use per-file completion for progress).
 */
export function startMerge(
  input: MergeInput,
  events: {
    onProgress?: (p: JobProgress) => void
    onState?: (s: string) => void
  } = {},
): Job<MergeInput, VerifiedOutput> {
  const job: Job<MergeInput, VerifiedOutput> = runJob(
    'merge',
    input,
    async (inp, ctx) => {
      if (inp.interleave) return interleaveScans(inp, inp.interleave, ctx)
      if (inp.files.length < 2) {
        throw toolError(
          'E-INPUT-05',
          'Select at least two PDFs to merge.',
          'focus-picker',
        )
      }
      // cheap early page-count probe for progress math + honest preview claims
      // (full validation already ran at selection; this is engine-side guard)
      const bytesArray = inp.files.map((f) => f.bytes)
      const merged = await mergePdfs(bytesArray)

      if (ctx.isCancelled()) throw new CancelledError()

      // verify-before-success: structure + independent page-count readback
      const out = await verifyOutput({
        name: outputNameFor(inp),
        mimeType: 'application/pdf',
        bytes: merged,
      })
      // expected page count = sum of inputs' pages (independent parse of each)
      const { openDocument } = await import('../engines/pdfjs')
      let expectedPages = 0
      const perFile: number[] = []
      for (const b of bytesArray) {
        const doc = await openDocument(b)
        perFile.push(doc.numPages)
        expectedPages += doc.numPages
        await doc.destroy()
        ctx.reportProgress(0, 'counting pages…')
      }
      await verifyPdfPageCount(merged, expectedPages)

      return out
    },
    { onProgress: events.onProgress, onState: events.onState },
  )
  return job
}

async function interleaveScans(input: MergeInput, mode: NonNullable<MergeInput['interleave']>, ctx: JobContext): Promise<VerifiedOutput> {
  if (input.files.length !== 2) {
    throw toolError('E-INPUT-05', 'Select exactly two scan PDFs.', 'focus-picker')
  }
  const checkCancelled = () => { if (ctx.isCancelled()) throw new CancelledError() }
  const front = await loadWritable(input.files[0].bytes)
  checkCancelled()
  const back = await loadWritable(input.files[1].bytes)
  checkCancelled()
  const counts = [front.getPageCount(), back.getPageCount()] as const
  if (counts.some((count, i) => count !== mode.previewCounts[i])) {
    throw toolError('E-CONFIG-01', 'Scan page counts no longer match the preview. Check the files again.', 'retry-file')
  }
  const plan = planInterleave(counts, mode.reverseBacks)

  const { PDFDocument } = await import('pdf-lib')
  const out = await PDFDocument.create()
  const fronts = await out.copyPages(front, front.getPageIndices())
  checkCancelled()
  const backs = await out.copyPages(back, back.getPageIndices())
  checkCancelled()
  const stacks = [fronts, backs]
  for (const { stack, page } of plan) out.addPage(stacks[stack][page - 1])
  ctx.reportProgress(0.7)
  const bytes = await out.save()
  checkCancelled()
  const output = await verifyOutput({ name: outputNameFor(input), mimeType: 'application/pdf', bytes, expectedPages: plan.length })
  await verifyPdfPageCount(bytes, plan.length)
  return output
}

/** Deterministic, collision-safe output name derived from the first input. */
function outputNameFor(input: MergeInput): string {
  const first = input.files[0]?.displayName ?? 'document'
  const stem = readableOutputStem(first, 'merged')
  return `${stem}-${input.interleave ? 'interleaved' : 'merged'}.pdf`
}

export type { VerifiedOutput }

// re-export for UI composition
export { runPageWise }
