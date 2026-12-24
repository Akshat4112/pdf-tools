import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { openDocument, type PdfjsDocument, type PdfjsPage } from '../engines/pdfjs'
import { FileSession } from '../session/fileSession'
import { inspectCropSource, startCrop, type CropInput } from '../tools/cropFlow'
import { cropDisplaySize, makeCropPlan, NO_MARGINS, type CropMargins, type CropPage, type CropPlan } from '../tools/cropPlan'
import type { Job, JobProgress, JobState } from '../jobs/orchestrator'
import type { ToolError } from '../registry'
import type { VerifiedOutput } from '../outputs/verify'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import { CancelledPanel, FailurePanel, PreviewPanel, ProcessingPanel, ResultPanel } from './ToolScreens'
import { phaseFromJobState } from './screenPhase'
import { FacingPageSplit } from './FacingPageSplit'
import './CropTool.css'

const LocalBatchTool = lazy(() => import('./LocalBatchTool'))

const edges = ['top', 'right', 'bottom', 'left'] as const
const LABELS = { top: 'Top', right: 'Right', bottom: 'Bottom', left: 'Left' }

function CropPreview({ bytes, pageNumber, geometry, margins }: { bytes: Uint8Array; pageNumber: number; geometry: CropPage; margins?: CropMargins }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState('Rendering preview…')
  const [ready, setReady] = useState(false)
  const { width, height } = cropDisplaySize(geometry)
  useEffect(() => {
    const controller = new AbortController(), target = canvas.current
    let doc: PdfjsDocument | undefined, page: PdfjsPage | undefined
    let task: ReturnType<PdfjsPage['render']> | undefined
    void (async () => {
      try {
        doc = await openDocument(bytes, { strict: true, signal: controller.signal, maxCanvasBytes: 8_000_000 })
        if (controller.signal.aborted || !target) return
        page = await doc.getPage(pageNumber)
        if (controller.signal.aborted) return
        const viewport = page.getViewport({ scale: Math.min(600 / width, 750 / height) })
        target.width = Math.max(1, Math.round(viewport.width)); target.height = Math.max(1, Math.round(viewport.height))
        const context = target.getContext('2d')
        if (!context) throw Error('Canvas unavailable')
        task = page.render({ canvas: target, canvasContext: context, viewport, background: '#ffffff' })
        await task.promise
        if (!controller.signal.aborted) { setReady(true); setStatus('Preview ready') }
      } catch {
        if (!controller.signal.aborted) setStatus('The preview could not be rendered. You can still check the numeric result and reopen the saved copy.')
      } finally {
        page?.cleanup()
        await doc?.destroy().catch(() => {})
      }
    })()
    return () => { task?.cancel?.(); controller.abort(); if (target) { target.width = 0; target.height = 0 } }
  }, [bytes, pageNumber, width, height])
  const keepArea = margins && {
    top: `${100 * margins.top / height}%`, right: `${100 * margins.right / width}%`,
    bottom: `${100 * margins.bottom / height}%`, left: `${100 * margins.left / width}%`,
  }
  return <>
    <div className="crop-preview-frame">
      <canvas ref={canvas} aria-label={`Source page ${pageNumber} with the crop outlined`} role="img"/>
      {ready && keepArea ? <span className="crop-preview-outline" aria-hidden="true" style={keepArea}/> : null}
    </div>
    <p className="panel-hint" role="status">{status}</p>
  </>
}

export default function CropTool({ onExit }: { onExit(): void }) {
  const [mode, setMode] = useState<'crop'|'facing'|'batch'>('crop')
  const [returned, setReturned] = useState<'facing'|'batch'|null>(null)
  const back = (from:'facing'|'batch') => { setMode('crop'); setReturned(from) }
  if(mode==='batch') return <Suspense fallback={<p role="status">Loading local batch workspace…</p>}><LocalBatchTool onExit={onExit} onBack={()=>back('batch')}/></Suspense>
  return mode==='facing' ? <FacingPageSplit onExit={onExit} onBack={()=>back('facing')}/>
    : <CropMarginsTool onExit={onExit} onFacing={() => setMode('facing')} onBatch={()=>setMode('batch')} restoreFocus={returned}/>
}

function CropMarginsTool({ onExit, onFacing, onBatch, restoreFocus }: { onExit(): void; onFacing(): void; onBatch():void; restoreFocus:'facing'|'batch'|null }) {
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [margins, setMargins] = useState<CropMargins>(NO_MARGINS)
  const [scope, setScope] = useState<'all' | 'selected'>('all')
  const [expression, setExpression] = useState('')
  const [previewPage, setPreviewPage] = useState(1)
  const [source, setSource] = useState<{ id: number; pages?: CropPage[]; error?: ToolError } | null>(null)
  const [state, setState] = useState<JobState | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [result, setResult] = useState<VerifiedOutput | null>(null)
  const [failure, setFailure] = useState<ToolError | null>(null)
  const [session] = useState(() => new FileSession())
  const job = useRef<Job<CropInput, VerifiedOutput> | null>(null)
  const facingButton = useRef<HTMLButtonElement>(null)
  const batchButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (restoreFocus==='facing') facingButton.current?.focus(); if(restoreFocus==='batch')batchButton.current?.focus() }, [restoreFocus])
  const selected = files.find(file => !file.error)
  const current = selected && source?.id === selected.id ? source : null
  const pages = current?.pages, page = pages?.[previewPage - 1]
  const phase = phaseFromJobState(state)

  useEffect(() => () => { job.current = null; session.resetSession() }, [session])
  function adjust() {
    job.current = null
    session.resetSession()
    setState(null); setResult(null); setFailure(null); setProgress({ fraction: 0 })
  }
  function changeFiles(next: WorkspaceFile[]) {
    adjust(); setFiles(next); setSource(null); setPreviewPage(1); setScope('all'); setExpression(''); setMargins(NO_MARGINS)
  }
  const reset = () => changeFiles([])
  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    void inspectCropSource(selected.bytes, controller.signal).then(pages => {
      if (!controller.signal.aborted) setSource({ id: selected.id, pages })
    }).catch((error: ToolError) => {
      if (!controller.signal.aborted) setSource({ id: selected.id, error })
    })
    return () => controller.abort()
  }, [selected])

  const pagesExpr = scope === 'all' ? undefined : expression
  let plan: CropPlan | undefined, configurationError: ToolError | undefined
  if (pages) {
    try { plan = makeCropPlan(pages, margins, pagesExpr) }
    catch (error) { configurationError = error as ToolError }
  }
  const canCrop = Boolean(selected && plan)
  const chosenPreview = plan?.selected.has(previewPage)
  const size = plan && cropDisplaySize(plan.pages[previewPage - 1])
  const expectedSize = size ? `${Number(size.width.toFixed(2))} × ${Number(size.height.toFixed(2))} pt visible` : undefined

  function run() {
    if (!selected || !plan) return
    adjust()
    const next = startCrop({ file: { displayName: selected.displayName, bytes: selected.bytes }, margins, pagesExpr }, {
      onProgress: value => { if (job.current === next) setProgress(value) },
      onState: value => { if (job.current === next) setState(value) },
    })
    job.current = next; session.jobs.track(next); setState(next.state)
    void next.completion.then(() => {
      if (job.current !== next) return
      if (next.result) setResult(next.result)
      if (next.error) setFailure(next.error)
    })
  }
  function download(output: VerifiedOutput) {
    if (!output.verified) return
    const file = session.listOutputs().find(item => item.name === output.name) ?? session.addOutput(output.name, output.mimeType, output.bytes)
    const link = document.createElement('a')
    link.href = session.objectUrlFor(file.id)
    link.download = file.name
    // Keep the click inside the user gesture, on a connected link. A detached
    // synthetic link is less reliable in some browser download implementations.
    link.hidden = true
    document.body.appendChild(link)
    try { link.click() } finally { link.remove() }
  }

  return <div className="tool-screen">
    <header className="tool-header">
      <h1 className="tool-heading">Crop PDF</h1>
      <p className="tool-subtitle">Trim the visible edges of PDF pages in a new copy, locally in your browser.</p>
    </header>
    <p className="panel-hint" role="note"><strong>Cropping is not redaction.</strong> Cropped content remains in the file and may be recovered. The original file stays unchanged.</p>
    {phase === 'configure' ? <>
      {!files.length ? <div className="panel-actions"><button ref={facingButton} type="button" className="btn-ghost" onClick={onFacing}>Split facing-page scans instead</button><button ref={batchButton} type="button" className="btn-ghost" onClick={onBatch}>Local batch recipes: crop and preserve-compress</button></div> : null}
      <FileSelection expected="pdf" multiple={false} files={files} onChange={changeFiles}/>
      {selected && !current ? <p role="status">Reading PDF pages…</p> : null}
      {current?.error ? <p role="alert">{current.error.message}</p> : null}
      {selected && page && pages ? <>
        <section className="panel" aria-label="Crop settings">
          <h2 className="panel-title">Choose pages and margins</h2>
          <div className="overlay-settings crop-settings">
            <label>Pages to crop<select value={scope} onChange={event => setScope(event.target.value === 'all' ? 'all' : 'selected')}>
              <option value="all">All pages</option><option value="selected">Selected pages</option>
            </select></label>
            {scope === 'selected' ? <label>Page ranges<input type="text" value={expression} placeholder="1-3, 5" onChange={event => setExpression(event.target.value)}/></label> : null}
            {edges.map(edge => <label key={edge}>{LABELS[edge]} margin (pt)
              <input type="number" min="0" step="any" value={Number.isNaN(margins[edge]) ? '' : margins[edge]} onChange={event => {
                const value = event.target.valueAsNumber
                setMargins(current => ({ ...current, [edge]: value }))
              }}/>
            </label>)}
          </div>
          <p className="panel-hint">Margins start from each page’s current visible edge, after rotation. The same margins apply to each chosen page. Unselected pages keep their original crop.</p>
          {configurationError ? <p role="status">{configurationError.message}</p> : null}
        </section>
        <section className="panel" aria-label="Crop preview">
          <h2 className="panel-title">Preview</h2>
          <div className="overlay-settings crop-settings"><label>Preview page
            <select value={previewPage} onChange={event => setPreviewPage(Number(event.target.value))}>
              {pages.map((_, i) => <option key={i} value={i + 1}>Page {i + 1}</option>)}
            </select></label></div>
          <p className="panel-hint" role="status">{plan ? chosenPreview ? `This page will be cropped to ${expectedSize}. Shaded areas will be hidden.` : `This page is not selected and stays ${expectedSize}.` : 'Enter valid margins to see the crop outline.'}</p>
          <CropPreview key={`${selected.id}:${previewPage}`} bytes={selected.bytes} pageNumber={previewPage} geometry={page} margins={chosenPreview ? plan?.margins : undefined}/>
        </section>
      </> : null}
      <PreviewPanel title="Create a cropped copy" summary={plan ? `Crop ${plan.selected.size} of ${pages?.length} pages without changing their order.` : 'Choose a PDF, then set the edges you want to trim.'}
        actionLabel="Crop PDF" onConfirm={run} onCancel={onExit} disabled={!canCrop} disabledReason="A PDF and valid crop settings are required."/>
    </> : null}
    {phase === 'processing' ? <ProcessingPanel label="Cropping and verifying pages" progress={progress} onCancel={() => job.current?.cancel()}/> : null}
    {phase === 'result' && result ? <ResultPanel outputs={[result]} onDownload={download} onRetry={adjust} retryLabel="Adjust settings" onReset={reset} onContinue={onExit}/> : null}
    {phase === 'failed' && failure ? <FailurePanel error={failure} onRetry={adjust} onReset={reset}/> : null}
    {phase === 'cancelled' ? <CancelledPanel onReset={reset} onAdjust={adjust}/> : null}
  </div>
}
