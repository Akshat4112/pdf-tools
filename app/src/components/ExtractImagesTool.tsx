import { SITE_BASE } from '../lib/siteConfig.ts'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import { CancelledPanel, FailurePanel, PreviewPanel, ProcessingPanel, ResultPanel } from './ToolScreens'
import { phaseFromJobState } from './screenPhase'
import { FileSession } from '../session/fileSession'
import { startEmbeddedImageExtraction, type EmbeddedImagesOutcome, type EmbeddedImageInput } from '../tools/embeddedImagesFlow'
import type { Job, JobProgress, JobState } from '../jobs/orchestrator'
import type { VerifiedOutput } from '../outputs/verify'
import type { ToolError } from '../registry'

const reasons = {
  masked: 'Image has a mask',
  colorspace: 'Unsupported color space',
  external: 'External image data',
  filter: 'Unsupported PDF image filter',
  'decode-override': 'PDF overrides how the image is decoded',
  'invalid-jpeg': 'Unreadable or inconsistent JPEG',
  'image-limit': 'Image exceeds the size limit',
} as const

export default function ExtractImagesTool({ onExit }: { onExit(): void }) {
  const [mixed, setMixed] = useState(false)
  const [reviewed, setReviewed] = useState(false)
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [state, setState] = useState<JobState | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [result, setResult] = useState<EmbeddedImagesOutcome | null>(null)
  const [failure, setFailure] = useState<ToolError | null>(null)
  const [session] = useState(() => new FileSession())
  const job = useRef<Job<EmbeddedImageInput, EmbeddedImagesOutcome> | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const mixedActive = useRef(false)
  const mixedConsent = useRef(false)
  const selected = files.find(file => !file.error)
  const phase = phaseFromJobState(state)

  useEffect(() => {
    const dispose = () => { mixedConsent.current = false; job.current = null; session.resetSession() }
    const clearMixed = () => {
      if (!mixedActive.current) return
      mixedActive.current = false
      dispose()
      for (const input of root.current?.querySelectorAll<HTMLInputElement>('input[type=file]') ?? []) input.value = ''
      // Reset before the browser may snapshot a persisted history entry. Also
      // invalidate a pending picker read by replacing its source selection.
      flushSync(() => {
        setMixed(false); setReviewed(false); setFiles([]); setState(null); setResult(null)
        setFailure(null); setProgress({ fraction: 0 })
      })
    }
    const shown = (event: PageTransitionEvent) => { if (event.persisted) clearMixed() }
    window.addEventListener('pagehide', clearMixed)
    window.addEventListener('pageshow', shown)
    return () => { window.removeEventListener('pagehide', clearMixed); window.removeEventListener('pageshow', shown); dispose() }
  }, [session])
  function adjust() {
    mixedConsent.current = false; job.current = null; session.resetSession()
    setReviewed(false); setState(null); setResult(null); setFailure(null); setProgress({ fraction: 0 })
  }
  function changeFiles(next: WorkspaceFile[]) {
    adjust(); setFiles(next)
  }
  const reset = () => { mixedActive.current = false; setMixed(false); changeFiles([]) }
  function selectMixed(value: boolean) { adjust(); mixedActive.current = value; setMixed(value) }
  function reviewMixed(value: boolean) {
    mixedConsent.current = value
    if (!value) session.resetSession() // revoke already created download URLs and stored copies immediately
    setReviewed(value)
  }
  function run() {
    if (!selected) return
    adjust()
    const next = startEmbeddedImageExtraction({ displayName: selected.displayName, bytes: selected.bytes, mode: mixed ? 'mixed' : 'jpeg' }, {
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
    if (!output.verified || (mixed && (!mixedActive.current || !mixedConsent.current))) return
    const file = session.listOutputs().find(item => item.name === output.name) ?? session.addOutput(output.name, output.mimeType, output.bytes)
    const link = document.createElement('a')
    link.href = session.objectUrlFor(file.id); link.download = file.name
    if (!mixed) { link.click(); return }
    link.style.display = 'none'; document.body.append(link)
    try { link.click() } finally { link.remove() }
  }

  return <div ref={root} className="tool-screen">
    <header className="tool-header">
      <h1 className="tool-heading">Extract Original Images</h1>
      <p className="tool-subtitle">{mixed ? 'Save original supported JPEGs and newly encoded PNGs from eligible embedded image samples.' : 'Save supported JPEG files already embedded in a PDF without resizing or re-encoding them.'}</p>
    </header>
    <p className="panel-hint">{mixed ? 'Mixed mode adds newly encoded PNGs from plain, unmasked single-filter 8-bit RGB or grayscale Flate image samples. These are decoded pixels, not original PNG bytes or a page render. Masks, CMYK, predictors, overrides and other filters are not supported.' : 'Only unmasked 8-bit RGB and grayscale JPEG image objects are supported. This does not render page appearance.'}</p>
    <div className="panel-actions"><a className="btn-ghost" href={SITE_BASE + "pdf-to-jpg/"}>Render pages with PDF to JPG</a></div>
    <p className="panel-hint">Original image metadata and content may be present even if an image was clipped or not displayed on the PDF page. Review any files before sharing.</p>
    {phase === 'configure' ? <>
      <FileSelection expected="pdf" multiple={false} files={files} onChange={changeFiles}/>
      <section className="panel" aria-label="Image extraction mode">
        <label><input type="checkbox" checked={mixed} onChange={event => selectMixed(event.target.checked)}/> Include decoded PNG image samples (optional)</label>
        <p className="panel-hint">Default: original JPEG bytes only. Mixed: original JPEGs plus eligible decoded PNG samples. Images outside page or form resources, such as inline or annotation images, are not scanned.</p>
      </section>
      <PreviewPanel title="Choose one PDF" summary={mixed ? 'Up to 50 MiB and 300 PDF pages. Mixed mode: at most 64 unique image objects, 16 MiB combined encoded image data, 16 MiB attempted PNG scanlines, 12 MiB retained PNGs and a complete 16 MiB ZIP. Exceeding a limit stops the whole run.' : 'Up to 50 MiB and 300 PDF pages. At most 300 image objects checked and 25 MiB of original images exported.'}
        actionLabel="Extract images" onConfirm={run} onCancel={onExit} disabled={!selected} disabledReason="Choose a valid PDF to continue."/>
    </> : null}
    {phase === 'processing' ? <ProcessingPanel label={mixed ? "Checking embedded JPEG and PNG candidates" : "Checking embedded JPEGs"} progress={progress} onCancel={() => job.current?.cancel()}/> : null}
    {phase === 'result' && result ? <>
      <section className="panel" aria-label="Extraction summary" role="status">
        <h2 className="panel-title">{mixed ? (result.images.length ? 'Supported embedded images found' : 'No supported embedded images found') : (result.images.length ? 'Original JPEG images found' : 'No supported embedded JPEGs found')}</h2>
        <p>{mixed ? `${result.images.filter(image => image.mimeType === 'image/jpeg').length} original JPEGs and ${result.images.filter(image => image.mimeType === 'image/png').length} decoded PNGs available for review.` : `${result.images.length} original JPEGs available for download.`} {result.imageObjects - result.images.length} image objects skipped. Repeated references to the same image object are counted once.</p>
        {!!Object.keys(result.skipped).length && <ul>
          {(Object.keys(result.skipped) as (keyof typeof reasons)[]).map(key => <li key={key}>{reasons[key]}: {result.skipped[key]}</li>)}
        </ul>}
        {mixed && result.skippedFlate && !!Object.keys(result.skippedFlate).length && <ul>
          {result.skippedFlate.unsupported ? <li>Unsupported PNG candidate (mask, color space, filter parameters or extra dictionary features): {result.skippedFlate.unsupported}</li> : null}
          {result.skippedFlate.invalid ? <li>Unreadable or inconsistent PNG candidate: {result.skippedFlate.invalid}</li> : null}
          {result.skippedFlate.unavailable ? <li>PNG decoding unavailable in this browser: {result.skippedFlate.unavailable}</li> : null}
        </ul>}
        {!result.zip && <p>No download was generated. Images outside page or form resources, such as inline or annotation images, are not scanned.</p>}
        {!result.zip && <button className="btn-ghost" type="button" onClick={reset}>Start over</button>}
      </section>
      {mixed && result.zip && <section className="panel" aria-label="Mixed image review">
        <h2 className="panel-title">Review the image list before download</h2>
        <p>Original JPEGs keep their stored bytes and metadata. Decoded PNGs contain sample pixels only, not the page appearance. Images may include unseen or clipped content; this is not redaction.</p>
        <ul>{result.images.map(image => <li key={image.name}>{image.name} — {image.mimeType === 'image/png' ? 'Decoded PNG' : 'Original JPEG'} · {image.actualBytes.toLocaleString('en-US')} bytes</li>)}</ul>
        <label><input type="checkbox" checked={reviewed} onChange={event => reviewMixed(event.target.checked)}/> I reviewed the list and understand the output and privacy limits.</label>
        {!reviewed && <div className="panel-actions"><button className="btn-ghost" type="button" onClick={adjust}>Run again</button><button className="btn-ghost" type="button" onClick={reset}>Start over</button></div>}
      </section>}
      {result.zip && (!mixed || reviewed) && <ResultPanel outputs={[result.zip, ...result.images]} onDownload={download} onRetry={adjust} retryLabel="Run again" onReset={reset} onContinue={onExit}/>}
    </> : null}
    {phase === 'failed' && failure ? <FailurePanel error={failure} onRetry={adjust} onReset={reset}/> : null}
    {phase === 'cancelled' ? <CancelledPanel onReset={reset} onAdjust={adjust}/> : null}
  </div>
}
