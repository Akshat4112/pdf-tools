import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { OVERLAY_SUPPORTED_CODEPOINTS } from '../assets/overlayCoverage'
import { fillAcroForm, inspectAcroForm, type AcroFormEdit, type AcroFormField } from '../engines/acroform'
import { openDocument, type PdfjsDocument, type PdfjsPage } from '../engines/pdfjs'
import { CancelledError, runJob, type Job, type JobProgress, type JobState } from '../jobs/orchestrator'
import type { VerifiedOutput } from '../outputs/verify'
import { QUOTAS, toolError, type ToolError } from '../registry'
import { FileSession } from '../session/fileSession'
import { previewWidgets, type FormViewport, type FormWidget } from '../tools/formPreviewGeometry'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import { phaseFromJobState } from './screenPhase'
import { CancelledPanel, FailurePanel, PreviewPanel, ProcessingPanel, ResultPanel } from './ToolScreens'
import { FormDataExchange } from './FormDataExchange'
import './FillFormsTool.css'

type Supported = Exclude<AcroFormField, { kind: 'unsupported' }>
type FieldValue = Supported['value']
type FormMode = 'interactive' | 'flattened'
type OutputMode = FormMode | 'markup'
type PreviewPage = PdfjsPage & {
  getViewport(options: { scale: number }): FormViewport
  getAnnotations(options: { intent: 'display' }): Promise<Parameters<typeof previewWidgets>[0]>
}
const supported = new Set<number>(OVERLAY_SUPPORTED_CODEPOINTS)

type SupportedSource = { fields: AcroFormField[]; markupOnly?: never } | { fields?: never; markupOnly: true }
type InspectedSource = { id: number } & (SupportedSource | { fields?: never; markupOnly?: never; error: string })
type Replacement = { file: WorkspaceFile; inspection: SupportedSource }

async function inspectInput(file: WorkspaceFile): Promise<SupportedSource> {
  try {
    return { fields: await inspectAcroForm(file) }
  } catch (error) {
    // Don't present a malformed AcroForm as an annotation-only PDF.
    if ((error as ToolError)?.code !== 'E-CONFIG-01') throw error
    const { hasStandaloneMarkup } = await import('../engines/flattenAcroForm')
    if (await hasStandaloneMarkup(file)) return { markupOnly: true }
    throw error
  }
}

function supportsForm(fields: AcroFormField[]) {
  return fields.some(field => !field.readOnly && field.kind !== 'unsupported') ||
    (fields.length > 0 && fields.every(field => field.kind !== 'unsupported'))
}

function inspectionError(error: ToolError) {
  return error?.code?.startsWith('E-')
    ? error.message : 'This PDF could not be inspected. Choose a different copy.'
}

function ReplaceConfirmation({ filename, onKeep, onReplace }: {
  filename: string
  onKeep(): void
  onReplace(): void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const keep = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    keep.current?.focus()
    return () => { if (element?.open) element.close() }
  }, [])

  function dismiss(action: () => void) {
    dialog.current?.close()
    action()
  }
  return <dialog ref={dialog} className="panel forms-replace-dialog" aria-labelledby="form-replace-title" aria-describedby="form-replace-details"
    onCancel={event => { event.preventDefault(); dismiss(onKeep) }}>
    <h2 className="panel-title" id="form-replace-title">Replace this form?</h2>
    <p id="form-replace-details">Opening {filename} will discard your unsaved changes.</p>
    <div className="panel-actions">
      <button ref={keep} type="button" className="btn-ghost" onClick={() => dismiss(onKeep)}>Keep editing</button>
      <button type="button" className="btn-primary" onClick={() => dismiss(onReplace)}>Discard changes and replace</button>
    </div>
  </dialog>
}

function displayLabel(raw: string) {
  return raw.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 180) || 'Unnamed field'
}

function FormPagePreview({ file, number, fields, onSelect, onPages, onSettled, focused }: {
  file: WorkspaceFile
  number: number
  fields: ReadonlyMap<string, Supported>
  onSelect(name: string): void
  onPages(count: number): void
  onSettled(pending: boolean): void
  focused: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [widgets, setWidgets] = useState<FormWidget[]>([])
  const [status, setStatus] = useState('Rendering page…')
  useEffect(() => {
    const abort = new AbortController(), target = canvas.current
    let doc: PdfjsDocument | undefined, page: PreviewPage | undefined
    let render: ReturnType<PdfjsPage['render']> | undefined
    let disposed = false
    const fallback = 'Could not preview this page. You can still use the field list.'
    const timeout = setTimeout(() => {
      render?.cancel?.()
      abort.abort()
      if (!disposed) { setStatus(fallback); onSettled(false) }
    }, 12_000)
    void (async () => {
      try {
        doc = await openDocument(file.bytes, { strict: true, signal: abort.signal, quiet: true, maxCanvasBytes: 8_000_000 })
        if (abort.signal.aborted || !target) return
        onPages(doc.numPages)
        page = await doc.getPage(number) as PreviewPage
        if (abort.signal.aborted) return
        const base = page.getViewport({ scale: 1 })
        if (!(base.width > 0) || !(base.height > 0) || !Number.isFinite(base.width + base.height)) throw Error('Invalid viewport')
        const view = page.getViewport({ scale: Math.min(640 / base.width, 760 / base.height) }) as FormViewport
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        target.width = Math.max(1, Math.round(view.width * dpr))
        target.height = Math.max(1, Math.round(view.height * dpr))
        target.style.width = `${view.width}px`
        const context = target.getContext('2d')
        if (!context) throw Error('Canvas unavailable')
        // Render original appearances onto a canvas, not into DOM annotation layers.
        // Widget targets below expose no document-supplied action or links.
        render = page.render({ canvas: target, canvasContext: context, viewport: view,
          transform: [target.width / view.width, 0, 0, target.height / view.height, 0, 0], background: '#ffffff' })
        const [annotations] = await Promise.all([page.getAnnotations({ intent: 'display' }), render.promise])
        if (abort.signal.aborted) return
        setWidgets(previewWidgets(annotations, view))
        setStatus('Page preview ready.')
      } catch {
        if (!abort.signal.aborted) setStatus(fallback)
      } finally {
        page?.cleanup()
        try { await doc?.destroy() } catch { /* The preview is optional. */ }
        clearTimeout(timeout)
        if (!disposed) onSettled(false)
      }
    })()
    return () => { disposed = true; clearTimeout(timeout); render?.cancel?.(); abort.abort(); if (target) { target.width = 0; target.height = 0 } }
  }, [file, number, onPages, onSettled])
  return <>
    <div className="forms-preview-frame">
      <canvas ref={canvas} role="img" aria-label={`Original PDF page ${number}`}/>
      {widgets.filter(widget => fields.has(widget.name)).map(widget => {
        const name = displayLabel(widget.name)
        return <button key={widget.id} type="button" className="forms-widget-target" tabIndex={-1}
          data-selected={focused === widget.name} aria-label={`Edit ${name} from preview`}
          title={widget.tooltip ? displayLabel(widget.tooltip) : name}
          style={{ left: `${widget.left * 100}%`, top: `${widget.top * 100}%`,
            width: `${widget.width * 100}%`, height: `${widget.height * 100}%` }}
          onClick={() => onSelect(widget.name)} />
      })}
    </div>
    <p role="status" className="panel-hint">{status}</p>
  </>
}

function validationMessage(field: Supported, value: FieldValue) {
  if (field.kind !== 'text' || typeof value !== 'string' || value === field.value) return ''
  if (value.length > field.maxLength) return `Use at most ${field.maxLength} characters for this field.`
  if ([...value].some(char => !supported.has(char.codePointAt(0)!))) return 'Remove characters not supported by the form font.'
  return ''
}

const AuthorFormTool = lazy(() => import('./AuthorFormTool'))

export default function FillFormsTool({ onExit }: { onExit(): void }) {
  const [author, setAuthor] = useState(false)
  return author ? <Suspense fallback={<p role="status">Opening form authoring…</p>}><AuthorFormTool onBack={()=>setAuthor(false)} onExit={onExit}/></Suspense> : <ExistingFillFormsTool onExit={onExit} onAuthor={()=>setAuthor(true)}/>
}

function ExistingFillFormsTool({ onExit, onAuthor }: { onExit(): void; onAuthor(): void }) {
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const selected = files.find(file => !file.error)
  const [source, setSource] = useState<InspectedSource>()
  const [replacement, setReplacement] = useState<Replacement>()
  const [checkingReplacement, setCheckingReplacement] = useState(false)
  const [replacementError, setReplacementError] = useState('')
  const replacementGeneration = useRef(0)
  const dirty = useRef(false)
  const picker = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef<'field' | 'picker' | null>(null)
  const [mode, setMode] = useState<FormMode>('interactive')
  const [values, setValues] = useState(new Map<string, FieldValue>())
  const [focused, setFocused] = useState('')
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(0)
  const [previewPending, setPreviewPending] = useState(true)
  const [jobState, setJobState] = useState<JobState | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [result, setResult] = useState<VerifiedOutput>()
  const [failure, setFailure] = useState<ToolError>()
  const [session] = useState(() => new FileSession())
  const job = useRef<Job<{ file: WorkspaceFile; edits: AcroFormEdit[]; mode: OutputMode }, VerifiedOutput> | null>(null)
  const panel = useRef<HTMLElement>(null)

  useEffect(() => () => { replacementGeneration.current++; job.current = null; session.resetSession() }, [session])
  function adjust() {
    job.current = null
    session.resetSession()
    setPreviewPending(true); setJobState(null); setResult(undefined); setFailure(undefined); setProgress({ fraction: 0 })
  }
  function clearReplacement() {
    replacementGeneration.current++
    setCheckingReplacement(false); setReplacementError(''); setReplacement(undefined)
  }
  function changeFiles(next: WorkspaceFile[], validated?: SupportedSource) {
    clearReplacement(); adjust(); setFiles(next); setSource(validated ? { id: next[0].id, ...validated } : undefined)
    setValues(new Map()); setPage(1); setPages(0); setFocused(''); setMode('interactive')
  }
  const reset = () => changeFiles([])
  const inspectedId = source?.id
  useEffect(() => {
    if (!selected || inspectedId === selected.id) return
    let current = true
    void inspectInput(selected).then(inspection => {
      if (current) setSource({ id: selected.id, ...inspection })
    }).catch((error: ToolError) => {
      if (current) setSource({ id: selected.id, error: inspectionError(error) })
    })
    return () => { current = false }
  }, [selected, inspectedId])

  async function pickReplacement(next: WorkspaceFile[]) {
    if (!next.length) { reset(); return }
    clearReplacement()
    const candidate = next[0], generation = replacementGeneration.current
    if (candidate.error) {
      setReplacementError(candidate.error.message)
      return
    }
    setCheckingReplacement(true)
    try {
      const inspection = await inspectInput(candidate)
      if (generation !== replacementGeneration.current) return
      if (inspection.fields && !supportsForm(inspection.fields)) {
        setReplacementError('This PDF has no supported editable form fields. Choose a different file.')
        return
      }
      if (dirty.current) setReplacement({ file: candidate, inspection })
      else changeFiles([candidate], inspection)
    } catch (error) {
      if (generation === replacementGeneration.current) setReplacementError(inspectionError(error as ToolError))
    } finally {
      if (generation === replacementGeneration.current) setCheckingReplacement(false)
    }
  }

  const inspected = selected && source?.id === selected.id ? source : undefined
  const fields = inspected?.fields?.filter((field): field is Supported => !field.readOnly && field.kind !== 'unsupported') ?? []
  const flattenEligible = Boolean(inspected?.fields?.length) && inspected?.fields?.every(field => field.kind !== 'unsupported') === true
  const canShowForm = fields.length > 0 || flattenEligible
  const markupOnly = inspected?.markupOnly === true
  const canShowWorkspace = canShowForm || markupOnly
  const outputMode: OutputMode = markupOnly ? 'markup' : mode
  const flat = outputMode !== 'interactive'
  const fieldMap = new Map(fields.map(field => [field.name, field]))
  const errors = new Map<string, string>()
  const edits: AcroFormEdit[] = []
  function valueOf(field: Supported): FieldValue {
    return values.get(field.name) ?? field.value
  }
  for (const field of fields) {
    const value = valueOf(field), error = validationMessage(field, value)
    if (error) errors.set(field.name, error)
    if (value === field.value) continue
    if (field.kind === 'checkbox' && typeof value === 'boolean') edits.push({ name: field.name, kind: field.kind, value })
    if (field.kind !== 'checkbox' && typeof value === 'string') edits.push({ name: field.name, kind: field.kind, value })
  }
  const hasEdits = edits.length > 0
  useLayoutEffect(() => { dirty.current = hasEdits }, [hasEdits])
  function update(name: string, value: FieldValue) {
    setValues(previous => new Map(previous).set(name, value))
    setFocused(name)
  }
  function fieldControl(name: string) {
    const i = fields.findIndex(field => field.name === name)
    const wrapper = panel.current?.querySelector(`[data-form-index="${i}"]`)
    return wrapper?.querySelector<HTMLElement>('input:checked') ?? wrapper?.querySelector<HTMLElement>('input, select')
  }

  function focusField(name: string) {
    setFocused(name)
    fieldControl(name)?.focus()
  }

  function adjustAndFocus() {
    returnFocus.current = 'field'
    adjust()
  }

  function resetAndFocus() {
    returnFocus.current = 'picker'
    reset()
  }

  const canSave = !checkingReplacement && !previewPending && errors.size === 0 && (flat ? (flattenEligible || markupOnly) : edits.length > 0)

  function run() {
    if (!selected || !canSave) return
    adjust()
    const next = runJob('fill-forms', { file: selected, edits, mode: outputMode }, async ({ file, edits, mode }, ctx) => {
      if (mode !== 'interactive') {
        ctx.reportProgress(0.25, 'Flattening and checking visible appearances…')
        const { flattenAcroForm, flattenStandaloneMarkup } = await import('../engines/flattenAcroForm')
        if (ctx.isCancelled()) throw new CancelledError()
        return mode === 'markup' ? flattenStandaloneMarkup(file, ctx.isCancelled) : flattenAcroForm(file, edits, ctx.isCancelled)
      }
      ctx.reportProgress(0.25, 'Saving and checking form values…')
      const output = await fillAcroForm(file, edits)
      if (output.bytes.length > QUOTAS.maxInputBytes) throw toolError('E-PROC-02', 'The filled PDF exceeds the 50 MiB output limit.', 'reduce-scope')
      return output
    }, {
      onProgress: value => { if (job.current === next) setProgress(value) },
      onState: value => { if (job.current === next) setJobState(value) },
    })
    job.current = next; session.jobs.track(next); setJobState(next.state)
    void next.completion.then(() => {
      if (job.current !== next) return
      setResult(next.result); setFailure(next.error)
    })
  }
  function download(output: VerifiedOutput) {
    if (!output.verified) return
    const file = session.listOutputs().find(item => item.name === output.name) ?? session.addOutput(output.name, output.mimeType, output.bytes)
    const link = document.createElement('a')
    link.href = session.objectUrlFor(file.id); link.download = file.name; link.click()
  }

  const phase = phaseFromJobState(jobState)
  useLayoutEffect(() => {
    const target = returnFocus.current
    if (phase !== 'configure' || !target) return
    returnFocus.current = null
    const control = target === 'field' ? fieldControl(focused) : undefined
    if (control) control.focus()
    else picker.current?.focus()
  })
  return <div className="tool-screen">
    <header className="tool-header">
      <h1 className="tool-heading">Fill PDF Forms</h1>
      <p className="tool-subtitle">Fill supported form fields or flatten existing PDF markup in your browser.</p>
    </header>
    <p className="panel-hint" role="note">Open an unsigned PDF with existing form fields or visible markup. Locked PDFs, XFA and scripted forms are not supported. This tool does not sign the output.</p>
    {phase === 'configure' ? <>
      {!selected ? <button className="btn-ghost" type="button" onClick={onAuthor}>Create fillable fields on a static PDF</button> : null}
      <FileSelection expected="pdf" multiple={false} files={files} pickerButtonRef={picker}
        pdfNotice="Your PDF is processed on your device. Keep your original; Prepare PDF creates a new copy."
        compactSingle={selected && canShowWorkspace ? { file: selected, onSelectionStart: clearReplacement } : undefined}
        onChange={selected && canShowWorkspace ? next => void pickReplacement(next) : changeFiles}/>
      {checkingReplacement ? <p role="status">Checking the replacement PDF…</p> : null}
      {replacementError ? <p className="file-error" role="alert">{replacementError} Your current {markupOnly ? 'PDF' : 'form'} is still open.</p> : null}
      {replacement ? <ReplaceConfirmation filename={replacement.file.displayName}
        onKeep={() => { clearReplacement(); picker.current?.focus() }}
        onReplace={() => { changeFiles([replacement.file], replacement.inspection); picker.current?.focus() }}/> : null}
      {selected && !inspected ? <p role="status">Reading form fields and annotations…</p> : null}
      {inspected && 'error' in inspected ? <FailurePanel error={toolError('E-CONFIG-01', inspected.error, 'retry-file')} onRetry={reset} onReset={reset}/> : null}
      {inspected?.fields && !canShowForm ? <p role="alert">This PDF has no supported editable form fields. Choose a different file.</p> : null}
      <div className="forms-layout">
        <div className="forms-edit-column">
        {selected && canShowForm ? <section className="panel forms-fields" aria-label="Form fields" ref={panel}>
            <h2 className="panel-title">Form fields</h2>
            <p className="panel-hint">Only the fields you change will be updated. Check the saved copy before sharing it.</p>
            {inspected?.fields && inspected.fields.length > fields.length ? <p className="panel-hint">Read-only and unsupported controls are not editable here.</p> : null}
            {!fields.length ? <p className="panel-hint">This form has no editable fields. You can still flatten its existing appearances.</p> : null}
            {fields.map((field, i) => {
              const value = valueOf(field), label = displayLabel(field.name), error = errors.get(field.name)
              const hintId = `form-field-error-${i}`
              return <div key={field.name} className="forms-field" data-form-index={i} onFocus={() => setFocused(field.name)}>
                {field.kind === 'text' ? <label>{label} <input type="text" value={String(value ?? '')}
                  maxLength={field.maxLength} aria-invalid={Boolean(error)} aria-describedby={error ? hintId : undefined}
                  onChange={event => update(field.name, event.target.value)}/></label>
                : field.kind === 'checkbox' ? <label><input type="checkbox" checked={Boolean(value)}
                  onChange={event => update(field.name, event.target.checked)}/> {label}</label>
                : field.kind === 'radio' ? <fieldset><legend>{label}</legend>
                    {field.options.map(choice => <label key={choice.value}><input type="radio" name={`acroform-radio-${i}`}
                      checked={value === choice.value} onChange={() => update(field.name, choice.value)}/> {displayLabel(choice.label)}</label>)}
                  </fieldset>
                : <label>{label} <select value={String(field.options.findIndex(choice => choice.value === value))}
                    onChange={event => { const choice = field.options[Number(event.target.value)]; if (choice) update(field.name, choice.value) }}>
                    <option value="-1" disabled>Choose an option</option>
                    {field.options.map((choice, index) => <option key={choice.value} value={index}>{displayLabel(choice.label)}</option>)}
                  </select></label>}
                {error ? <p className="panel-hint" id={hintId}>{error}</p> : null}
              </div>
            })}
            {fields.length > 0 && inspected?.fields ? <FormDataExchange key={selected.id} fields={inspected.fields} current={valueOf} disabled={checkingReplacement || Boolean(replacement)}
              onApply={imported => setValues(previous => { const next = new Map(previous); for (const edit of imported) next.set(edit.name, edit.value); return next })}/> : null}
          </section> : null}
          {selected && canShowForm ? <fieldset className="panel forms-output forms-field" aria-describedby="form-output-help">
            <legend className="panel-title">Output format</legend>
            <label><input type="radio" name="form-output" checked={!flat} onChange={() => setMode('interactive')}/> Keep form fields interactive</label>
            <label><input type="radio" name="form-output" checked={flat} disabled={!flattenEligible}
              onChange={() => setMode('flattened')}/> Flatten form fields</label>
            <p className="panel-hint" id="form-output-help">{flattenEligible
              ? 'Flattening turns visible form answers and any supported markup into page content. The copy is not locked. Links, sticky notes, highlights, redactions and marks without a verifiable appearance are not supported.'
              : 'This form has a control that cannot be flattened. Supported fields can still be saved in an interactive copy.'}</p>
          </fieldset> : null}
          {markupOnly ? <section className="panel" aria-label="Flatten annotations">
            <h2 className="panel-title">Flatten existing annotations</h2>
            <p className="panel-hint">Turns supported visible marks, such as shapes, ink and stamps, into page content. The original stays unchanged. The copy no longer has the corresponding markup controls.</p>
            <p className="panel-hint">Links, sticky notes, highlights, redactions and other unsupported marks prevent flattening. This is not a way to lock or sanitize a PDF.</p>
          </section> : null}
          <PreviewPanel title={flat ? 'Prepare a flattened copy' : 'Prepare an interactive copy'} summary={edits.length ? `${edits.length} changed field${edits.length === 1 ? '' : 's'}. The original is unchanged.` : flat ? 'Turn the supported visible appearances into page content. The original is unchanged.' : 'Fill one or more fields before preparing a new copy.'}
            actionLabel={markupOnly ? "Flatten annotations" : "Prepare PDF"} onConfirm={run} onCancel={onExit} disabled={!canSave}
            disabledReason={errors.size ? 'Correct the highlighted fields before preparing the PDF.'
              : checkingReplacement ? 'Waiting for the replacement check.'
              : canShowWorkspace && previewPending ? 'Waiting for the preview to settle.'
              : flat ? 'Every form field must have a supported appearance.' : 'At least one changed field is required.'}/>
        </div>
        {selected && canShowWorkspace ? <section className="panel forms-preview" aria-label={markupOnly ? "Original PDF preview" : "Original form preview"}>
          <h2 className="panel-title">{markupOnly ? "Original PDF preview" : "Original form preview"}</h2>
          {!markupOnly ? <p className="panel-hint">Select an outlined field to jump to its control. Your edits appear in the field list and saved copy.</p> : null}
          {pages > 1 ? <label>Preview page <select value={page} onChange={event => { setPreviewPending(true); setPage(Number(event.target.value)) }}>
            {Array.from({ length: pages }, (_, i) => <option key={i} value={i + 1}>Page {i + 1}</option>)}
          </select></label> : null}
          <FormPagePreview key={`${selected.id}:${page}`} file={selected} number={page} fields={fieldMap} onSelect={focusField} onPages={setPages} onSettled={setPreviewPending} focused={focused}/>
        </section> : null}
      </div>
    </> : null}
    {phase === 'processing' ? <ProcessingPanel label={flat ? "Flattening PDF appearances" : "Filling PDF form"} progress={progress} onCancel={() => job.current?.cancel()}/> : null}
    {phase === 'result' && result ? <ResultPanel singlePdf outputs={[result]} onDownload={download} onRetry={adjustAndFocus} retryLabel={markupOnly ? "Review source PDF" : "Adjust fields"} onReset={resetAndFocus} onContinue={onExit}/> : null}
    {phase === 'failed' && failure ? <FailurePanel error={failure} onRetry={adjustAndFocus} onReset={resetAndFocus}/> : null}
    {phase === 'cancelled' ? <CancelledPanel onReset={resetAndFocus} onAdjust={adjustAndFocus}/> : null}
  </div>
}
