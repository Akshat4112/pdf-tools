import { SITE_BASE } from '../lib/siteConfig.ts'
import { useEffect, useRef, useState } from 'react'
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
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [state, setState] = useState<JobState | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [result, setResult] = useState<EmbeddedImagesOutcome | null>(null)
  const [failure, setFailure] = useState<ToolError | null>(null)
  const [session] = useState(() => new FileSession())
  const job = useRef<Job<EmbeddedImageInput, EmbeddedImagesOutcome> | null>(null)
  const selected = files.find(file => !file.error)
  const phase = phaseFromJobState(state)

  useEffect(() => () => { job.current = null; session.resetSession() }, [session])
  function adjust() {
    job.current = null; session.resetSession()
    setState(null); setResult(null); setFailure(null); setProgress({ fraction: 0 })
  }
  function changeFiles(next: WorkspaceFile[]) {
    adjust(); setFiles(next)
  }
  const reset = () => changeFiles([])
  function run() {
    if (!selected) return
    adjust()
    const next = startEmbeddedImageExtraction({ displayName: selected.displayName, bytes: selected.bytes }, {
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
      <h1 className="tool-heading">Extract Original Images</h1>
      <p className="tool-subtitle">Save supported JPEG files already embedded in a PDF without resizing or re-encoding them.</p>
    </header>
    <p className="panel-hint">Only unmasked 8-bit RGB and grayscale JPEG image objects are supported. This does not render page appearance.</p>
    <div className="panel-actions"><a className="btn-ghost" href={SITE_BASE + "pdf-to-jpg/"}>Render pages with PDF to JPG</a></div>
    <p className="panel-hint">Original image metadata and content may be present even if an image was clipped or not displayed on the PDF page. Review any files before sharing.</p>
    {phase === 'configure' ? <>
      <FileSelection expected="pdf" multiple={false} files={files} onChange={changeFiles}/>
      <PreviewPanel title="Choose one PDF" summary="Up to 50 MiB and 300 PDF pages. At most 300 image objects checked and 25 MiB of original images exported."
        actionLabel="Extract images" onConfirm={run} onCancel={onExit} disabled={!selected} disabledReason="Choose a valid PDF to continue."/>
    </> : null}
    {phase === 'processing' ? <ProcessingPanel label="Checking embedded JPEGs" progress={progress} onCancel={() => job.current?.cancel()}/> : null}
    {phase === 'result' && result ? <>
      <section className="panel" aria-label="Extraction summary" role="status">
        <h2 className="panel-title">{result.images.length ? 'Original JPEG images found' : 'No supported embedded JPEGs found'}</h2>
        <p>{result.images.length} original JPEGs available for download. {result.imageObjects - result.images.length} image objects skipped. Repeated references to the same image object are counted once.</p>
        {!!Object.keys(result.skipped).length && <ul>
          {(Object.keys(result.skipped) as (keyof typeof reasons)[]).map(key => <li key={key}>{reasons[key]}: {result.skipped[key]}</li>)}
        </ul>}
        {!result.zip && <p>No download was generated. Images outside page or form resources, such as inline or annotation images, are not scanned.</p>}
        {!result.zip && <button className="btn-ghost" type="button" onClick={reset}>Start over</button>}
      </section>
      {result.zip && <ResultPanel outputs={[result.zip, ...result.images]} onDownload={download} onRetry={adjust} retryLabel="Run again" onReset={reset} onContinue={onExit}/>}
    </> : null}
    {phase === 'failed' && failure ? <FailurePanel error={failure} onRetry={adjust} onReset={reset}/> : null}
    {phase === 'cancelled' ? <CancelledPanel onReset={reset} onAdjust={adjust}/> : null}
  </div>
}
