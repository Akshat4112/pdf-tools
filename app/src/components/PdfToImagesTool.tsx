import { useLocale } from '../i18n'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import { PageThumbnail } from './PageThumbnail'
import { PdfImagesResults } from './PdfImagesResults'
import { CancelledPanel, FailurePanel, PreviewPanel, ProcessingPanel } from './ToolScreens'
import { phaseFromJobState } from './screenPhase'
import { FileSession } from '../session/fileSession'
import { openDocument, type PdfjsDocument } from '../engines/pdfjs'
import { parsePageRanges } from '../lib/pageRanges'
import { togglePage } from '../tools/pageSelectionPlan'
import { DEFAULT_PDF_IMAGE_OPTIONS, normalizePdfImageOptions, planPdfImagePage, PDF_IMAGE_LIMITS, type PdfImageOptions, type PdfImagePagePlan } from '../tools/pdfImagePlan'
import { startPdfToImages, type PdfToImagesInput, type PdfToImagesOutcome } from '../tools/pdfToImagesFlow'
import { getTool, QUOTAS, type ToolError } from '../registry'
import type { Job, JobProgress, JobState } from '../jobs/orchestrator'
import type { VerifiedOutput } from '../outputs/verify'
import { formatBytes } from './format'

const PDF_TO_JPG_DE: Readonly<Record<string, string>> = {
  'Render PDF pages as images, with no uploads. Your original PDF stays untouched.': 'PDF-Seiten ohne Upload als Bilder exportieren. Dein Original bleibt unverändert.',
  'Image format': 'Bildformat',
  'Resolution': 'Auflösung',
  'JPG quality (%)': 'JPG-Qualität (%)',
  'Pages to convert': 'Umzuwandelnde Seiten',
  'Select all pages': 'Alle Seiten auswählen',
  'Clear page selection': 'Seitenauswahl aufheben',
  'Previous pages': 'Vorherige Seiten',
  'Next pages': 'Nächste Seiten',
  'Output dimensions and size estimate': 'Ausgabeabmessungen und Größenschätzung',
  'Choose a valid PDF, page selection and image settings.': 'Wähle ein gültiges PDF und passende Seiten- und Bildeinstellungen.',
  'Wait for a valid page selection and dimension check.': 'Wähle gültige Seiten aus und prüfe die Bildabmessungen.',
  'Reading the PDF…': 'PDF wird gelesen …',
  'Checking image dimensions…': 'Bildabmessungen werden geprüft …',
  'This PDF page has invalid dimensions.': 'Diese PDF-Seite hat ungültige Abmessungen.',
  'This page exceeds the image size limit. Reduce DPI or select a smaller page.': 'Diese Seite überschreitet die Bildgrößengrenze. Verringere die Auflösung oder wähle eine kleinere Seite.',
  'This page exceeds the image size limit.': 'Diese Seite überschreitet die Bildgrößengrenze.',
  'Image rendering is unavailable in this browser.': 'Dieser Browser kann keine Bilder rendern.',
  'Image encoding failed. Reduce DPI and try again.': 'Das Bild konnte nicht gespeichert werden. Verringere die Auflösung und versuche es erneut.',
  'The image encoder did not produce the requested format.': 'Der Bildexport hat kein Bild im gewählten Format erzeugt.',
  'This image exceeds the 50 MiB output limit. Reduce DPI or JPEG quality.': 'Dieses Bild überschreitet die Ausgabegrenze von 50 MiB. Verringere die Auflösung oder die JPG-Qualität.',
  'This PDF page could not be rendered as an image.': 'Diese PDF-Seite konnte nicht als Bild gerendert werden.',
  'The images exceed 50 MiB in total. Reduce DPI, JPEG quality or the selected pages.': 'Die Bilder sind insgesamt größer als 50 MiB. Verringere die Auflösung oder JPG-Qualität oder wähle weniger Seiten aus.',
  'The image archive did not pass verification.': 'Das Bildarchiv konnte nicht erfolgreich geprüft werden.',
  'PDF page previews': 'PDF-Seitenvorschau',
  'PDF preview pages': 'Seiten der PDF-Vorschau',
  'This is a pixel-memory estimate, not the encoded download size. Actual JPG/PNG size depends on content and quality and is shown after conversion. Encoded images are limited to 50 MiB in total; the ZIP adds a small amount of overhead.': 'Dies ist eine Schätzung des unkomprimierten Speicherbedarfs, nicht der Downloadgröße. Die tatsächliche Größe hängt von Bildinhalt und Qualität ab. Insgesamt sind 50 MiB Bilddaten erlaubt; das ZIP benötigt etwas mehr.',
  'This renders pages. It does not extract the original images embedded in the PDF.': 'Das Werkzeug rendert Seiten und extrahiert keine Originalbilder aus der PDF.',
}

// Keep raster-specific copy in this lazy workspace, not the initial catalog bundle.
function germanRasterProgress(detail: string): string {
  const checking = /^Checking page (\d+) of (\d+)$/.exec(detail)
  if (checking) return `Seite ${checking[1]} von ${checking[2]} wird geprüft`
  const rendered = /^Rendered and verified page (\d+) of (\d+)$/.exec(detail)
  if (rendered) return `Seite ${rendered[1]} von ${rendered[2]} wurde gerendert und geprüft`
  if (detail === 'Packing verified images') return 'Geprüfte Bilder werden gepackt'
  if (detail === 'Verified the image archive') return 'Bildarchiv wurde geprüft'
  return detail
}

const ColorTransformTool=lazy(()=>import('./ColorTransformTool'))
export function PdfToImagesTool({ mode, onExit }: { mode: 'pdf-to-jpg' | 'pdf-to-png'; onExit?: () => void }) {
  const {locale}=useLocale(),[color,setColor]=useState(false),[returned,setReturned]=useState(false)
  if(color)return <Suspense fallback={<p role="status">{locale==='de'?'Farbwerkzeug wird geladen …':locale==='es'?'Cargando herramienta de color…':'Loading color transformation…'}</p>}><ColorTransformTool onBack={()=>{setColor(false);setReturned(true)}} onExit={onExit}/></Suspense>
  return <OrdinaryPdfToImagesTool mode={mode} onExit={onExit} onColor={()=>setColor(true)} restoreFocus={returned}/>
}
function OrdinaryPdfToImagesTool({ mode, onExit,onColor,restoreFocus }: { mode: 'pdf-to-jpg' | 'pdf-to-png'; onExit?: () => void;onColor:()=>void;restoreFocus:boolean }) {
  const { t: baseT, locale } = useLocale()
  const germanJpg = locale === 'de' && mode === 'pdf-to-jpg'
  const t = (text: string) => germanJpg ? (PDF_TO_JPG_DE[text] ?? baseT(text)) : baseT(text)
  const initialFormat = mode === 'pdf-to-png' ? 'png' : 'jpeg'
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [expression, setExpression] = useState('')
  const [options, setOptions] = useState<PdfImageOptions>({ ...DEFAULT_PDF_IMAGE_OPTIONS, format: initialFormat })
  const [qualityText, setQualityText] = useState('80')
  const [documentState, setDocumentState] = useState<{ fileId: number; doc?: PdfjsDocument; error?: ToolError } | null>(null)
  const [planState, setPlanState] = useState<{ key: string; plans?: PdfImagePagePlan[]; error?: ToolError } | null>(null)
  const [viewStart, setViewStart] = useState(0)
  const [state, setState] = useState<JobState | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [announcedProgress, setAnnouncedProgress] = useState(0)
  const [result, setResult] = useState<PdfToImagesOutcome | null>(null)
  const [error, setError] = useState<ToolError | null>(null)
  const [session] = useState(() => new FileSession())
  const job = useRef<Job<PdfToImagesInput, PdfToImagesOutcome> | null>(null)
  const active = useRef(true)
  const pickerRef = useRef<HTMLButtonElement>(null)
  const colorRef=useRef<HTMLButtonElement>(null)
  useEffect(()=>{if(restoreFocus)colorRef.current?.focus()},[restoreFocus])
  const formatRef = useRef<HTMLSelectElement>(null)
  const returnFocus = useRef<'picker' | 'settings' | null>(null)
  const selected = files.find(file => !file.error)
  const doc = selected && documentState?.fileId === selected.id ? documentState.doc : undefined
  const readError = selected && documentState?.fileId === selected.id ? documentState.error : undefined
  const phase = phaseFromJobState(state)
  const jpeg = options.format === 'jpeg'
  const formatLabel = jpeg ? 'JPG' : 'PNG'
  const tool = getTool(jpeg ? 'pdf-to-jpg' : 'pdf-to-png')
  const createLabel = germanJpg ? `${formatLabel}-Bilder erstellen` : 'Create images'
  const processingLabel = germanJpg ? `${formatLabel}-Bilder werden erstellt` : 'Creating your images'
  const rangeHelp = germanJpg
    ? `Gib Seitenzahlen und Bereiche durch Kommas getrennt in der gewünschten Reihenfolge ein. Wiederholungen zählen nur einmal. Höhere DPI ergeben größere Dateien. ${jpeg ? 'JPG hat einen weißen Hintergrund.' : 'PNG kann unbemalte Bereiche transparent lassen.'}`
    : 'Use page numbers and ranges separated by commas, in the order you want. Repeated pages are included once. Higher DPI makes larger images. JPG always has a white background; PNG can keep unpainted areas transparent.'
  const previewHelp = germanJpg
    ? `Die Vorschau zeigt die Seitendarstellung.${jpeg ? ' JPG-Komprimierung kann Details verändern.' : ' PNG kann unbemalte Bereiche transparent lassen.'} Die fertigen Bilder werden nach der Konvertierung angezeigt.`
    : 'The layout preview shows the page appearance. JPG compression can affect fine detail; actual encoded previews are shown after conversion.'

  // Do not steal focus on initial navigation or during ordinary edits.
  useLayoutEffect(() => {
    if (phase !== 'configure' || !returnFocus.current) return
    const target = returnFocus.current === 'settings' ? formatRef.current ?? pickerRef.current : pickerRef.current
    returnFocus.current = null
    target?.focus()
  }, [phase])

  useEffect(() => {
    active.current = true
    return () => { active.current = false; job.current?.cancel(); job.current = null; session.resetSession() }
  }, [session])
  useEffect(() => {
    if (!selected) return
    let disposed = false, loaded: PdfjsDocument | undefined
    void openDocument(selected.bytes, { strict: true, maxCanvasBytes: PDF_IMAGE_LIMITS.maxPixels * 4 }).then(document => {
      loaded = document
      if (disposed) { void document.destroy().catch(() => {}); return }
      setDocumentState({ fileId: selected.id, doc: document })
      setExpression(document.numPages === 1 ? '1' : `1-${document.numPages}`)
    }).catch((error: ToolError) => { if (!disposed) setDocumentState({ fileId: selected.id, error }) })
    return () => { disposed = true; if (loaded) void loaded.destroy().catch(() => {}) }
  }, [selected])

  const configuration = useMemo(() => {
    let pages: number[] = [], rangeError: ToolError | undefined
    try { pages = doc ? parsePageRanges(expression, doc.numPages).pages : [] }
    catch (error) { rangeError = error as ToolError }
    const quality = jpeg ? (qualityText.trim() ? Number(qualityText) : NaN) : DEFAULT_PDF_IMAGE_OPTIONS.quality * 100
    const qualityInvalid = jpeg && (!Number.isFinite(quality) || quality < 0 || quality > 100)
    if (qualityInvalid) return { pages, rangeError, qualityInvalid, blocked: true }
    try {
      const normalized = normalizePdfImageOptions({ ...options, quality: quality / 100 })
      return { options: normalized, pages, rangeError, qualityInvalid, blocked: Boolean(rangeError) }
    } catch (error) { return { pages, rangeError, qualityInvalid, optionsError: error as ToolError, blocked: true } }
  }, [options, qualityText, doc, expression, jpeg])
  const planKey = `${selected?.id}:${expression}:${JSON.stringify(configuration.options)}`
  const plans = planState?.key === planKey ? planState.plans : undefined
  const planError = planState?.key === planKey ? planState.error : undefined
  useEffect(() => {
    if (!doc || !configuration.options || configuration.blocked) return
    let disposed = false
    void (async () => {
      try {
        const items: PdfImagePagePlan[] = []
        for (const number of configuration.pages) {
          if (disposed) return
          const page = await doc.getPage(number)
          try { items.push(planPdfImagePage(page, number, configuration.options!)) } finally { page.cleanup() }
        }
        if (!disposed) setPlanState({ key: planKey, plans: items })
      } catch (error) { if (!disposed) setPlanState({ key: planKey, error: error as ToolError }) }
    })()
    return () => { disposed = true }
  }, [doc, configuration, planKey])

  const resetJob = useCallback(() => {
    const previous = job.current
    job.current = null; previous?.cancel(); session.resetSession()
    setState(null); setResult(null); setError(null); setProgress({ fraction: 0 }); setAnnouncedProgress(0)
  }, [session])
  const changeFiles = useCallback((next: WorkspaceFile[]) => {
    resetJob(); setDocumentState(null); setPlanState(null); setFiles(next); setExpression(''); setViewStart(0)
  }, [resetJob])
  const adjust = () => { returnFocus.current = 'settings'; resetJob() }
  const reset = () => {
    returnFocus.current = 'picker'
    changeFiles([]); setOptions({ ...DEFAULT_PDF_IMAGE_OPTIONS, format: initialFormat }); setQualityText('80')
  }
  const changeOptions = (next: Partial<PdfImageOptions>) => { resetJob(); setOptions(current => ({ ...current, ...next })) }
  const updateExpression = (value: string) => { resetJob(); setExpression(value) }
  const picked = new Set(configuration.pages)
  const canRun = Boolean(selected && doc && configuration.options && !configuration.blocked && !planError && plans?.length)
  const run = () => {
    if (!canRun || !selected || !configuration.options) return
    resetJob()
    const next = startPdfToImages({ file: { displayName: selected.displayName, bytes: selected.bytes }, pagesExpr: expression, options: configuration.options }, {
      onProgress: value => {
        if (!active.current || job.current !== next) return
        setProgress(value)
        // The visual progress can dip during per-page checks. Never repeat a
        // spoken milestone or announce 100% in place of the result heading.
        if (value.fraction < 1) setAnnouncedProgress(previous => Math.max(previous, Math.floor(value.fraction * 4) * 25))
      },
      onState: value => { if (active.current && job.current === next) setState(value) },
    })
    job.current = next; setState(next.state); session.jobs.track(next)
    void next.completion.then(() => {
      if (!active.current || job.current !== next) return
      if (next.state === 'done' && next.result) setResult(next.result)
      if (next.state === 'failed' && next.error) setError(next.error)
    })
  }
  const download = (output: VerifiedOutput) => {
    if (!output.verified) return
    const stored = session.listOutputs().find(item => item.name === output.name) ?? session.addOutput(output.name, output.mimeType, output.bytes)
    const anchor = document.createElement('a')
    anchor.href = session.objectUrlFor(stored.id); anchor.download = stored.name; anchor.click()
  }
  const problem = readError ?? configuration.optionsError ?? planError
  const rangeMessage = configuration.rangeError ? t(configuration.rangeError.message) : undefined
  const qualityMessage = configuration.qualityInvalid
    ? germanJpg ? 'Gib für die JPG-Qualität einen Wert zwischen 0 und 100 % ein.' : 'Enter a JPG quality between 0 and 100%.'
    : undefined
  const pixels = plans?.reduce((sum, plan) => sum + plan.width * plan.height, 0) ?? 0
  const start = Math.min(viewStart, Math.max(0, Math.floor(((doc?.numPages ?? 1) - 1) / 8) * 8))

  return <div className="tool-screen pdf-to-images-tool">
    <div className="visually-hidden" role="status" aria-atomic="true">
      {phase === 'processing' && announcedProgress > 0
        ? (locale === 'de' ? `Konvertierung: ${announcedProgress} % abgeschlossen.` : `Conversion: ${announcedProgress}% complete.`)
        : ''}
    </div>
    <header className="tool-header"><h1 className="tool-heading">{t(tool.title)}</h1><p className="tool-subtitle">{t("Render PDF pages as images, with no uploads. Your original PDF stays untouched.")}</p></header>
    {phase === 'configure' ? <>
      {!files.length?<button type="button" ref={colorRef} className="btn-ghost" onClick={onColor}>{locale==='de'?'PDF-Farben stattdessen ändern':locale==='es'?'Cambiar colores del PDF':'Transform PDF colors instead'}</button>:null}
      <FileSelection expected="pdf" multiple={false} files={files} onChange={changeFiles} pickerButtonRef={pickerRef} labels={{ limits: germanJpg ? 'PDF bis 50 MiB / 300 Seiten · 8192 Pixel pro Seite / 16 Millionen Pixel pro Bild · insgesamt 50 MiB Bilddateien · lokale Verarbeitung' : 'PDF up to 50 MiB / 300 pages · 8192 px per side / 16 million pixels per image · 50 MiB total encoded images · processed locally' }} />
      {selected ? <section className="panel" aria-label={germanJpg ? `${formatLabel}-Einstellungen` : "PDF image settings"}>
        <h2 className="panel-title">{germanJpg ? `Seiten und ${formatLabel}-Einstellungen auswählen` : "Choose pages and image settings"}</h2>
        <div className="image-settings-grid">
          <label htmlFor="pdf-image-format">{t("Image format")}<select ref={formatRef} id="pdf-image-format" value={options.format} onChange={event => { changeOptions({ format: event.target.value as PdfImageOptions['format'], background: 'white' }); setQualityText('80') }}><option value="jpeg">JPG</option><option value="png">PNG</option></select></label>
          <label htmlFor="pdf-image-dpi">{t("Resolution")}<select id="pdf-image-dpi" value={options.dpi} onChange={event => changeOptions({ dpi: Number(event.target.value) })}>{QUOTAS.renderDpis.map(dpi => <option key={dpi} value={dpi}>{dpi} DPI</option>)}</select></label>
          {jpeg ? <div><label htmlFor="pdf-image-quality">{t("JPG quality (%)")}<input id="pdf-image-quality" type="number" inputMode="decimal" min="0" max="100" step="1" value={qualityText} onChange={event => { resetJob(); setQualityText(event.target.value) }} aria-invalid={configuration.qualityInvalid} aria-describedby={qualityMessage ? "pdf-image-quality-error" : undefined} /></label>{qualityMessage ? <p id="pdf-image-quality-error" className="panel-hint" role="alert">{qualityMessage}</p> : null}</div> : <label htmlFor="pdf-image-background">{t("PNG background")}<select id="pdf-image-background" value={options.background} onChange={event => changeOptions({ background: event.target.value as PdfImageOptions['background'] })}><option value="white">{t("White")}</option><option value="transparent">{t("Transparent")}</option></select></label>}
        </div>
        <div className="page-range-field pdf-image-ranges"><label htmlFor="pdf-image-pages">{t("Pages to convert")}</label><input id="pdf-image-pages" type="text" value={expression} placeholder="3, 1, 5-8" disabled={!doc} onChange={event => updateExpression(event.target.value)} aria-invalid={Boolean(configuration.rangeError)} aria-describedby={rangeMessage ? "pdf-image-help pdf-image-range-error" : "pdf-image-help"} /></div>
        <p id="pdf-image-help" className="panel-hint">{rangeHelp}</p>
        {rangeMessage ? <p id="pdf-image-range-error" className="page-selection-status" role="alert">{rangeMessage}</p> : null}
        {doc ? <>
          <div className="panel-actions"><button type="button" className="btn-ghost" onClick={() => updateExpression(doc.numPages === 1 ? '1' : `1-${doc.numPages}`)}>{t("Select all pages")}</button><button type="button" className="btn-ghost" onClick={() => updateExpression('')}>{t("Clear page selection")}</button></div>
          <div className="page-grid" role="group" aria-label={t("PDF page previews")}>
            {Array.from({ length: Math.min(8, doc.numPages - start) }, (_, i) => start + i + 1).map(number => <PageThumbnail key={`${selected.id}:${number}:${options.background}`} doc={doc} pageNumber={number} selected={picked.has(number)} deleting={false} onToggle={() => updateExpression(togglePage(expression, number, doc.numPages))} background={options.format === 'png' ? options.background : 'white'} />)}
          </div>
          <nav className="page-pagination" aria-label={t("PDF preview pages")}><button type="button" className="btn-ghost" disabled={start === 0} onClick={() => setViewStart(start - 8)}>{t("Previous pages")}</button><span>{germanJpg ? `Seiten ${start + 1}–${Math.min(start + 8, doc.numPages)} von ${doc.numPages}` : `Pages ${start + 1}–${Math.min(start + 8, doc.numPages)} of ${doc.numPages}`}</span><button type="button" className="btn-ghost" disabled={start + 8 >= doc.numPages} onClick={() => setViewStart(start + 8)}>{t("Next pages")}</button></nav>
        </> : null}
        {problem || !configuration.blocked ? <p id="pdf-image-status" className="page-selection-status" role={problem ? 'alert' : 'status'}>{problem ? t(problem.message) : !doc ? t('Reading the PDF…') : !plans ? t('Checking image dimensions…') : germanJpg ? `${plans.length} Seiten bereit zur Konvertierung` : `${plans.length} page${plans.length === 1 ? '' : 's'} ready for conversion`}</p> : null}
      </section> : null}
      {plans?.length && !problem ? <section className="panel" aria-label={t("Output dimensions and size estimate")}>
        <h2 className="panel-title">{t("Output dimensions and size estimate")}</h2>
        <p className="panel-summary">{germanJpg ? `Unkomprimiert: ungefähr ${formatBytes(pixels * 4)} für ${plans.length} Bilder. Die Seiten werden einzeln gerendert.` : `Uncompressed pixels: about ${formatBytes(pixels * 4)} across ${plans.length} image${plans.length === 1 ? '' : 's'}. One page is rendered at a time.`}</p>
        <p className="panel-hint">{t("This is a pixel-memory estimate, not the encoded download size. Actual JPG/PNG size depends on content and quality and is shown after conversion. Encoded images are limited to 50 MiB in total; the ZIP adds a small amount of overhead.")}</p>
        <details className="pdf-image-dimensions"><summary>{germanJpg ? `Abmessungen für ${plans.length} ausgewählte Seiten anzeigen` : `View dimensions for ${plans.length} selected page${plans.length === 1 ? '' : 's'}`}</summary><ul className="panel-details">{plans.map(plan => <li key={plan.sourcePage}>{germanJpg ? 'Seite' : 'Page'} {plan.sourcePage}: {plan.width} × {plan.height} px</li>)}</ul></details>
      </section> : null}
      <PreviewPanel title={germanJpg ? createLabel : "Create your images"} summary={canRun ? germanJpg ? `${plans!.length} ${formatLabel}-Bild${plans!.length === 1 ? '' : 'er'} und eine ZIP-Datei werden erstellt.` : `${plans!.length} ${formatLabel} image${plans!.length === 1 ? '' : 's'} and one ZIP will be created.` : t('Choose a valid PDF, page selection and image settings.')}
        details={canRun ? [germanJpg ? `Ausgabereihenfolge: ${configuration.pages.join(', ')}` : `Output page order: ${configuration.pages.join(', ')}`, previewHelp, t('This renders pages. It does not extract the original images embedded in the PDF.')] : undefined}
        actionLabel={createLabel} onConfirm={run} onCancel={onExit} disabled={!canRun} disabledReason={problem ? t(problem.message) : rangeMessage ?? qualityMessage ?? t('Wait for a valid page selection and dimension check.')} />
    </> : null}
    {phase === 'processing' ? <ProcessingPanel label={processingLabel} progress={germanJpg && progress.detail ? { ...progress, detail: germanRasterProgress(progress.detail) } : progress} onCancel={() => job.current?.cancel()} /> : null}
    {phase === 'result' && result ? <PdfImagesResults outcome={result} onDownload={download} onAdjust={adjust} onReset={reset} onExit={onExit} /> : null}
    {phase === 'failed' && error ? <FailurePanel error={error} formatError={germanJpg ? message => PDF_TO_JPG_DE[message] ?? message : undefined} onRetry={adjust} onReset={reset} /> : null}
    {phase === 'cancelled' ? <CancelledPanel onReset={reset} onAdjust={adjust} /> : null}
  </div>
}
