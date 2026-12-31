import { useCallback, useEffect, useRef, useState } from 'react'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import { OverlayCanvas } from './OverlayCanvas'
import { CancelledPanel, FailurePanel, PreviewPanel, ProcessingPanel, ResultPanel } from './ToolScreens'
import { phaseFromJobState } from './screenPhase'
import { FileSession } from '../session/fileSession'
import { parsePageRanges } from '../lib/pageRanges'
import { inspectImageStampSource, inspectStampImage, startImageStamp, type ImageStampInput, type ImageStampOutcome } from '../tools/imageStampFlow'
import { IMAGE_STAMP_DEFAULTS, STAMP_POSITIONS, normalizeImageStampOptions, type ImageStampOptions } from '../tools/imageStampPlan'
import type { Job, JobProgress, JobState } from '../jobs/orchestrator'
import type { ToolError } from '../registry'
import type { VerifiedOutput } from '../outputs/verify'

export default function ImageStampTool({ onText, onExit }: { onText(): void; onExit(): void }) {
  const [pdfs, setPdfs] = useState<WorkspaceFile[]>([]), [images, setImages] = useState<WorkspaceFile[]>([])
  const [options, setOptions] = useState<ImageStampOptions>(IMAGE_STAMP_DEFAULTS), [expression, setExpression] = useState('')
  const [source, setSource] = useState<{ id: number; count?: number; error?: ToolError } | null>(null)
  const [imageStatus, setImageStatus] = useState<{ id: number; error?: ToolError } | null>(null)
  const [result, setResult] = useState<ImageStampOutcome | null>(null), [error, setError] = useState<ToolError | null>(null)
  const [state, setState] = useState<JobState | null>(null), [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [previewPage, setPreviewPage] = useState(1), [renderedPage, setRenderedPage] = useState<number | null>(null)
  const previewReady = useCallback(() => setRenderedPage(previewPage), [previewPage])
  const [session] = useState(() => new FileSession())
  const job = useRef<Job<ImageStampInput, ImageStampOutcome> | null>(null)

  const pdf = pdfs.find(file => !file.error), image = images.find(file => !file.error)
  const count = pdf && source?.id === pdf.id ? source.count : undefined
  const pdfError = pdf && source?.id === pdf.id ? source.error : undefined
  const imageIsChecked = image && imageStatus?.id === image.id
  const phase = phaseFromJobState(state)

  useEffect(() => () => { const previous = job.current; job.current = null; previous?.cancel(); session.resetSession() }, [session])
  function adjust() {
    const previous = job.current
    job.current = null; previous?.cancel(); session.resetSession()
    setState(null); setResult(null); setError(null); setProgress({ fraction: 0 }); setRenderedPage(null)
  }
  function changePdfs(files: WorkspaceFile[]) {
    adjust(); setPdfs(files); setSource(null); setExpression('')
  }
  function changeImages(files: WorkspaceFile[]) {
    adjust(); setImages(files); setImageStatus(null)
  }
  function reset() {
    changePdfs([]); changeImages([]); setOptions(IMAGE_STAMP_DEFAULTS); setPreviewPage(1)
  }

  useEffect(() => {
    if (!pdf) return
    const controller = new AbortController()
    void inspectImageStampSource(pdf, controller.signal).then(pages => {
      if (!controller.signal.aborted) {
        setSource({ id: pdf.id, count: pages })
        setExpression(pages === 1 ? '1' : `1-${pages}`)
      }
    }).catch((failure: ToolError) => { if (!controller.signal.aborted) setSource({ id: pdf.id, error: failure }) })
    return () => controller.abort()
  }, [pdf])
  useEffect(() => {
    if (!image) return
    try { inspectStampImage(image); setImageStatus({ id: image.id }) }
    catch (failure) { setImageStatus({ id: image.id, error: failure as ToolError }) }
  }, [image])

  let checked: ImageStampOptions | undefined, pages: number[] = [], configurationError: ToolError | undefined
  try {
    checked = normalizeImageStampOptions(options)
    if (count) pages = parsePageRanges(expression, count).pages
  } catch (failure) { configurationError = failure as ToolError }
  const problem = pdfError ?? (imageIsChecked ? imageStatus.error : undefined) ?? configurationError
  const ready = Boolean(pdf && image && imageIsChecked && count && checked && pages.length && !problem)
  function changeOption(value: Partial<ImageStampOptions>) { setOptions(previous => ({ ...previous, ...value })) }
  function run() {
    if (!ready || !pdf || !image || !checked) return
    adjust()
    const next = startImageStamp({ file: pdf, image, pagesExpr: expression, options: checked }, {
      onProgress: nextProgress => { if (job.current === next) setProgress(nextProgress) },
      onState: nextState => { if (job.current === next) setState(nextState) },
    })
    job.current = next; session.jobs.track(next); setState(next.state)
    void next.completion.then(() => {
      if (job.current !== next) return
      if (next.state === 'done' && next.result) {
        setPreviewPage(next.result.appliedPages[0])
        setRenderedPage(null)
        setResult(next.result)
      }
      if (next.error) setError(next.error)
    })
  }
  function download(out: VerifiedOutput) {
    if (!out.verified || renderedPage !== previewPage) return
    const saved = session.listOutputs().find(item => item.name === out.name) ?? session.addOutput(out.name, out.mimeType, out.bytes)
    const anchor = document.createElement('a')
    anchor.href = session.objectUrlFor(saved.id); anchor.download = saved.name; anchor.click()
  }

  return <div className="tool-screen overlay-tool">
    <header className="tool-header">
      <h1 className="tool-heading">Image watermark</h1>
      <p className="tool-subtitle">Stamp a local JPG or PNG onto selected pages in a new PDF copy.</p>
      <button type="button" className="btn-ghost" onClick={onText}>Use text watermark</button>
    </header>
    {phase === 'configure' ? <>
      <FileSelection expected="pdf" multiple={false} files={pdfs} onChange={changePdfs} labels={{ browse: 'Choose PDF', clear: 'Clear PDF', emptyHint: 'No source PDF selected.' }}/>
      <FileSelection expected="jpeg" multiple={false} files={images} onChange={changeImages} labels={{ browse: 'Choose JPG or PNG', clear: 'Clear image', emptyHint: 'No watermark image selected.', limits: 'One static JPG or PNG · up to 12 MiB and 16 million pixels · processed locally' }}/>
      <section className="panel" aria-label="Image watermark settings">
        <h2 className="panel-title">Choose image placement</h2>
        <div className="overlay-settings">
          <label>Position<select value={options.position} onChange={event => changeOption({ position: event.target.value as ImageStampOptions['position'] })}>{STAMP_POSITIONS.map(value => <option key={value} value={value}>{value.replaceAll('-', ' ')}</option>)}</select></label>
          <label>Size (%)<input type="number" min={5} max={90} value={Number.isNaN(options.sizePercent) ? '' : options.sizePercent} onChange={event => changeOption({ sizePercent: event.target.valueAsNumber })}/></label>
          <label>Opacity (%)<input type="number" min={1} max={100} value={Number.isNaN(options.opacity) ? '' : Math.round(options.opacity * 100)} onChange={event => changeOption({ opacity: event.target.valueAsNumber / 100 })}/></label>
          <label>Margin (pt)<input type="number" min={0} max={144} value={Number.isNaN(options.margin) ? '' : options.margin} onChange={event => changeOption({ margin: event.target.valueAsNumber })}/></label>
        </div>
        <div className="page-range-field"><label htmlFor="stamp-range">Pages to stamp</label><input id="stamp-range" value={expression} disabled={!count} maxLength={2048} onChange={event => setExpression(event.target.value)} placeholder="1-3, 5"/></div>
        <p className="panel-hint">The logo keeps its shape and fits within the chosen percentage of both visible page dimensions, after margins. Placement follows the page as you see it, including crop and rotation. Pages outside your selection stay unstamped.</p>
        <p className="panel-hint">The image covers content; it does not redact it. A modified copy can invalidate signatures. Image data may include metadata; use an image you are comfortable sharing.</p>
        {problem ? <p role="alert">{problem.message}</p> : null}
      </section>
      <PreviewPanel title="Review image watermark" summary="Build a verified copy to preview before downloading." actionLabel="Prepare stamped preview" onConfirm={run} onCancel={onExit} disabled={!ready} disabledReason={problem?.message ?? 'Choose a PDF, an image, and valid placement settings.'}/>
    </> : null}
    {phase === 'processing' ? <ProcessingPanel label="Preparing stamped PDF" progress={progress} onCancel={() => job.current?.cancel()}/> : null}
    {phase === 'failed' && error ? <FailurePanel error={error} onRetry={adjust} onReset={reset}/> : null}
    {phase === 'cancelled' ? <CancelledPanel onReset={reset} onAdjust={adjust}/> : null}
    {phase === 'result' && result ? <>
      <section className="panel" aria-label="Image watermark preview">
        <h2 className="panel-title">Preview your stamped copy</h2>
        <p className="panel-hint">Stamped {result.appliedPages.length} of {result.totalPages} pages. {result.appliedPages.includes(previewPage) ? 'This page is stamped.' : 'This page is not stamped.'}</p>
        <label>Preview page<select value={previewPage} onChange={event => { setRenderedPage(null); setPreviewPage(Number(event.target.value)) }}>{Array.from({ length: result.totalPages }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}</select></label>
        <OverlayCanvas preferReadback key={previewPage} bytes={result.output.bytes} pageNumber={previewPage} onReady={previewReady}/>
      </section>
      {renderedPage === previewPage
        ? <ResultPanel outputs={[result.output]} onDownload={download} onRetry={adjust} retryLabel="Adjust settings" onReset={reset} onContinue={onExit} downloadNote="This watermark does not redact the content underneath. The image may contain metadata."/>
        : <button type="button" className="btn-ghost" onClick={adjust}>Adjust settings</button>}
    </> : null}
  </div>
}
