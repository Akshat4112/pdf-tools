import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { openDocument, type PdfjsDocument, type PdfjsPage } from '../engines/pdfjs'
import type { JobProgress, JobState } from '../jobs/orchestrator'
import { QUOTAS, type ToolError } from '../registry'
import { FileSession } from '../session/fileSession'
import { RASTER_COMPRESS_LIMITS, startCompression, type CompressionOptions, type CompressionResult } from '../tools/compressFlow'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import { formatBytes } from './format'
import { phaseFromJobState } from './screenPhase'
import { usePanelHeading } from './usePanelHeading'
import { CancelledPanel, FailurePanel, MobileDownloadHint, PreviewPanel, ProcessingPanel, WorkspaceCleanupNote } from './ToolScreens'
import './CompressTool.css'

const RASTER_WARNING = 'Image-only compression replaces each page with a JPG. Selectable text, vectors, editable forms, links, bookmarks, annotations as objects, document metadata and digital signatures will not carry over. Some form values or annotations may not be visible in the copy.'
const defaultSettings = { mode: 'preserve' } as const

function FirstPagePreview({ bytes, label }: { bytes: Uint8Array; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState('Rendering first page…')
  useEffect(() => {
    const target = canvas.current
    if (!target) return
    const controller = new AbortController()
    const { signal } = controller
    let doc: PdfjsDocument | undefined, image: PdfjsPage | undefined
    let render: ReturnType<PdfjsPage['render']> | undefined
    const timer = setTimeout(() => {
      controller.abort()
      render?.cancel?.()
      setStatus('Preview timed out. The download remains available.')
    }, 8_000)
    void (async () => {
      try {
        doc = await openDocument(bytes, { strict: true, signal, maxCanvasBytes: 16_000_000 })
        if (signal.aborted) return
        image = await doc.getPage(1)
        if (signal.aborted) return
        const base = image.getViewport({ scale: 1 })
        const viewport = image.getViewport({ scale: Math.min(350 / base.width, 420 / base.height, 1) })
        target.width = Math.ceil(viewport.width)
        target.height = Math.ceil(viewport.height)
        const canvasContext = target.getContext('2d', { willReadFrequently: true })
        if (!canvasContext) throw Error()
        render = image.render({ canvas: target, canvasContext, viewport, background: '#ffffff' })
        await render.promise
        if (!signal.aborted) setStatus('')
      } catch {
        if (!signal.aborted) setStatus('This page could not be previewed. The download remains available.')
      } finally {
        clearTimeout(timer)
        image?.cleanup()
        await doc?.destroy().catch(() => {})
      }
    })()
    return () => { clearTimeout(timer); controller.abort(); render?.cancel?.(); target.width = 0; target.height = 0 }
  }, [bytes])
  return <figure className="compress-preview">
    <figcaption>{label}</figcaption>
    <canvas ref={canvas} hidden={Boolean(status)} width={0} height={0} role="img" aria-label={`${label}: page 1`}/>
    {status ? <p className="panel-hint" role="status">{status}</p> : null}
  </figure>
}

function size(bytes: number) {
  return `${formatBytes(bytes)} (${bytes.toLocaleString('en-US')} bytes)`
}

function CompressionReview({ result, source, onDownload, onReset, onAdjust, onExit }: {
  result: CompressionResult; source: Uint8Array; onDownload(): void; onReset(): void; onAdjust(): void; onExit(): void
}) {
  const heading = usePanelHeading()
  const [showPreview, setShowPreview] = useState(false)
  const saved = result.inputBytes - result.output.actualBytes
  const percent = saved > 0 ? (saved / result.inputBytes * 100).toLocaleString('en-US', { maximumFractionDigits: 2 }) : null
  return <section className="panel state-panel is-result" aria-label="Results">
    <h2 ref={heading} tabIndex={-1} className="panel-title">{result.originalKept ? 'No size reduction. Original kept.' : 'Your smaller PDF is ready'}</h2>
    <p className="panel-summary">{result.originalKept ? 'The attempted copy was not smaller. Download the unchanged original, or try different settings.' :
      `Saved ${saved.toLocaleString('en-US')} bytes (${percent}%). ${result.pages} ${result.pages === 1 ? 'page' : 'pages'}.`}</p>
    <dl className="compress-sizes">
      <div><dt>Original size</dt><dd data-testid="compress-original-size">{size(result.inputBytes)}</dd></div>
      <div><dt>{result.originalKept ? 'Download size (unchanged)' : 'Output size'}</dt><dd data-testid="compress-output-size">{size(result.output.actualBytes)}</dd></div>
      {result.originalKept && result.candidateBytes !== null ? <div><dt>Attempted copy size</dt><dd>{size(result.candidateBytes)}</dd></div> : null}
    </dl>
    {result.mode === 'raster' && !result.originalKept ? <p className="panel-hint">This is an image-only PDF. Review the quality and keep your original.</p> : null}
    {!result.originalKept ? <button className="btn-ghost" type="button" aria-expanded={showPreview} onClick={() => setShowPreview(previous => !previous)}>
      {showPreview ? 'Hide quality preview' : 'Compare first-page quality'}
    </button> : null}
    {showPreview ? <div className="compress-previews">
      <FirstPagePreview bytes={source} label="Original"/>
      <FirstPagePreview bytes={result.output.bytes} label="Output"/>
    </div> : null}
    <div className="panel-actions">
      <button type="button" className="btn-primary btn-download" onClick={onDownload}>{result.originalKept ? 'Download unchanged original' : 'Download PDF'}</button>
      <button type="button" className="btn-ghost" onClick={onAdjust}>Adjust settings</button>
      <button type="button" className="btn-ghost" onClick={onReset}>Start over</button>
      <button type="button" className="btn-ghost" onClick={onExit}>All tools</button>
    </div>
    <MobileDownloadHint />
    <WorkspaceCleanupNote />
  </section>
}

export default function CompressTool({ onExit }: { onExit(): void }) {
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [settings, setSettings] = useState<CompressionOptions>(defaultSettings)
  const [state, setState] = useState<JobState | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [result, setResult] = useState<CompressionResult | null>(null)
  const [error, setError] = useState<ToolError | null>(null)
  const [session] = useState(() => new FileSession())
  const job = useRef<ReturnType<typeof startCompression> | null>(null)
  const selected = files.find(item => !item.error)
  const phase = phaseFromJobState(state)
  const raster = settings.mode === 'raster' ? settings : null
  const pickerRef = useRef<HTMLButtonElement>(null)
  const modeRef = useRef<HTMLSelectElement>(null)
  const returnFocus = useRef<'picker' | 'settings' | null>(null)

  // Restore focus after an explicit return from an outcome, not on initial load.
  useLayoutEffect(() => {
    const target = returnFocus.current
    if (phase !== 'configure' || !target) return
    returnFocus.current = null
    if (target === 'settings' && modeRef.current) modeRef.current.focus()
    else pickerRef.current?.focus()
  }, [phase])

  useEffect(() => () => { job.current = null; session.resetSession() }, [session])
  function adjust() {
    job.current = null
    session.resetSession()
    setState(null); setProgress({ fraction: 0 }); setResult(null); setError(null)
  }
  function changeFiles(next: WorkspaceFile[]) {
    adjust()
    setFiles(next)
    if (!next.length) setSettings(defaultSettings)
    else setSettings(previous => previous.mode === 'raster' ? { ...previous, acceptLoss: false } : previous)
  }
  function returnToSettings() {
    returnFocus.current = 'settings'
    adjust()
  }
  function reset() {
    returnFocus.current = 'picker'
    changeFiles([])
  }
  function run() {
    if (!selected || (raster && !raster.acceptLoss)) return
    adjust()
    const next = startCompression({ file: selected, options: settings }, {
      onProgress: value => { if (next === job.current) setProgress(value) },
      onState: value => { if (next === job.current) setState(value) },
    })
    job.current = next; session.jobs.track(next); setState(next.state)
    void next.completion.then(() => {
      if (next !== job.current) return
      if (next.result) setResult(next.result)
      if (next.error) setError(next.error)
    })
  }
  function download() {
    const output = result?.output
    if (!output?.verified || output.actualBytes !== output.bytes.length) return
    const file = session.listOutputs().find(item => item.name === output.name) ?? session.addOutput(output.name, output.mimeType, output.bytes)
    const link = document.createElement('a')
    link.href = session.objectUrlFor(file.id); link.download = file.name; link.click()
  }

  return <div className="tool-screen">
    <header className="tool-header">
      <h1 className="tool-heading">Compress PDF</h1>
      <p className="tool-subtitle">Try for a smaller copy without uploading your file.</p>
    </header>
    {phase === 'configure' ? <>
      <FileSelection expected="pdf" multiple={false} files={files} onChange={changeFiles} pickerButtonRef={pickerRef}
        pdfNotice="Choose an unsigned, unlocked PDF. Keep the original; no file is overwritten."/>
      {selected ? <section className="panel" aria-labelledby="compression-settings">
        <h2 id="compression-settings" className="panel-title">Compression settings</h2>
        <div className="overlay-settings compress-settings">
          <label>Mode <select ref={modeRef} value={settings.mode} onChange={event => {
            setSettings(event.target.value === 'raster' ? { mode: 'raster', dpi: 96, quality: 0.65, acceptLoss: false } : defaultSettings)
          }}>
            <option value="preserve">Preserve PDF content</option>
            <option value="raster">Image-only (changes quality)</option>
          </select></label>
          {raster ? <>
            <label>Resolution <select value={raster.dpi} onChange={event => setSettings({ ...raster, dpi: Number(event.target.value) })}>
              {QUOTAS.renderDpis.map(dpi => <option key={dpi} value={dpi}>{dpi} DPI</option>)}
            </select></label>
            <label>JPEG quality <select value={raster.quality} onChange={event => setSettings({ ...raster, quality: Number(event.target.value) })}>
              <option value={0.45}>45% (smaller)</option>
              <option value={0.65}>65% (balanced)</option>
              <option value={0.85}>85% (more detail)</option>
            </select></label>
          </> : null}
        </div>
        {raster ? <>
          <p id="compress-raster-loss" className="panel-hint">{RASTER_WARNING}</p>
          <p className="panel-hint">Up to {RASTER_COMPRESS_LIMITS.pages} raster pages, 16 million pixels per page and 100 million pixels total. Lower resolution or split the source if needed.</p>
          <label className="compress-ack"><input type="checkbox" checked={raster.acceptLoss} aria-describedby="compress-raster-loss"
            onChange={event => setSettings({ ...raster, acceptLoss: event.target.checked })}/> I accept an image-only PDF copy</label>
        </> : <p className="panel-hint">Repack supported PDF structure without reducing image quality. This works best on simple PDFs with uncompressed content; already optimized or image-heavy PDFs may not shrink. Incrementally saved PDFs and other unsupported structures are refused.</p>}
      </section> : null}
      <PreviewPanel title="Try to reduce size" summary={selected ? `Original size: ${size(selected.bytes.byteLength)}. Savings depend on the file.` : 'Choose one PDF to compare actual before and after sizes.'}
        actionLabel="Compress PDF" onConfirm={run} onCancel={onExit} disabled={!selected || Boolean(raster && !raster.acceptLoss)}
        disabledReason={!selected ? 'A valid PDF is required.' : 'Confirm the image-only warning to continue.'}/>
    </> : null}
    {phase === 'processing' ? <ProcessingPanel label="Compressing and checking the PDF" progress={progress} onCancel={() => job.current?.cancel()}/> : null}
    {phase === 'result' && result && selected ? <CompressionReview result={result} source={selected.bytes}
      onDownload={download} onReset={reset} onAdjust={returnToSettings} onExit={onExit}/> : null}
    {phase === 'failed' && error ? <FailurePanel error={error} onRetry={returnToSettings} onReset={reset}/> : null}
    {phase === 'cancelled' ? <CancelledPanel onReset={reset} onAdjust={returnToSettings}/> : null}
  </div>
}
