import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { openDocument, type PdfjsDocument, type PdfjsPage } from '../engines/pdfjs'
import type { JobProgress, JobState } from '../jobs/orchestrator'
import type { VerifiedOutput } from '../outputs/verify'
import type { ToolError } from '../registry'
import { FileSession } from '../session/fileSession'
import { inspectPrintSource, startPrintLayout } from '../tools/printLayoutFlow'
import { planPrintSheets, rotatePrintSide, type Placement, type PrintOptions, type PrintPage, type PrintPlan } from '../tools/printLayoutPlan'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import { phaseFromJobState } from './screenPhase'
import { CancelledPanel, FailurePanel, PreviewPanel, ProcessingPanel, ResultPanel } from './ToolScreens'

const PREVIEW_STYLE = `.print-sheet {
  position: relative;
  inline-size: min(100%, 28rem);
  margin: 0.75rem auto;
  box-shadow: 0 0 0 1px #7f8c9b;
  background: #fff;
}
.print-slot {
  position: absolute;
  display: grid;
  place-items: center;
  box-shadow: inset 0 0 0 1px #7f8c9b;
  background: #e8eff7;
  color: #172a43;
  overflow: hidden;
}
.print-slot canvas {
  display: none;
  inline-size: 100%;
  block-size: 100%;
  position: absolute;
  inset: 0;
}
.print-slot canvas[data-ready] { display: block; }`

const DEFAULT: PrintOptions = { perSheet: 2, paper: 'a4', landscape: false, margin: 24 }

function SheetPreview({ bytes, plan, index, flipped }: { bytes: Uint8Array; plan: PrintPlan; index: number; flipped: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [message, setMessage] = useState('Rendering page previews…')
  const backSide = Boolean(plan.booklet && index % 2)
  const slots = useMemo(() => flipped && backSide && plan.booklet?.flip === 'long'
    ? rotatePrintSide(plan.sheets[index],plan.width,plan.height) : plan.sheets[index], [flipped,backSide,plan,index])
  useEffect(() => {
    const controller = new AbortController()
    const canvases = box.current?.querySelectorAll('canvas')
    if (!canvases) return
    let doc: PdfjsDocument | undefined, task: ReturnType<PdfjsPage['render']> | undefined
    void (async () => {
      try {
        doc = await openDocument(bytes, { strict: true, signal: controller.signal, maxCanvasBytes: 4_000_000 })
        for (const [i, slot] of slots.entries()) {
          if (controller.signal.aborted) return
          if (slot.page === null) continue // padding has no source page
          const page = await doc.getPage(slot.page), canvas = canvases[i]
          try {
            if (controller.signal.aborted) return
            const base = page.getViewport({ scale: 1 })
            const viewport = page.getViewport({ scale: Math.min(256 / base.width, 320 / base.height) })
            canvas.width = Math.max(1, Math.ceil(viewport.width)); canvas.height = Math.max(1, Math.ceil(viewport.height))
            const context = canvas.getContext('2d')
            if (!context) throw Error('Canvas unavailable')
            task = page.render({ canvas, canvasContext: context, viewport, background: '#ffffff' })
            await task.promise
            if (!controller.signal.aborted) canvas.dataset.ready = 'true'
          } finally { page.cleanup() }
        }
        if (!controller.signal.aborted) setMessage('Preview ready')
      } catch {
        if (!controller.signal.aborted) setMessage('Could not render one or more thumbnails. The page layout is shown; check the downloaded copy before printing.')
      } finally { await doc?.destroy().catch(() => {}) }
    })()
    return () => {
      task?.cancel?.(); controller.abort()
      for (const canvas of canvases) { canvas.width = 0; canvas.height = 0; delete canvas.dataset.ready }
    }
  }, [bytes, slots])
  const pct = (n: number, dim: number) => `${100 * n / dim}%`
  const placement = ({x, y, width, height}: Placement) => ({
    left: pct(x, plan.width), top: pct(plan.height - y - height, plan.height),
    width: pct(width, plan.width), height: pct(height, plan.height),
  })
  return <>
    <style>{PREVIEW_STYLE}</style>
    {plan.booklet ? <p className="panel-hint">Sheet {Math.floor(index/2)+1} of {plan.booklet.physicalSheets}, {backSide ? 'back' : 'front'} · {flipped && backSide ? 'view after turning the sheet' : 'PDF output orientation'}. Left: {slots[0].page ?? 'blank padding'}, right: {slots[1].page ?? 'blank padding'}.{backSide && plan.booklet.flip === 'long' && !flipped ? ' Back side is rotated 180° for long-edge printing.' : ''}</p> : <p className="panel-hint">Sheet {index + 1} of {plan.sheets.length}: source {slots.length === 1 ? 'page' : 'pages'} {slots.map(slot => slot.page).join(', ')}.</p>}
    <div ref={box} className="print-sheet" aria-hidden="true" style={{ aspectRatio: plan.width / plan.height }}>
      {slots.map((slot,i) => <div key={i} className="print-slot" data-source-page={slot.page ?? 'blank'} data-print-rotation={slot.rotation ?? 0} style={placement(slot)}>
        <span>{slot.page ?? 'Blank padding'}</span><canvas width={0} height={0} style={slot.rotation ? {transform:'rotate(180deg)'} : undefined}/>
      </div>)}
    </div>
    <p className="panel-hint" role="status">{message}</p>
  </>
}

const PosterPrintTool = lazy(() => import('./PosterPrintTool'))

export default function PrintTool({ onExit }: { onExit(): void }) {
  const [poster, setPoster] = useState(false), [returned, setReturned] = useState(false)
  return poster ? <Suspense fallback={<p role="status">Opening poster tiling…</p>}><PosterPrintTool onBack={() => {setReturned(true);setPoster(false)}} onExit={onExit}/></Suspense> : <SheetPrintTool onExit={onExit} onPoster={() => setPoster(true)} returned={returned}/>
}

function SheetPrintTool({ onExit, onPoster, returned }: { onExit(): void; onPoster(): void; returned:boolean }) {
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [source, setSource] = useState<{ id: number; pages?: PrintPage[]; error?: ToolError } | null>(null)
  const [options, setOptions] = useState<PrintOptions>(DEFAULT)
  const [sheet, setSheet] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [state, setState] = useState<JobState | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [result, setResult] = useState<VerifiedOutput | null>(null)
  const [failure, setFailure] = useState<ToolError | null>(null)
  const [session] = useState(() => new FileSession())
  const job = useRef<ReturnType<typeof startPrintLayout> | null>(null)
  const selected = files.find(item => !item.error)
  const current = selected && selected.id === source?.id ? source : null
  const pages = current?.pages
  const phase = phaseFromJobState(state)
  const pickerRef = useRef<HTMLButtonElement>(null)
  const settingsRef = useRef<HTMLSelectElement>(null)
  const returnFocus = useRef<'picker' | 'settings' | null>(null)

  // Only restore focus after the user returns from a job outcome.
  useLayoutEffect(() => {
    const target = returnFocus.current
    if (phase !== 'configure' || (!target && !returned)) return
    returnFocus.current = null
    if (target === 'settings' && settingsRef.current) settingsRef.current.focus()
    else pickerRef.current?.focus()
  }, [phase,returned])

  useEffect(() => () => { job.current = null; session.resetSession() }, [session])
  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    void inspectPrintSource(selected, controller.signal).then(pages => {
      if (!controller.signal.aborted) setSource({ id: selected.id, pages })
    }).catch((error: ToolError) => {
      if (!controller.signal.aborted) setSource({ id: selected.id, error })
    })
    return () => controller.abort()
  }, [selected])

  const { plan, invalid } = useMemo((): {plan?: PrintPlan; invalid?: string} => {
    if (!pages) return {}
    try { return { plan: planPrintSheets(pages, options) } }
    catch (error) { return { invalid: (error as Error).message } }
  }, [pages, options])
  const index = Math.min(sheet, Math.max(0, (plan?.sheets.length ?? 1) - 1))
  function update(patch: Partial<PrintOptions>) {
    setOptions(previous => ({ ...previous, ...patch }))
  }
  function adjust() {
    job.current = null; session.resetSession()
    setState(null); setProgress({ fraction: 0 }); setResult(null); setFailure(null)
  }
  function changeFiles(next: WorkspaceFile[]) {
    adjust(); setFiles(next); setSource(null); setSheet(0); setFlipped(false)
    if (!next.length) setOptions(DEFAULT)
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
    if (!selected || !plan) return
    adjust()
    const next = startPrintLayout({ file: selected, options }, {
      onProgress: value => { if (next === job.current) setProgress(value) },
      onState: value => { if (next === job.current) setState(value) },
    })
    job.current = next; session.jobs.track(next); setState(next.state)
    void next.completion.then(() => {
      if (next !== job.current) return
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
      <h1 className="tool-heading">Pages per Sheet</h1>
      <p className="tool-subtitle">Place two or four pages on each printable sheet, or arrange a duplex booklet. Your file stays in this browser.</p>
    </header>
    <p className="panel-hint">For static PDFs only. Files with forms, annotations (including links), layers, page-level transparency groups, or detected digital signatures are not supported. Bookmarks and document metadata are not copied. The visible page clipping is for layout only: underlying content can remain embedded. Do not use this tool as redaction or confidential content isolation.</p>
    {phase === 'configure' ? <>
      <button className="btn-ghost" type="button" onClick={onPoster}>Switch to poster tiling (clears selected PDF)</button>
      <FileSelection expected="pdf" multiple={false} files={files} onChange={changeFiles} pickerButtonRef={pickerRef}/>
      {selected && !current ? <p role="status">Reading PDF pages…</p> : null}
      {current?.error ? <p role="alert">{current.error.message}</p> : null}
      {selected && pages ? <section className="panel" aria-label="Print layout settings">
        <h2 className="panel-title">Set the print layout</h2>
        <div className="overlay-settings">
          <label>Pages per sheet <select ref={settingsRef} value={options.booklet ? 'booklet' : options.perSheet} onChange={event => {
            update(event.target.value === 'booklet' ? {perSheet:2,booklet:{binding:'left',flip:'short'}} : {perSheet:event.target.value === '4' ? 4 : 2,booklet:undefined}); setSheet(0); setFlipped(false)
          }}>
            <option value="2">2 pages</option><option value="4">4 pages</option><option value="booklet">Duplex booklet (2 pages per side)</option>
          </select></label>
          <label>Paper size <select value={options.paper} onChange={event => update({paper: event.target.value === 'letter' ? 'letter' : 'a4'})}>
            <option value="a4">A4</option><option value="letter">US Letter</option>
          </select></label>
          <label>Orientation <select disabled={Boolean(options.booklet)} value={options.booklet || options.landscape ? 'landscape' : 'portrait'} onChange={event => update({landscape: event.target.value === 'landscape'})}>
            <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
          </select></label>
          {options.booklet ? <>
            <label>Booklet binding <select value={options.booklet.binding} onChange={event => { update({booklet:{...options.booklet!,binding:event.target.value === 'right' ? 'right' : 'left'}}); setFlipped(false) }}><option value="left">Left binding</option><option value="right">Right binding</option></select></label>
            <label>Duplex flip edge <select value={options.booklet.flip} onChange={event => { update({booklet:{...options.booklet!,flip:event.target.value === 'long' ? 'long' : 'short'}}); setFlipped(false) }}><option value="short">Short edge (recommended)</option><option value="long">Long edge (rotate backs)</option></select></label>
          </> : null}
          <label>Outer margin (pt) <input type="number" step="any" min={0} max={144}
            value={Number.isNaN(options.margin) ? '' : options.margin} onChange={event => update({margin: event.target.valueAsNumber})}/></label>
        </div>
        {invalid ? <p role="alert">{invalid}</p> : null}
        {options.booklet ? <><p className="panel-hint">Pages are arranged in folding order, with blank pages added to a multiple of four. Left binding places page 1 in the right slot of the outer front; right binding mirrors the page pairs. Every PDF page is one side of a landscape sheet. Fold and nest sheets from outermost to innermost.</p>
          <p className="panel-hint">Print the downloaded PDF at actual size, in landscape, one PDF page per printed side, double-sided with <strong>{options.booklet.flip}-edge flip</strong>. Do not choose booklet or multiple-pages-per-sheet again in your print dialog. Disable automatic rotation or blank-page skipping. Printer behavior varies: test one sheet first. The app cannot set your printer's options or test physical printing.</p></> : <p className="panel-hint">Pages keep their proportions and read left to right, then top to bottom. A 12 pt gap separates slots. This is not a booklet layout.</p>}
        {plan ? <>
          <div className="overlay-settings"><label>Preview sheet <select value={index} onChange={event => {setSheet(Number(event.target.value)); setFlipped(false)}}>
            {plan.sheets.map((_, i) => <option key={i} value={i}>{plan.booklet ? `Sheet ${Math.floor(i/2)+1} · ${i%2 ? 'back' : 'front'}` : `Sheet ${i+1}`}</option>)}
          </select></label></div>
          {plan.booklet && index%2 === 1 ? <label><input type="checkbox" checked={flipped} onChange={event => setFlipped(event.target.checked)}/> Preview after turning the sheet</label> : null}
          <SheetPreview key={`${selected.id}:${index}:${JSON.stringify(options)}:${flipped}`} bytes={selected.bytes} plan={plan} index={index} flipped={flipped}/>
        </> : null}
      </section> : null}
      <PreviewPanel title="Create a printable copy" summary={plan ? plan.booklet ? `${pages?.length} source pages, ${plan.booklet.paddedPages-(pages?.length ?? 0)} padding pages, ${plan.booklet.physicalSheets} physical sheets (${plan.sheets.length} PDF sides).` : `${pages?.length} source pages on ${plan.sheets.length} printable sheets.` : 'Choose a PDF and valid print layout options.'}
        actionLabel="Create printable PDF" onConfirm={run} onCancel={onExit} disabled={!plan} disabledReason="A PDF and valid print settings are required."/>
    </> : null}
    {phase === 'processing' ? <ProcessingPanel label="Arranging and verifying sheets" progress={progress} onCancel={() => job.current?.cancel()}/> : null}
    {phase === 'result' && result ? <ResultPanel outputs={[result]} onDownload={download} onRetry={returnToSettings} retryLabel="Adjust settings" onReset={reset} onContinue={onExit}/> : null}
    {phase === 'failed' && failure ? <FailurePanel error={failure} onRetry={returnToSettings} onReset={reset}/> : null}
    {phase === 'cancelled' ? <CancelledPanel onReset={reset} onAdjust={returnToSettings}/> : null}
  </div>
}
