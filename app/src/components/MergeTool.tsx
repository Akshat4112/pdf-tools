import { useLocale } from '../i18n'
/**
 * Merge PDF tool screen — PT-CORE-002.
 *
 * First live tool: composes FileSelection (S1/S2), PreviewPanel (S4),
 * ProcessingPanel (S5), ResultPanel (S6), FailurePanel (S7), CancelledPanel.
 * Session lifecycle per PT-PD-003: outputs live in memory; Start over drops
 * everything (session.clearFiles) — audit zeros are asserted in tests.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import {
  CancelledPanel,
  FailurePanel,
  ProcessingPanel,
  PreviewPanel,
  ResultPanel,
} from './ToolScreens'
import { phaseFromJobState } from './screenPhase'
import { startMerge, type VerifiedOutput } from '../tools/mergeFlow'
import { FileSession } from '../session/fileSession'
import { getTool, QUOTAS } from '../registry'
import { inspectScanStacks, planInterleave, type StackCounts } from '../tools/interleavePlan'
import { mergeInterleaveCopy } from './mergeInterleaveCopy'
import type { Job, JobProgress, JobState } from '../jobs/orchestrator'
import type { ToolError } from '../registry'

export function MergeTool({ onExit }: { onExit?: () => void }) {
  const { t, locale } = useLocale()
  const scanCopy = mergeInterleaveCopy(locale)
  const tool = getTool('merge')
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [interleave, setInterleave] = useState(false)
  const [reverseBacks, setReverseBacks] = useState(false)
  const [inspection, setInspection] = useState<{ key: string; counts?: StackCounts; message?: string }>()
  const job = useRef<Job<never, VerifiedOutput> | null>(null)
  const active = useRef(true)
  const [state, setState] = useState<JobState | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [result, setResult] = useState<VerifiedOutput[] | null>(null)
  const [error, setError] = useState<ToolError | null>(null)

  // one session per screen mount; dropped on unmount (memory-only)
  const session = useMemo(() => new FileSession(), [])
  useEffect(() => {
    active.current = true
    return () => { active.current = false; job.current = null; session.resetSession() }
  }, [session])

  const valid = useMemo(() => files.filter((f) => !f.error), [files])
  const phase = phaseFromJobState(state)
  const pairReady = files.length === 2 && valid.length === 2
  const stackKey = pairReady ? `${valid[0].id}:${valid[1].id}` : ''
  const scan = stackKey && inspection?.key === stackKey ? inspection : undefined
  const plan = interleave && scan?.counts ? planInterleave(scan.counts, reverseBacks) : undefined

  useEffect(() => {
    if (!interleave || phase !== 'configure' || !pairReady) return
    const controller = new AbortController()
    let current = true
    const timer = setTimeout(() => controller.abort(), QUOTAS.jobTimeoutMs)
    void inspectScanStacks(valid[0].bytes, valid[1].bytes, controller.signal).then(counts => {
      if (current) setInspection({ key: stackKey, counts })
    }, error => {
      if (current) setInspection({ key: stackKey, message: typeof error?.message === 'string' && !controller.signal.aborted ? error.message : '' })
    }).finally(() => clearTimeout(timer))
    return () => { current = false; clearTimeout(timer); controller.abort() }
  }, [interleave, phase, pairReady, stackKey, valid])

  const run = useCallback(() => {
    if (interleave && !scan?.counts) return
    const old = job.current
    job.current = null
    old?.cancel()
    session.resetSession()
    setError(null)
    setResult(null)
    setProgress({ fraction: 0 })
    const j = startMerge(
      {
        files: valid.map((f) => ({ displayName: f.displayName, bytes: f.bytes })),
        ...(interleave && scan?.counts ? { interleave: { previewCounts: scan.counts, reverseBacks } } : {}),
      },
      {
        onProgress: value => { if (active.current && job.current === j) setProgress(value) },
        onState: () => { if (active.current && job.current === j) setState(j.state) },
      },
    )
    session.jobs.track(j)
    void j.completion.then(() => {
      if (!active.current || job.current !== j) return
      if (j.state === 'done' && j.result) setResult([j.result])
      if (j.state === 'failed' && j.error) setError(j.error)
    })
    job.current = j as unknown as Job<never, VerifiedOutput>
    setState(j.state)
  }, [valid, session, interleave, scan, reverseBacks])

  const download = useCallback(
    (out: VerifiedOutput) => {
      const stored = session.listOutputs().find(item => item.name === out.name) ?? session.addOutput(out.name, out.mimeType, out.bytes)
      const url = session.objectUrlFor(stored.id)
      const a = document.createElement('a')
      a.href = url
      a.download = stored.name
      a.click()
    },
    [session],
  )

  const adjust = useCallback(() => {
    const old = job.current
    job.current = null
    old?.cancel()
    session.resetSession()
    setState(null)
    setResult(null)
    setError(null)
    setProgress({ fraction: 0 })
  }, [session])

  const reset = useCallback(() => {
    adjust()
    setFiles([])
    setInterleave(false)
    setReverseBacks(false)
    setInspection(undefined)
  }, [adjust])

  return (
    <div className="tool-screen">
      <header className="tool-header">
        <h1 className="tool-heading">{t(tool.title)}</h1>
        <p className="tool-subtitle">{t(tool.description)}</p>
      </header>

      {phase === 'configure' || phase === 'preview' ? (
        <>
          <FileSelection
            expected="pdf"
            multiple
            files={files}
            onChange={setFiles}
          />
          {(interleave || files.length > 0) && <fieldset className="panel">
            <legend>{scanCopy.legend}</legend>
            <label>
              <input type="checkbox" checked={interleave} onChange={event => {
                setInterleave(event.target.checked)
                setInspection(undefined)
              }} /> {scanCopy.enable}
            </label>
            {interleave && <>
              <p className="panel-hint">{scanCopy.instructions}</p>
              <label>
                <input type="checkbox" checked={reverseBacks} onChange={event => setReverseBacks(event.target.checked)} /> {scanCopy.reverse}
              </label>
              {pairReady && !scan && <p role="status">{scanCopy.waiting}</p>}
              {scan?.message !== undefined && <p role="alert">{scan.message ? t(scan.message) : scanCopy.cannotInspect}</p>}
              {plan && <details>
                <summary>{scanCopy.order} ({plan.length})</summary>
                <ol aria-label={scanCopy.preview}>
                  {plan.map(({ stack, page, unmatched }) => <li key={`${stack}:${page}`}>
                    {stack === 0 ? scanCopy.front : scanCopy.back} {page}{unmatched ? ` (${scanCopy.spare})` : ''}
                  </li>)}
                </ol>
              </details>}
            </>}
          </fieldset>}
          {interleave ? <PreviewPanel
            title={scanCopy.preview}
            summary={scanCopy.explanation}
            actionLabel={scanCopy.action}
            onConfirm={run}
            disabled={!plan}
            disabledReason={pairReady ? undefined : scanCopy.choose}
            onCancel={onExit}
          /> : <PreviewPanel
            title="Merge order"
            summary={
              valid.length >= 2
                ? `${valid.length} PDFs will be merged top to bottom, producing one document with their combined pages.`
                : 'Select at least two PDFs to merge. Files merge in the order shown — use the arrows to reorder.'
            }
            details={
              valid.length >= 2
                ? [
                    `${t('Order')}: ${valid.map((f) => f.displayName).join(' → ')}`,
                    'A new file is created; your originals are untouched.',
                  ]
                : undefined
            }
            actionLabel="Merge PDFs"
            onConfirm={run}
            disabled={valid.length < 2}
            disabledReason={
              valid.length === 0
                ? 'No files selected yet.'
                : 'Add at least one more PDF to merge.'
            }
            onCancel={onExit}
          />}
        </>
      ) : null}

      {phase === 'processing' ? (
        <ProcessingPanel label={interleave ? scanCopy.running : 'Merging your PDFs'} progress={progress} onCancel={() => job.current?.cancel()} />
      ) : null}

      {phase === 'result' && result ? (
        <ResultPanel
          outputs={result}
          onDownload={download}
          onRetry={adjust} retryLabel="Adjust settings" onContinue={onExit}
          onReset={reset}
        />
      ) : null}

      {phase === 'failed' && error ? (
        <FailurePanel error={error} formatError={message => message === 'Scan page counts no longer match the preview. Check the files again.' ? scanCopy.stale : message} onRetry={adjust} onReset={reset} />
      ) : null}

      {phase === 'cancelled' ? <CancelledPanel onReset={reset} onAdjust={adjust} /> : null}
    </div>
  )
}
