import { useEffect, useRef, useState } from 'react'
import { openDocument, type PdfjsDocument, type PdfjsPage } from '../engines/pdfjs'
import { FileSession } from '../session/fileSession'
import { inspectResizeSource, startResize, type ResizeInput } from '../tools/resizeFlow'
import { cropDisplaySize, NO_MARGINS, type CropMargins, type CropPage } from '../tools/cropPlan'
import { makeResizePlan, MAX_PAGE_PT, type ResizeOptions, type ResizePage } from '../tools/resizePlan'
import type { Job, JobProgress, JobState } from '../jobs/orchestrator'
import type { ToolError } from '../registry'
import type { VerifiedOutput } from '../outputs/verify'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import { CancelledPanel, FailurePanel, PreviewPanel, ProcessingPanel, ResultPanel } from './ToolScreens'
import { phaseFromJobState } from './screenPhase'
import './ResizePagesTool.css'

const EDGES = { top: 'Top', right: 'Right', bottom: 'Bottom', left: 'Left' } as const
const finiteValue = (n: number) => Number.isFinite(n) ? n : ''
const points = (v: number) => Number(v.toFixed(2))
const A4 = [595.28, 841.89] as const

function ResizePreview({ bytes, item, original }: { bytes: Uint8Array; item: ResizePage; original?: CropPage }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const rendered = useRef<{ canvas: HTMLCanvasElement; width: number; height: number } | null>(null)
  const [status, setStatus] = useState('Rendering preview…')
  const { width, height } = cropDisplaySize(item.geometry)
  const left = item.placement?.left ?? 0, bottom = item.placement?.bottom ?? 0
  const w = item.placement?.width ?? width, h = item.placement?.height ?? height
  const source = item.source
  useEffect(() => {
    if (!source || !original) return
    const abort = new AbortController()
    let doc: PdfjsDocument | undefined, page: PdfjsPage | undefined
    let task: ReturnType<PdfjsPage['render']> | undefined
    const layer = document.createElement('canvas')
    void (async () => {
      try {
        doc = await openDocument(bytes, { strict: true, signal: abort.signal, maxCanvasBytes: 8_000_000 })
        if (abort.signal.aborted) return
        page = await doc.getPage(source)
        if (abort.signal.aborted) return
        const src = cropDisplaySize(original)
        const viewport = page.getViewport({ scale: Math.min(560 / src.width, 640 / src.height) })
        layer.width = Math.max(1, Math.ceil(viewport.width)); layer.height = Math.max(1, Math.ceil(viewport.height))
        const layerContext = layer.getContext('2d')
        if (!layerContext) throw Error('Canvas unavailable')
        task = page.render({ canvas: layer, canvasContext: layerContext, viewport, background: '#ffffff' })
        await task.promise
        if (!abort.signal.aborted) {
          rendered.current = { canvas: layer, width: viewport.width, height: viewport.height }
          setStatus('Preview ready')
        }
      } catch {
        if (!abort.signal.aborted) setStatus('Could not render the preview. Check the planned dimensions and reopen your download.')
      } finally {
        page?.cleanup()
        await doc?.destroy().catch(() => {})
      }
    })()
    return () => {
      abort.abort(); task?.cancel?.(); rendered.current = null
      layer.width = 0; layer.height = 0
    }
  }, [bytes, original, source])

  // Resize the same preview pixels as settings change. Do not start a PDF worker for every keystroke.
  useEffect(() => {
    const target = ref.current
    const ctx = target?.getContext('2d')
    if (!target || !ctx) return
    const zoom = Math.min(560 / width, 640 / height)
    target.width = Math.max(1, Math.round(width * zoom))
    target.height = Math.max(1, Math.round(height * zoom))
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, target.width, target.height)
    const image = rendered.current
    if (status === 'Preview ready' && image) {
      ctx.drawImage(image.canvas, 0, 0, image.width, image.height, left * zoom, (height - bottom - h) * zoom, w * zoom, h * zoom)
    }
  }, [width, height, left, bottom, w, h, status])
  return <>
    <div className="resize-preview">
      <canvas ref={ref} role="img" aria-label={source ? `Planned output showing source page ${source}` : 'Planned blank page'}/>
    </div>
    <p className="panel-hint" role="status">{source ? status : 'Blank page preview'}</p>
  </>
}

export default function ResizePagesTool({ onExit }: { onExit(): void }) {
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [source, setSource] = useState<{ id: number; pages?: CropPage[]; error?: ToolError } | null>(null)
  const [mode, setMode] = useState<ResizeOptions['kind']>('size')
  const [size, setSize] = useState<readonly [number, number]>(A4)
  const [margins, setMargins] = useState<CropMargins>(NO_MARGINS)
  const [policy, setPolicy] = useState<'keep' | 'fit'>('fit')
  const [range, setRange] = useState('')
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [after, setAfter] = useState<number | null>(null)
  const [previewIndex, setPreviewIndex] = useState(0)
  const [state, setState] = useState<JobState | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [result, setResult] = useState<VerifiedOutput | null>(null)
  const [failure, setFailure] = useState<ToolError | null>(null)
  const [session] = useState(() => new FileSession())
  const job = useRef<Job<ResizeInput, VerifiedOutput> | null>(null)
  const selected = files.find(file => !file.error)
  const current = selected && source?.id === selected.id ? source : null
  const pages = current?.pages
  const phase = phaseFromJobState(state)

  useEffect(() => () => { job.current = null; session.resetSession() }, [session])
  function adjust() {
    job.current = null
    session.resetSession()
    setState(null); setResult(null); setFailure(null); setProgress({ fraction: 0 })
  }
  function changeFiles(next: WorkspaceFile[]) {
    adjust(); setFiles(next); setSource(null); setPreviewIndex(0); setRange(''); setSelectedOnly(false); setAfter(null)
  }
  const reset = () => {
    changeFiles([]); setMode('size'); setMargins(NO_MARGINS); setSize(A4); setPolicy('fit')
  }
  useEffect(() => {
    if (!selected) return
    const abort = new AbortController()
    void inspectResizeSource(selected.bytes, abort.signal).then(pages => {
      if (!abort.signal.aborted) setSource({ id: selected.id, pages })
    }).catch((error: ToolError) => {
      if (!abort.signal.aborted) setSource({ id: selected.id, error })
    })
    return () => abort.abort()
  }, [selected])

  const selectedRange = selectedOnly ? range : undefined
  const options: ResizeOptions = mode === 'size' ? { kind: mode, width: size[0], height: size[1], policy, range: selectedRange }
    : mode === 'margins' ? { kind: mode, margins, range: selectedRange }
    : { kind: mode, width: size[0], height: size[1], after: after ?? pages?.length ?? 0 }
  let plan: ResizePage[] | undefined, issue: ToolError | undefined
  if (pages) {
    try { plan = makeResizePlan(pages, options) }
    catch (error) { issue = error as ToolError }
  }
  const index = Math.min(previewIndex, (plan?.length ?? 1) - 1)
  const preview = plan?.[index]
  const target = preview && cropDisplaySize(preview.geometry)

  function run() {
    if (!selected || !plan) return
    adjust()
    const next = startResize({ file: { displayName: selected.displayName, bytes: selected.bytes }, options }, {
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
    link.href = session.objectUrlFor(file.id); link.download = file.name; link.click()
  }

  return <div className="tool-screen">
    <header className="tool-header">
      <h1 className="tool-heading">Resize PDF Pages</h1>
      <p className="tool-subtitle">Change page size, add margins or insert a blank page. Your original stays unchanged.</p>
    </header>
    {phase === 'configure' ? <>
      <FileSelection expected="pdf" multiple={false} files={files} onChange={changeFiles}/>
      {selected && !current ? <p role="status">Reading PDF pages…</p> : null}
      {current?.error ? <p role="alert">{current.error.message}</p> : null}
      {pages && selected ? <>
        <section className="panel" aria-label="Page layout settings">
          <h2 className="panel-title">Choose a page change</h2>
          <div className="overlay-settings resize-settings">
            <label>Operation<select value={mode} onChange={e => {
              const next = e.target.value as ResizeOptions['kind']
              setMode(next); setPreviewIndex(next === 'blank' ? after ?? pages.length : 0)
            }}>
              <option value="size">Resize page canvas</option><option value="margins">Add margins</option><option value="blank">Insert blank page</option>
            </select></label>
            {mode === 'blank' ? <label>Insert position<select value={after ?? pages.length} onChange={e => {
              const pos = Number(e.target.value); setAfter(pos); setPreviewIndex(pos)
            }}>
              <option value={0}>Before the first page</option>
              {pages.map((_, i) => <option key={i} value={i + 1}>After page {i + 1}{i === pages.length - 1 ? ' (last)' : ''}</option>)}
            </select></label> : <>
              <label>Pages to change<select value={selectedOnly ? 'selected' : 'all'} onChange={e => setSelectedOnly(e.target.value === 'selected')}>
                <option value="all">All pages</option><option value="selected">Selected pages</option>
              </select></label>
              {selectedOnly ? <label>Page ranges<input type="text" value={range} placeholder="1-3, 5" onChange={e => setRange(e.target.value)}/></label> : null}
            </>}
            {mode !== 'margins' ? <>
              <label>Width (pt)<input type="number" min="1" max={MAX_PAGE_PT} step="any" value={finiteValue(size[0])} onChange={e => setSize([e.target.valueAsNumber, size[1]])}/></label>
              <label>Height (pt)<input type="number" min="1" max={MAX_PAGE_PT} step="any" value={finiteValue(size[1])} onChange={e => setSize([size[0], e.target.valueAsNumber])}/></label>
            </> : (Object.keys(EDGES) as Array<keyof typeof EDGES>).map(edge => <label key={edge}>{EDGES[edge]} margin (pt)
              <input type="number" min="0" step="any" value={finiteValue(margins[edge])} onChange={e => {
                const value = e.target.valueAsNumber
                setMargins(current => ({ ...current, [edge]: value }))
              }}/>
            </label>)}
            {mode === 'size' ? <label>Content scaling<select value={policy} onChange={e => setPolicy(e.target.value === 'keep' ? 'keep' : 'fit')}>
              <option value="fit">Scale to fit (may enlarge)</option><option value="keep">Keep current size</option>
            </select></label> : null}
          </div>
          {mode === 'size' ? <p className="panel-hint">Content stays centered. Scale to fit keeps its proportions. Keep current size requires a canvas large enough for each selected page.</p> : null}
          {mode === 'margins' ? <p className="panel-hint">Margins are added outside the current visible edges. Content keeps the same size, and previously hidden edges stay hidden.</p> : null}
          {mode !== 'blank' ? <p className="panel-hint">Resizing pages with annotations, links or form fields is not supported. Changing the canvas is not redaction.</p> : null}
          {issue ? <p role="status">{issue.message}</p> : null}
        </section>
        {preview && target ? <section className="panel" aria-label="Page layout preview">
          <h2 className="panel-title">Output preview</h2>
          <label>Preview output page<select value={index} onChange={e => setPreviewIndex(Number(e.target.value))}>
            {plan?.map((item, i) => <option key={i} value={i}>Page {i + 1}{item.source === undefined ? ' (blank)' : ''}</option>)}
          </select></label>
          <p className="panel-hint">{points(target.width)} × {points(target.height)} pt{preview.source === undefined ? ' · blank' : preview.placement ? ` · ${points(preview.placement.factor * 100)}% content scale` : ' · unchanged'}</p>
          <ResizePreview key={`${selected.id}:${index}:${preview.source}`}
            bytes={selected.bytes} item={preview} original={preview.source ? pages[preview.source - 1] : undefined}/>
        </section> : null}
      </> : null}
      <PreviewPanel title="Create a new PDF" summary={plan ? `The new PDF will have ${plan.length} pages.` : 'Choose a PDF and valid page settings.'}
        actionLabel="Create PDF" onConfirm={run} onCancel={onExit} disabled={!selected || !plan} disabledReason="A PDF and valid page settings are required."/>
    </> : null}
    {phase === 'processing' ? <ProcessingPanel label="Changing and verifying pages" progress={progress} onCancel={() => job.current?.cancel()}/> : null}
    {phase === 'result' && result ? <ResultPanel outputs={[result]} onDownload={download} onRetry={adjust} retryLabel="Adjust settings" onReset={reset} onContinue={onExit}/> : null}
    {phase === 'failed' && failure ? <FailurePanel error={failure} onRetry={adjust} onReset={reset}/> : null}
    {phase === 'cancelled' ? <CancelledPanel onReset={reset} onAdjust={adjust}/> : null}
  </div>
}
