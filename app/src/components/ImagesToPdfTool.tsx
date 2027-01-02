import { useLocale } from '../i18n'
import { localizeImagePdfFeedback } from './imagePdfFeedback'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import { ImageLayoutPreviews, type ImagePreviewItem } from './ImageLayoutPreviews'
import { CancelledPanel, FailurePanel, PreviewPanel, ProcessingPanel, ResultPanel } from './ToolScreens'
import { phaseFromJobState } from './screenPhase'
import { IMAGE_LIMITS, readImageMetadata, type ImageMetadata } from '../engines/imageMetadata'
import { DEFAULT_IMAGE_OPTIONS, planImagePage, type ImagePdfOptions } from '../tools/imagePagePlan'
import { startImagesToPdf, type ImagesToPdfInput } from '../tools/imagesToPdfFlow'
import { FileSession } from '../session/fileSession'
import { QUOTAS, getTool, toolError, type ToolError } from '../registry'
import type { Job, JobProgress, JobState } from '../jobs/orchestrator'
import type { VerifiedOutput } from '../outputs/verify'
import { formatBytes } from './format'
import type { PreparedWebpImage } from '../tools/staticWebpWorkspace'
import './ImagesToPdfTool.css'

const StaticWebpWorkspace=lazy(()=>import('./StaticWebpWorkspace'))
let nextWebpId=-1

interface ImageFile extends WorkspaceFile { metadata?: ImageMetadata }
const PER_VIEW = 8
const IMAGE_LABELS = { browse: 'Choose images', dropzone: 'Drop JPG or PNG images here', emptyHint: 'No images selected yet.', limits: 'Static JPG/PNG only · 300 images · 50 MiB total · 16 million pixels per image · 25.6 million pixels total · processed locally' }

/** Images-to-PDF tool copy remains lazy so the catalog bundle stays within budget. */
const IMAGES_TO_PDF_DE: Readonly<Record<string, string>> = {
  'Set up your pages': 'PDF-Seiten einrichten',
  'One image per page, in the order above. Use the arrows to move images earlier or later.': 'Ein Bild pro Seite in der angegebenen Reihenfolge. Verwende die Pfeile, um Bilder zu verschieben.',
  'Page size': 'Seitengröße',
  'Letter': 'Letter',
  'Original image size': 'Originalbildgröße',
  'Page orientation': 'Seitenausrichtung',
  'Auto — match each image': 'Automatisch nach Bild',
  'Portrait': 'Hochformat',
  'Landscape': 'Querformat',
  'Image fit': 'Bildanpassung',
  'Fit entire image': 'Ganzes Bild einpassen',
  'Fill page — crop edges': 'Seite füllen – Ränder abschneiden',
  'Margins (points)': 'Seitenränder (Punkte)',
  'Original size DPI': 'Originalgröße (DPI)',
  'Transparent areas and page margins are white. Color profiles may look different in the PDF.': 'Transparente Bereiche und Seitenränder sind weiß. Farbprofile können in der PDF anders aussehen.',
  'Page layout preview': 'Vorschau des Seitenlayouts',
  'The preview uses your page size, margins, fit and image orientation. Review every page before creating your PDF.': 'Die Vorschau berücksichtigt Seitengröße, Ränder, Bildanpassung und Ausrichtung. Prüfe jede Seite vor dem Export.',
  'Previous images': 'Vorherige Bilder',
  'Next images': 'Nächste Bilder',
  'Create your PDF': 'PDF-Datei erstellen',
  'Create PDF': 'PDF erstellen',
  'Creating your PDF': 'PDF-Datei wird erstellt',
  'Adjust settings': 'Einstellungen anpassen',
}
const IMAGE_LABELS_DE = {
  browse: 'Bilder auswählen',
  dropzone: 'JPG- oder PNG-Bilder hier ablegen',
  emptyHint: 'Noch keine Bilder ausgewählt.',
  limits: 'Statische JPG/PNG · max. 300 Bilder · 50 MiB insgesamt · 16 Millionen Pixel pro Bild · 25,6 Millionen Pixel insgesamt · lokale Verarbeitung',
  clear: 'Dateien entfernen',
  moveUp: 'Früher platzieren',
  moveDown: 'Später platzieren',
  remove: 'Dieses Bild entfernen',
}

const IMAGE_PASTE_LABELS = {
  label: 'Paste a JPG or PNG image',
  hint: 'Focus this area and paste a copied image, or choose images below.',
  unsupported: 'Paste a copied JPG or PNG image, or use Choose images.',
  skipped: 'Only JPG and PNG images were added. Other clipboard files were ignored.',
}
const IMAGE_PASTE_LABELS_DE = {
  label: 'JPG- oder PNG-Bild einfügen',
  hint: 'Fokussiere diesen Bereich und füge ein kopiertes Bild ein oder wähle unten Bilder aus.',
  unsupported: 'Füge ein kopiertes JPG- oder PNG-Bild ein oder verwende „Bilder auswählen“.',
  skipped: 'Nur JPG- und PNG-Bilder wurden hinzugefügt. Andere Dateien aus der Zwischenablage wurden ignoriert.',
}

const IMAGE_PASTE_LABELS_ES = {
  label: 'Pegar una imagen JPG o PNG',
  hint: 'Enfoca esta área y pega una imagen copiada, o selecciona imágenes abajo.',
  unsupported: 'Pega una imagen JPG o PNG copiada o usa «Seleccionar imágenes».',
  skipped: 'Solo se añadieron imágenes JPG y PNG. Se ignoraron otros archivos del portapapeles.',
}

export function ImagesToPdfTool({ onExit }: { onExit?: () => void }) {
  const { t: baseT, locale } = useLocale()
  const german = locale === 'de'
  const spanish = locale === 'es'
  const t = (message: string) => german ? (IMAGES_TO_PDF_DE[message] ?? baseT(localizeImagePdfFeedback(message))) : baseT(message)
  const tool = getTool('images-to-pdf')
  const [files, setFiles] = useState<ImageFile[]>([])
  const [webpMode,setWebpMode]=useState(false),[hasNormalized,setHasNormalized]=useState(false)
  const webpToggle=useRef<HTMLButtonElement>(null),backFocus=useRef(false),preparedFocus=useRef(false),webpReady=useRef<HTMLParagraphElement>(null),hasNormalizedRef=useRef(false)
  const webpCopy=german?{open:'Statische WebP vorbereiten (begrenzt)',loading:'WebP-Vorbereitung wird geladen …',ready:'Die WebP-Dateien wurden als PNG-Kopien hinzugefügt. Die Originale bleiben unverändert.'}:spanish?{open:'Preparar WebP estáticas (limitado)',loading:'Cargando preparación WebP…',ready:'Las WebP se añadieron como copias PNG. Los originales permanecen sin cambios.'}:{open:'Prepare static WebP (limited)',loading:'Loading WebP preparation…',ready:'Static WebP files were added as PNG copies. Originals remain unchanged.'}
  const [options, setOptions] = useState<ImagePdfOptions>({ ...DEFAULT_IMAGE_OPTIONS })
  const [marginText, setMarginText] = useState(String(DEFAULT_IMAGE_OPTIONS.marginPt))
  const [viewStart, setViewStart] = useState(0)
  const [state, setState] = useState<JobState | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [result, setResult] = useState<VerifiedOutput | null>(null)
  const [error, setError] = useState<ToolError | null>(null)
  const [session] = useState(() => new FileSession())
  const job = useRef<Job<ImagesToPdfInput, VerifiedOutput> | null>(null)
  const active = useRef(true)
  const phase = phaseFromJobState(state)
  useEffect(()=>{if(!webpMode&&backFocus.current){backFocus.current=false;webpToggle.current?.focus()}if(!webpMode&&preparedFocus.current){preparedFocus.current=false;webpReady.current?.focus()}},[webpMode])
  useEffect(() => {
    active.current = true
    return () => { active.current = false; job.current?.cancel(); job.current = null; session.resetSession() }
  }, [session])

  const resetJob = useCallback(() => {
    const previous = job.current
    job.current = null; previous?.cancel(); session.resetSession()
    setState(null); setProgress({ fraction: 0 }); setResult(null); setError(null)
  }, [session])
  const changeFiles = useCallback((next: WorkspaceFile[]) => {
    resetJob(); setViewStart(0); if(!next.some(file=>file.id<0)){hasNormalizedRef.current=false;setHasNormalized(false)}
    setFiles(next.map(file => {
      if (file.error || (file as ImageFile).metadata) return file as ImageFile
      try { return { ...file, metadata: readImageMetadata(file.bytes) } }
      catch (error) { return { ...file, error: error as ToolError } }
    }))
  }, [resetJob])
  useEffect(()=>{
    // Only the opt-in derived PNGs are affected. Ordinary JPG/PNG-only
    // workspaces retain their established behavior on a persisted restore.
    const clearDerived=()=>{
      if(!hasNormalizedRef.current)return
      flushSync(()=>{
        hasNormalizedRef.current=false;preparedFocus.current=false
        resetJob();setFiles(current=>current.filter(file=>file.id>=0));setViewStart(0);setHasNormalized(false)
      })
    }
    const onShow=(event:PageTransitionEvent)=>{if(event.persisted)clearDerived()}
    window.addEventListener('pagehide',clearDerived);window.addEventListener('pageshow',onShow)
    return()=>{window.removeEventListener('pagehide',clearDerived);window.removeEventListener('pageshow',onShow)}
  },[resetJob])
  const previewError = useCallback((id: number, error: ToolError) => {
    if (active.current) setFiles(current => current.map(file => file.id === id ? { ...file, error } : file))
  }, [])

  const layout = useMemo(() => {
    const valid = files.filter((file): file is ImageFile & { metadata: ImageMetadata } => !file.error && Boolean(file.metadata))
    const pixels = valid.reduce((sum,file) => sum + file.metadata.width * file.metadata.height, 0)
    try {
      if (pixels > IMAGE_LIMITS.totalPixels) throw toolError('E-INPUT-04', 'The selection exceeds 25.6 million pixels. Remove images or resize them.', 'show-limits')
      if (!marginText.trim()) throw toolError('E-CONFIG-01', 'Enter a margin of zero or more points.', 'fix-field')
      const items: ImagePreviewItem[] = valid.map((file, i) => ({ ...file, plan: planImagePage(file.metadata, options), position: i + 1 }))
      return { items, count: valid.length }
    } catch (error) { return { items: [] as ImagePreviewItem[], count: valid.length, error: error as ToolError } }
  }, [files, options, marginText])
  const start = Math.min(viewStart, Math.max(0, Math.floor((layout.items.length - 1) / PER_VIEW) * PER_VIEW))
  const visible = useMemo(() => layout.items.slice(start, start + PER_VIEW), [layout.items, start])
  const previewKey = `${visible.map(item => item.id).join(',')}:${JSON.stringify(options)}`
  const canRun = Boolean(layout.count && !layout.error)
  const updateOptions = (next: Partial<ImagePdfOptions>) => { resetJob(); setOptions(current => ({ ...current, ...next })) }
  const reset = () => { setWebpMode(false);setHasNormalized(false);changeFiles([]); setOptions({ ...DEFAULT_IMAGE_OPTIONS }); setMarginText(String(DEFAULT_IMAGE_OPTIONS.marginPt)) }
  const acceptWebp=(images:PreparedWebpImage[])=>{
    if(!webpMode||files.length)return
    changeFiles(images.map(image=>({...image,id:nextWebpId--,sizeLabel:formatBytes(image.bytes.length)})))
    preparedFocus.current=true;hasNormalizedRef.current=true;setHasNormalized(true);setWebpMode(false)
  }
  const run = () => {
    if (!canRun) return
    resetJob()
    const next = startImagesToPdf({ images: layout.items.map(({ displayName, bytes }) => ({ displayName, bytes })), options }, {
      onProgress: value => { if (active.current && job.current === next) setProgress(value) },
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
    const stored = session.listOutputs()[0] ?? session.addOutput(output.name, output.mimeType, output.bytes)
    const anchor = document.createElement('a')
    anchor.href = session.objectUrlFor(stored.id); anchor.download = stored.name; anchor.click()
  }

  return <div className="tool-screen images-to-pdf-tool">
    <header className="tool-header"><h1 className="tool-heading">{t(tool.title)}</h1><p className="tool-subtitle">{t(tool.description)}</p></header>
    {phase === 'configure' ? <>
      {webpMode ? <Suspense fallback={<p role="status">{webpCopy.loading}</p>}><StaticWebpWorkspace locale={locale} onBack={()=>{backFocus.current=true;setWebpMode(false)}} onPrepared={acceptWebp}/></Suspense> : <>
      <FileSelection expected="jpeg" multiple files={files} onChange={changeFiles} labels={german ? IMAGE_LABELS_DE : spanish ? { ...IMAGE_LABELS, remove: 'Remove this image' } : IMAGE_LABELS} formatError={german ? localizeImagePdfFeedback : undefined} maxFiles={QUOTAS.maxPages} maxTotalBytes={IMAGE_LIMITS.totalBytes} pasteImages={german ? IMAGE_PASTE_LABELS_DE : spanish ? IMAGE_PASTE_LABELS_ES : IMAGE_PASTE_LABELS} />
      {!files.length?<button ref={webpToggle} type="button" className="btn-ghost" onClick={()=>setWebpMode(true)}>{webpCopy.open}</button>:null}
      {hasNormalized?<p ref={webpReady} tabIndex={-1} role="status">{webpCopy.ready}</p>:null}
      </>}
      {layout.count ? <section className="panel" aria-label={german ? 'Einstellungen für PDF-Seiten' : t('Image page settings')}>
        <h2 className="panel-title">{t("Set up your pages")}</h2>
        <p className="panel-summary">{t("One image per page, in the order above. Use the arrows to move images earlier or later.")}</p>
        <div className="image-settings-grid">
          <label htmlFor="image-page-size">{t("Page size")}<select id="image-page-size" value={options.pageSize} onChange={e => updateOptions({ pageSize: e.target.value as ImagePdfOptions['pageSize'], ...(e.target.value === 'original' ? { orientation: 'auto' as const } : {}) })}>
            <option value="a4">A4</option><option value="letter">{t("Letter")}</option><option value="original">{t("Original image size")}</option>
          </select></label>
          <label htmlFor="image-orientation">{t("Page orientation")}<select id="image-orientation" value={options.orientation} disabled={options.pageSize === 'original'} onChange={e => updateOptions({ orientation: e.target.value as ImagePdfOptions['orientation'] })}>
            <option value="auto">{t("Auto — match each image")}</option><option value="portrait">{t("Portrait")}</option><option value="landscape">{t("Landscape")}</option>
          </select></label>
          <label htmlFor="image-fit">{t("Image fit")}<select id="image-fit" value={options.fit} onChange={e => updateOptions({ fit: e.target.value as ImagePdfOptions['fit'] })}>
            <option value="contain">{t("Fit entire image")}</option><option value="cover">{t("Fill page — crop edges")}</option>
          </select></label>
          <label htmlFor="image-margin">{t("Margins (points)")}<input id="image-margin" type="number" inputMode="decimal" min="0" step="any" value={marginText} aria-invalid={Boolean(layout.error?.code === 'E-CONFIG-01')} aria-describedby="image-layout-help image-layout-status" onChange={e => { setMarginText(e.target.value); updateOptions({ marginPt: e.target.value.trim() ? Number(e.target.value) : NaN }) }} /></label>
          {options.pageSize === 'original' ? <label htmlFor="image-dpi">{t("Original size DPI")}<select id="image-dpi" value={options.dpi} onChange={e => updateOptions({ dpi: Number(e.target.value) as ImagePdfOptions['dpi'] })}>
            {QUOTAS.renderDpis.map(dpi => <option key={dpi} value={dpi}>{dpi} {spanish ? 'PPP' : 'DPI'}</option>)}
          </select></label> : null}
        </div>
        <p id="image-layout-help" className="panel-hint">{german ? '72 Punkte = 1 Zoll. Die automatische Ausrichtung berücksichtigt die Kameradrehung. Die Originalgröße verwendet die DPI-Einstellung und Seitenränder. Einpassen zeigt das ganze Bild, Füllen schneidet Ränder ab.' : t('72 points = 1 inch. Auto orientation honors camera rotation. Original size uses the selected DPI plus margins. Fit keeps the whole image; Fill crops the center to the area inside the margins.')}</p>
        <p className="panel-hint">{t("Transparent areas and page margins are white. Color profiles may look different in the PDF.")}</p>
        <p id="image-layout-status" className="page-selection-status" role={layout.error ? 'alert' : 'status'}>{layout.error ? t(layout.error.message) : german ? `${layout.count} Bilder → ${layout.count} Seiten` : spanish ? `${layout.count} ${layout.count === 1 ? 'imagen → 1 página' : `imágenes → ${layout.count} páginas`}` : `${layout.count} image${layout.count === 1 ? '' : 's'} → ${layout.count} page${layout.count === 1 ? '' : 's'}`}</p>
      </section> : null}
      {visible.length ? <section className="panel" aria-label={german ? 'Vorschau des Seitenlayouts' : t('Page layout previews')}>
        <h2 className="panel-title">{t("Page layout preview")}</h2>
        <p className="panel-summary">{t("The preview uses your page size, margins, fit and image orientation. Review every page before creating your PDF.")}</p>
        <ImageLayoutPreviews key={previewKey} items={visible} onError={previewError} locale={locale} />
        <nav className="page-pagination" aria-label={german ? 'Bildvorschau-Seiten' : t('Image preview pages')}>
          <button type="button" className="btn-ghost" disabled={start === 0} onClick={() => setViewStart(start - PER_VIEW)}>{t("Previous images")}</button>
          <span>{german ? 'Seiten' : t('Pages')} {start + 1}–{Math.min(start + PER_VIEW, layout.items.length)} {german ? 'von' : t('of')} {layout.items.length}</span>
          <button type="button" className="btn-ghost" disabled={start + PER_VIEW >= layout.items.length} onClick={() => setViewStart(start + PER_VIEW)}>{t("Next images")}</button>
        </nav>
      </section> : null}
      {!webpMode?<PreviewPanel title={t('Create your PDF')} summary={canRun ? (german ? `Aus ${layout.count} Bildern wird eine PDF mit ${layout.count} Seiten erstellt.` : spanish ? (layout.count === 1 ? 'Se creará un PDF de una página a partir de una imagen.' : `Se creará un PDF de ${layout.count} páginas a partir de ${layout.count} imágenes.`) : `${layout.count} image${layout.count === 1 ? '' : 's'} will become one ${layout.count}-page PDF.`) : (german ? 'Wähle JPG- oder PNG-Bilder sowie gültige Seiteneinstellungen aus.' : t('Choose JPG or PNG images and valid page settings to continue.'))}
        details={canRun ? [german ? `Ausgabereihenfolge: ${layout.items.map(item => item.displayName).join(' → ')}` : `${spanish ? 'Orden del PDF' : 'Output order'}: ${layout.items.map(item => item.displayName).join(' → ')}`, ...(files.some(file => file.error) ? [german ? 'Bilder mit Fehlern werden ausgelassen. Entferne oder ersetze sie.' : t('Files marked with errors are left out. Remove them or choose a replacement.')] : []), german ? 'Deine Originalbilder bleiben unverändert. Die Verarbeitung erfolgt auf deinem Gerät.' : t('Your original images stay untouched. Processing stays on your device.')] : undefined}
        actionLabel={t('Create PDF')} onConfirm={run} onCancel={onExit} disabled={!canRun} disabledReason={layout.error ? t(layout.error.message) : german ? 'Noch keine gültigen Bilder ausgewählt.' : t('No valid images selected yet.')} />:null}
    </> : null}
    {phase === 'processing' ? <ProcessingPanel label={t('Creating your PDF')} progress={german && progress.detail ? { ...progress, detail: localizeImagePdfFeedback(progress.detail) } : progress} onCancel={() => job.current?.cancel()} /> : null}
    {phase === 'result' && result ? <ResultPanel outputs={[result]} onDownload={download} onRetry={resetJob} retryLabel={t('Adjust settings')} onReset={reset} onContinue={onExit} /> : null}
    {phase === 'failed' && error ? <FailurePanel error={error} formatError={german ? localizeImagePdfFeedback : undefined} onRetry={resetJob} onReset={reset} /> : null}
    {phase === 'cancelled' ? <CancelledPanel onReset={reset} onAdjust={resetJob} /> : null}
  </div>
}
