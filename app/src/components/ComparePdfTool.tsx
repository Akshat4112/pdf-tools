import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type Ref } from 'react'
import { sanitizeFileName } from '../security/fileNames'
import { QUOTAS, type ToolError } from '../registry'
import {
  COMPARE_LIMITS, comparePdfFiles, nextChangedPage, releaseCompareCanvas, renderComparePage,
  type Comparison, type PageComparison,
} from '../tools/compareFlow'
import type { PdfjsDocument } from '../engines/pdfjs'
import { usePanelHeading } from './usePanelHeading'
import './ComparePdfTool.css'

const descriptions: Record<PageComparison, string> = {
  same: 'No visible difference detected',
  changed: 'Changed',
  added: 'Added in revised PDF',
  removed: 'Missing from revised PDF',
}

function CompareFileInput({ label, file, onChange, buttonRef }: {
  label: string; file: File | null; onChange(file: File | null): void; buttonRef?: Ref<HTMLButtonElement>
}) {
  const hint = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [dropError, setDropError] = useState('')
  const [dragging, setDragging] = useState(false)
  const choose = (files: FileList | null) => {
    if (!files?.length) return
    if (files.length > 1) { setDropError('Drop one PDF in this area.'); return }
    setDropError('')
    onChange(files[0])
  }
  return <div className={`dropzone compare-pdf-input${dragging ? ' is-active' : ''}`}
    onDragOver={event => { event.preventDefault(); setDragging(true) }}
    onDragLeave={() => setDragging(false)}
    onDrop={event => { event.preventDefault(); setDragging(false); choose(event.dataTransfer.files) }}>
    <button ref={buttonRef} type="button" className="btn-ghost" aria-describedby={hint}
      onClick={() => inputRef.current?.click()}>{label}</button>
    <input ref={inputRef} type="file" accept=".pdf,application/pdf" aria-label={label}
      className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={event => {
        choose(event.currentTarget.files)
        event.currentTarget.value = ''
      }} />
    <p id={hint}>{file ? 'Selected: ' + sanitizeFileName(file.name) : 'Drop a PDF here.'}</p>
    {dropError && <p role="alert">{dropError}</p>}
  </div>
}

function PagePreview({ name, doc, index }: { name: string; doc: PdfjsDocument; index: number }) {
  const holder = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'waiting' | 'ready' | 'failed'>('waiting')
  const exists = index < doc.numPages
  useEffect(() => {
    if (!exists) return
    const node = holder.current
    if (!node) return
    const controller = new AbortController()
    let canvas: HTMLCanvasElement | undefined
    const deadline = setTimeout(() => { controller.abort(); setState('failed') }, QUOTAS.jobTimeoutMs)
    void renderComparePage(doc, index, controller.signal).then(result => {
      if (controller.signal.aborted) { releaseCompareCanvas(result); return }
      canvas = result
      canvas.setAttribute('aria-hidden', 'true')
      node.replaceChildren(canvas)
      setState('ready')
    }).catch(() => {
      if (!controller.signal.aborted) setState('failed')
    }).finally(() => clearTimeout(deadline))
    return () => {
      clearTimeout(deadline)
      controller.abort()
      if (canvas) releaseCompareCanvas(canvas)
      node.replaceChildren()
    }
  }, [doc, exists, index])
  return <figure className="compare-pdf-page">
    <figcaption>{name} · {exists ? 'page ' + (index + 1) : 'no page at this position'}</figcaption>
    {exists && <>
      {state === 'waiting' && <p role="status">Rendering preview…</p>}
      {state === 'failed' && <p role="alert">This page preview could not be displayed.</p>}
      <div ref={holder} role={state === 'ready' ? 'img' : undefined}
        aria-label={state === 'ready' ? `${name}, page ${index + 1} preview` : undefined} />
    </>}
  </figure>
}

function ComparisonResult({ comparison, reset }: { comparison: Comparison; reset(): void }) {
  const heading = usePanelHeading()
  const [index, setIndex] = useState(0)
  const { pages, original, revised } = comparison
  const differenceCount = pages.filter(state => state !== 'same').length
  const previous = nextChangedPage(pages, index, -1), next = nextChangedPage(pages, index, 1)
  const go = (page: number | undefined) => { if (page !== undefined && page >= 0 && page < pages.length) setIndex(page) }
  return <section className="panel" aria-labelledby="compare-pdf-result">
    <h2 className="panel-title" id="compare-pdf-result" ref={heading} tabIndex={-1}>Comparison results</h2>
    <p>{differenceCount} of {pages.length} page positions differ.</p>
    <div className="panel-actions compare-pdf-navigation" role="group" aria-label="Page navigation">
      <button type="button" className="btn-ghost" aria-disabled={index === 0} onClick={() => go(index - 1)}>Previous page</button>
      <button type="button" className="btn-ghost" aria-disabled={index >= pages.length - 1} onClick={() => go(index + 1)}>Next page</button>
      <button type="button" className="btn-ghost" aria-disabled={previous === undefined} onClick={() => go(previous)}>Previous change</button>
      <button type="button" className="btn-ghost" aria-disabled={next === undefined} onClick={() => go(next)}>Next change</button>
      <label>Go to page <select value={index} onChange={event => go(Number(event.target.value))}>
        {pages.map((status, i) => <option value={i} key={i}>{i + 1} · {descriptions[status]}</option>)}
      </select></label>
    </div>
    <p role="status">Page {index + 1} of {pages.length}: {descriptions[pages[index]]}.</p>
    <div className="compare-pdf-grid">
      <PagePreview key={`original-${index}`} doc={original} index={index} name="Original PDF" />
      <PagePreview key={`revised-${index}`} doc={revised} index={index} name="Revised PDF" />
    </div>
    <div className="panel-actions">
      <button type="button" className="btn-ghost" onClick={reset}>Start over</button>
    </div>
  </section>
}

function ComparisonProgress({ progress, cancel }: { progress: { done: number; total: number } | null; cancel(): void }) {
  const heading = usePanelHeading()
  return <section className="panel" aria-labelledby="compare-pdf-progress">
    <h2 id="compare-pdf-progress" ref={heading} tabIndex={-1}>Comparing PDFs</h2>
    <progress aria-label="Comparison progress" max={progress?.total || 1} value={progress?.done} />
    <p>{progress ? `Checked ${progress.done} of ${progress.total} page positions.` : 'Opening and checking the selected files…'}</p>
    <button type="button" className="btn-ghost" onClick={cancel}>Cancel</button>
  </section>
}

const SelectableTextCompareTool = lazy(() => import('./SelectableTextCompareTool'))
const VisualRasterOverlayTool = lazy(() => import('./VisualRasterOverlayTool'))

export default function ComparePdfTool({ onExit }: { onExit(): void }) {
  const [mode, setMode] = useState<'visual'|'text'|'overlay'>('visual')
  const [returned, setReturned] = useState(false)
  const onBack=()=>{setReturned(true);setMode('visual')}
  if(mode==='text')return <Suspense fallback={<p role="status">Opening selectable-text comparison…</p>}><SelectableTextCompareTool onBack={onBack} onExit={onExit}/></Suspense>
  if(mode==='overlay')return <Suspense fallback={<p role="status">Opening image-only visual overlay…</p>}><VisualRasterOverlayTool onBack={onBack} onExit={onExit}/></Suspense>
  return <VisualCompareTool onExit={onExit} onText={()=>setMode('text')} onOverlay={()=>setMode('overlay')} returned={returned}/>
}

function VisualCompareTool({ onExit, onText, onOverlay, returned }: { onExit(): void; onText(): void; onOverlay():void; returned:boolean }) {
  const [original, setOriginal] = useState<File | null>(null)
  const [revised, setRevised] = useState<File | null>(null)
  const [selectionVersion, setSelectionVersion] = useState(0)
  const [running, setRunning] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<Comparison | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const active = useRef<AbortController | null>(null)
  const compareButton = useRef<HTMLButtonElement>(null)

  const originalButton = useRef<HTMLButtonElement>(null)

  // Explicit resets also remount the pickers, clearing their local drop warnings.
  useLayoutEffect(() => { if (selectionVersion > 0 || returned) originalButton.current?.focus() }, [selectionVersion, returned])
  useEffect(() => () => { const task = active.current; active.current = null; task?.abort() }, [])
  const overSize = [original, revised].some(file => file && file.size > COMPARE_LIMITS.maxBytes)

  function cancel() {
    active.current?.abort()
    active.current = null
    setRunning(false)
    setMessage('Comparison cancelled. Your selected files are ready to try again.')
    requestAnimationFrame(() => compareButton.current?.focus())
  }
  function reset() {
    active.current?.abort()
    active.current = null
    setRunning(false)
    setResult(null)
    setOriginal(null)
    setRevised(null)
    setError('')
    setMessage('Selected files and results cleared.')
    setSelectionVersion(version => version + 1)
  }
  function run(event: FormEvent) {
    event.preventDefault()
    if (!original || !revised || overSize || active.current) return
    const controller = new AbortController()
    active.current = controller
    setRunning(true)
    setError('')
    setMessage('')
    setProgress(null)
    const timer = setTimeout(() => {
      if (active.current !== controller) return
      controller.abort()
      active.current = null
      setError('The comparison timed out. Try smaller PDFs.')
      setRunning(false)
      requestAnimationFrame(() => compareButton.current?.focus())
    }, QUOTAS.jobTimeoutMs)
    void comparePdfFiles(original, revised, controller.signal, (done, total) => {
      if (active.current === controller) setProgress({ done, total })
    }).then(next => {
      if (active.current === controller) setResult(next)
    }).catch((failure: ToolError) => {
      if (active.current !== controller) return
      active.current = null
      controller.abort()
      setError(failure.code === 'E-INPUT-02' ? 'Choose two unlocked PDFs. Compare PDFs cannot open password-protected files.' : failure.message)
      requestAnimationFrame(() => compareButton.current?.focus())
      setRunning(false)
    }).finally(() => {
      clearTimeout(timer)
      if (active.current === controller) setRunning(false)
    })
  }
  function changeFile(setFile: (value: File | null) => void, file: File | null) {
    setFile(file)
    setError('')
    setMessage('')
  }

  return <div className="tool-screen">
    <header className="tool-header">
      <h1 className="tool-heading">Compare PDFs</h1>
      <p className="tool-subtitle">Find visible page changes side by side, without uploading or modifying either PDF.</p>
    </header>
    <p className="panel-hint">Pages are matched by position, not content. An inserted, removed or reordered page can shift the comparison. Previews are rendered at limited resolution; fine visual details may be missed. Metadata, hidden content and changes to links or form behavior are not compared.</p>
    {!running && !result && <form className="panel" onSubmit={run}>
      <h2 className="panel-title">Choose two PDFs</h2>
      <p>Up to 25 MiB and 40 pages per file. Use unlocked PDFs.</p>
      <div className="panel-actions"><button className="btn-ghost" type="button" onClick={onText}>Switch to selectable-text comparison (clears selected files)</button><button className="btn-ghost" type="button" onClick={onOverlay}>Create visual overlay (image-only; clears selected files)</button></div>
      <div className="compare-pdf-grid">
        <CompareFileInput key={`original-${selectionVersion}`} buttonRef={originalButton} label="Choose original PDF" file={original} onChange={file => changeFile(setOriginal, file)} />
        <CompareFileInput key={`revised-${selectionVersion}`} label="Choose revised PDF" file={revised} onChange={file => changeFile(setRevised, file)} />
      </div>
      {overSize && <p role="alert">One or both files exceed 25 MiB. Choose smaller PDFs.</p>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <div className="panel-actions">
        <button ref={compareButton} className="btn-primary" type="submit" disabled={!original || !revised || overSize}>Compare PDFs</button>
        {(original || revised) && <button className="btn-ghost" type="button" onClick={reset}>Clear files</button>}
        <button className="btn-ghost" type="button" onClick={onExit}>All tools</button>
      </div>
    </form>}
    {running && <ComparisonProgress progress={progress} cancel={cancel} />}
    {!running && result && <ComparisonResult comparison={result} reset={reset} />}
  </div>
}
