import { formatPageCopyGuardMessage, pageCopyLimitations } from '../engines/pageCopyGuard'
import { useLocale } from '../i18n'
import { lazy, Suspense, useCallback, useEffect, useReducer, useRef, useState, type PointerEvent } from 'react'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import { PageThumbnail } from './PageThumbnail'
import { OrganizeRangeSelection } from './OrganizeRangeSelection'
import { CancelledPanel, FailurePanel, PreviewPanel, ProcessingPanel, ResultPanel } from './ToolScreens'
import { phaseFromJobState, usePageSelectionHistory } from './screenPhase'
import { FileSession } from '../session/fileSession'
import { openDocument, type PdfjsDocument } from '../engines/pdfjs'
import { getTool, QUOTAS, toolError, type ToolError } from '../registry'
import { EMPTY_ORGANIZE, initialPages, organizeReducer, planKey, UNDO_LIMIT, type OrganizeAction } from '../tools/organizePlan'
import { startOrganize, type OrganizeInput } from '../tools/organizeFlow'
import { findBlankPageCandidates } from '../tools/blankPageReview'
import type { Job, JobProgress, JobState } from '../jobs/orchestrator'
import type { VerifiedOutput } from '../outputs/verify'

const ROTATE_DE: Readonly<Record<string, string>> = {
  'Choose pages to rotate': 'Seiten zum Drehen auswählen',
  'Select pages, then rotate left or right. Existing rotations are included in the preview.': 'Wähle Seiten aus und drehe sie nach links oder rechts. Vorhandene Drehungen werden in der Vorschau berücksichtigt.',
  'Select all pages': 'Alle Seiten auswählen',
  'Clear selection': 'Auswahl aufheben',
  'Rotate selected left': 'Ausgewählte nach links drehen',
  'Rotate selected right': 'Ausgewählte nach rechts drehen',
  'Undo': 'Rückgängig',
  'Restore original pages': 'Originalseiten wiederherstellen',
  'Rotate ↻': 'Drehen ↻',
  'Rotation preview': 'Drehvorschau',
  'Create rotated copy': 'Gedrehte Kopie erstellen',
  'Choose a PDF to edit locally.': 'Wähle ein PDF zur lokalen Bearbeitung.',
  'Choose a readable PDF first.': 'Wähle zuerst eine lesbare PDF-Datei.',
  'Make at least one change above.': 'Nimm oben mindestens eine Änderung vor.',
  'Review and confirm the removed source pages below.': 'Prüfe und bestätige die entfernten Originalseiten unten.',
  'Creating and verifying your new copy': 'Neue Kopie wird erstellt und geprüft',
  'Select pages or use the controls below each thumbnail.': 'Wähle Seiten aus oder verwende die Schaltflächen unter den Vorschaubildern.',
  'A new copy is created. Your original stays untouched; changes can invalidate digital signatures. Document-level forms and bookmarks may not be preserved.': 'Eine neue Kopie wird erstellt. Dein Original bleibt unverändert. Änderungen können digitale Signaturen ungültig machen; Formulare und Lesezeichen bleiben möglicherweise nicht erhalten.',
  'Output page order': 'Reihenfolge der Ausgabeseiten',
  'Output thumbnails': 'Vorschaubilder der Ausgabe',
  'Page workspace': 'Seiten-Arbeitsbereich',
  'The generated PDF did not pass structure verification.': 'Die erzeugte PDF-Datei hat die Strukturprüfung nicht bestanden.',
}

/** Organize-only strings live in the lazy tool chunk, not the catalog startup JS. */
const ORGANIZE_DE: Readonly<Record<string, string>> = {
  'Arrange the new copy': 'Neue PDF-Kopie organisieren',
  'Blank page review': 'Leere Seiten prüfen',
  'Find blank page candidates': 'Mögliche leere Seiten finden',
  'Checking for blank pages…': 'Mögliche leere Seiten werden gesucht …',
  'Cancel blank page check': 'Prüfung leerer Seiten abbrechen',
  'Blank page check cancelled. No pages changed.': 'Prüfung leerer Seiten abgebrochen. Keine Seiten geändert.',
  'Blank page check unavailable. Use the page previews to review manually.': 'Die Prüfung leerer Seiten ist nicht verfügbar. Prüfe die Seiten manuell anhand der Vorschau.',
  'No blank page candidates in the current output.': 'Keine möglicherweise leeren Seiten in der aktuellen Ausgabe.',
  'Select only blank candidates': 'Nur möglicherweise leere Seiten auswählen',
  'Blank page candidate': 'Möglicherweise leere Seite',
  'Only structurally empty pages are suggested. Scans, faint marks and pages with uncertain content are kept. Review the thumbnails before deleting; nothing is removed automatically.': 'Nur strukturell leere Seiten werden vorgeschlagen. Scans, schwache Markierungen und Seiten mit unsicherem Inhalt bleiben erhalten. Prüfe die Vorschaubilder vor dem Entfernen; nichts wird automatisch entfernt.',
  'Drag a handle to another page, or use Move earlier/later with touch or keyboard. Thumbnails show the exact output order and orientation.': 'Ziehe den Griff zum Sortieren oder nutze „Früher“ und „Später“ mit Finger oder Tastatur. Die Vorschau zeigt die Ausgabereihenfolge und Drehung.',
  'Select all pages': 'Alle Seiten auswählen',
  'Clear selection': 'Auswahl aufheben',
  'Rotate selected left': 'Ausgewählte nach links drehen',
  'Rotate selected right': 'Ausgewählte nach rechts drehen',
  'Delete selected pages': 'Ausgewählte Seiten entfernen',
  'Undo': 'Rückgängig',
  'Redo': 'Wiederholen',
  'Reverse page order': 'Seitenreihenfolge umkehren',
  'Page order reversed.': 'Seitenreihenfolge umgekehrt.',
  'Last change redone.': 'Letzte Änderung wiederholt.',
  'Restore original pages': 'Originalseiten wiederherstellen',
  'Move one selected page to position': 'Eine ausgewählte Seite zu Position verschieben',
  'Move selected page': 'Ausgewählte Seite verschieben',
  'Output page order': 'Reihenfolge der Ausgabeseiten',
  'Output thumbnails': 'Vorschaubilder der Ausgabe',
  'Page workspace': 'Seiten-Arbeitsbereich',
  'Drag': 'Ziehen',
  'Earlier': 'Früher',
  'Later': 'Später',
  'Rotate ↻': 'Drehen ↻',
  'Duplicate': 'Duplizieren',
  'Delete': 'Entfernen',
  'Organize preview': 'Vorschau der Seitenorganisation',
  'Create organized copy': 'Organisierte PDF-Kopie erstellen',
  'Choose a PDF to edit locally.': 'Wähle eine PDF-Datei zur lokalen Bearbeitung.',
  'Choose a readable PDF first.': 'Wähle zuerst eine lesbare PDF-Datei.',
  'Make at least one change above.': 'Nimm oben mindestens eine Änderung vor.',
  'Review and confirm the removed source pages below.': 'Prüfe und bestätige unten die entfernten Originalseiten.',
  'Creating and verifying your new copy': 'Neue PDF-Kopie wird erstellt und geprüft',
  'Select pages or use the controls below each thumbnail.': 'Wähle Seiten aus oder nutze die Schaltflächen unter der Vorschau.',
  'A new copy is created. Your original stays untouched; changes can invalidate digital signatures. Document-level forms and bookmarks may not be preserved.': 'Dein Original bleibt unverändert. Digitale Signaturen können ungültig werden; Formulare und Lesezeichen bleiben möglicherweise nicht erhalten.',
  'Reading the document…': 'Dokument wird gelesen …',
  'The generated PDF did not pass structure verification.': 'Die erzeugte PDF-Datei hat die Strukturprüfung nicht bestanden.',
}

/** Translate only known job labels, never file names or document content. */
function germanOrganizeProgress(detail: string): string {
  if (detail === 'Checking the new copy') return 'Neue Kopie wird geprüft'
  const reading = /^Reading page (\d+) of (\d+)$/.exec(detail)
  if (reading) return `Seite ${reading[1]} von ${reading[2]} wird gelesen`
  const verified = /^Verified page (\d+) of (\d+)$/.exec(detail)
  if (verified) return `Seite ${verified[1]} von ${verified[2]} wurde geprüft`
  return detail
}

const VIEW_SIZE = 8
const sameSelection = (a: number[], b: number[]) => a.length === b.length && a.every(id => b.includes(id))
interface DocumentState { fileId: number; doc?: PdfjsDocument; rotations?: number[]; error?: ToolError }
type BlankReview = { phase: 'idle' | 'checking' | 'cancelled' | 'failed' } | { phase: 'ready'; sources: number[] }

const TocOutlineTool=lazy(()=>import('./TocOutlineTool'))
const PageReplacementTool=lazy(()=>import('./PageReplacementTool'))

export function OrganizeTool({mode='organize',onExit}:{mode?:'organize'|'rotate';onExit?:()=>void}){
  const {locale}=useLocale()
  const [toc,setToc]=useState(false),[returned,setReturned]=useState(false),[replacement,setReplacement]=useState(false),[returnedReplacement,setReturnedReplacement]=useState(false)
  if(mode==='organize'&&toc)return <Suspense fallback={<p role="status">{locale==='de'?'Inhaltsverzeichnis wird geladen …':locale==='es'?'Cargando índice…':'Loading contents and bookmarks…'}</p>}><TocOutlineTool onBack={()=>{setToc(false);setReturned(true)}} onExit={onExit}/></Suspense>
  if(mode==='organize'&&replacement&&locale==='en')return <Suspense fallback={<p role="status">Opening page replacement…</p>}><PageReplacementTool onBack={()=>{setReplacement(false);setReturnedReplacement(true);setReturned(false)}} onExit={onExit}/></Suspense>
  return <OrdinaryOrganizeTool mode={mode} onExit={onExit} onToc={mode==='organize'?()=>{setToc(true);setReturnedReplacement(false)}:undefined} onReplacement={mode==='organize'&&locale==='en'?()=>setReplacement(true):undefined} restoreTocFocus={returned} restoreReplacementFocus={returnedReplacement}/>
}

function OrdinaryOrganizeTool({ mode = 'organize', onExit, onToc, onReplacement, restoreTocFocus,restoreReplacementFocus }: { mode?: 'organize' | 'rotate'; onExit?: () => void;onToc?:()=>void;onReplacement?:()=>void;restoreTocFocus:boolean;restoreReplacementFocus:boolean }) {
  const { t: baseT, locale } = useLocale()
  const germanRotate = locale === 'de' && mode === 'rotate'
  const germanOrganize = locale === 'de' && mode === 'organize'
  const german = germanRotate || germanOrganize
  const t = (message: string) => germanRotate ? (ROTATE_DE[message] ?? baseT(message)) : germanOrganize ? (ORGANIZE_DE[message] ?? baseT(message)) : baseT(message)
  const tool = getTool(mode)
  const organizing = mode === 'organize'
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [documentState, setDocumentState] = useState<DocumentState | null>(null)
  const [blankReview, setBlankReview] = useState<BlankReview>({ phase: 'idle' })
  const blankRequest = useRef<AbortController | null>(null)
  const [editor, dispatch] = useReducer(organizeReducer, EMPTY_ORGANIZE)
  const { selection: picked, undoCount, change: changeSelection, undo: undoSelection, reset: resetSelection } = usePageSelectionHistory<number[]>([], sameSelection)
  const selectAllRef = useRef<HTMLButtonElement>(null)
  const tocButton=useRef<HTMLButtonElement>(null),replacementButton=useRef<HTMLButtonElement>(null)
  useEffect(()=>{if(restoreTocFocus)tocButton.current?.focus()},[restoreTocFocus])
  useEffect(()=>{if(restoreReplacementFocus)replacementButton.current?.focus()},[restoreReplacementFocus])
  const [viewStart, setViewStart] = useState(0)
  const [destination, setDestination] = useState('1')
  const [confirmed, setConfirmed] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [dropPosition, setDropPosition] = useState<number | null>(null)
  const [state, setState] = useState<JobState | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [result, setResult] = useState<VerifiedOutput | null>(null)
  const [error, setError] = useState<ToolError | null>(null)
  const [session] = useState(() => new FileSession())
  const job = useRef<Job<OrganizeInput, VerifiedOutput> | null>(null)
  const active = useRef(true)
  const dragging = useRef<number | null>(null)
  const prepareDragHandle = useCallback((node: HTMLSpanElement | null) => {
    if (!node) return
    // Cancel the native touch gesture only on the handle. This prevents an
    // ending drag from leaving a scroll/compatibility-click gesture in flight.
    const blockGesture = (event: TouchEvent) => event.preventDefault()
    node.addEventListener('touchstart', blockGesture, { passive: false })
    return () => node.removeEventListener('touchstart', blockGesture)
  }, [])
  const selected = files.find((f) => !f.error)
  const current = selected && documentState?.fileId === selected.id ? documentState : undefined
  const doc = current?.doc
  const rotations = current?.rotations ?? []
  const pages = doc ? editor.pages : []
  const selectedIds = picked.filter((id) => pages.some((p) => p.id === id))
  const blankSources = new Set(blankReview.phase === 'ready' ? blankReview.sources : [])
  const blankIds = pages.filter(p => blankSources.has(p.sourcePage)).map(p => p.id)
  const blankPositions = pages.flatMap((p, index) => blankSources.has(p.sourcePage) ? [index + 1] : [])
  const finalSources = new Set(pages.map((p) => p.sourcePage))
  const removed = rotations.map((_, i) => i + 1).filter((n) => !finalSources.has(n))
  const duplicateCount = pages.length - finalSources.size
  const dirty = Boolean(doc && planKey(pages) !== planKey(initialPages(rotations)))
  const reviewKey = `${selected?.id}:${planKey(pages)}`
  const canRun = dirty && pages.length > 0 && (!removed.length || confirmed === reviewKey)
  const phase = phaseFromJobState(state)
  const start = Math.min(viewStart, Math.max(0, Math.floor((pages.length - 1) / VIEW_SIZE) * VIEW_SIZE))
  const validDestination = /^\d+$/.test(destination) && Number(destination) >= 1 && Number(destination) <= pages.length

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      blankRequest.current?.abort()
      blankRequest.current = null
      job.current?.cancel()
      job.current = null
      session.resetSession()
    }
  }, [session])

  useEffect(() => {
    if (!selected) return
    let disposed = false
    let loaded: PdfjsDocument | undefined
    void (async () => {
      try {
        loaded = await openDocument(selected.bytes)
        const angles: number[] = []
        if (!loaded.numPages) throw toolError('E-INPUT-03', 'This PDF has no pages.', 'retry-file')
        for (let i = 1; i <= loaded.numPages; i++) {
          if (disposed) return
          const page = await loaded.getPage(i)
          angles.push(page.rotate)
          page.cleanup()
        }
        if (disposed) return
        dispatch({ type: 'load', rotations: angles })
        setDocumentState({ fileId: selected.id, doc: loaded, rotations: angles })
      } catch (e) {
        if (!disposed) setDocumentState({ fileId: selected.id, error: typeof (e as ToolError)?.code === 'string' ? e as ToolError : toolError('E-INPUT-03', 'This file could not be read as a PDF.', 'retry-file') })
        if (loaded) void loaded.destroy().catch(() => {})
      } finally {
        if (disposed && loaded) void loaded.destroy().catch(() => {})
      }
    })()
    return () => { disposed = true; if (loaded) void loaded.destroy().catch(() => {}) }
  }, [selected])

  const resetJob = useCallback(() => {
    const old = job.current
    job.current = null
    old?.cancel()
    session.resetSession()
    setState(null)
    setResult(null)
    setError(null)
    setProgress({ fraction: 0 })
    setConfirmed(null)
  }, [session])
  const changeFiles = useCallback((next: WorkspaceFile[]) => {
    resetJob()
    dragging.current = null
    setDropPosition(null)
    setDocumentState(null)
    blankRequest.current?.abort()
    blankRequest.current = null
    setBlankReview({ phase: 'idle' })
    dispatch({ type: 'load', rotations: [] })
    setFiles(next)
    resetSelection([])
    setViewStart(0)
    setDestination('1')
    setMessage('')
  }, [resetJob, resetSelection])

  const edit = (action: OrganizeAction, announcement: string) => {
    dispatch(action)
    setConfirmed(null)
    setMessage(announcement)
    if (action.type === 'undo' || action.type === 'redo' || action.type === 'delete' || action.type === 'restore') resetSelection([])
  }
  const move = (id: number, to: number) => {
    edit({ type: 'move', id, to }, germanOrganize ? `Seite zur Ausgabeposition ${to + 1} verschoben.` : `Page moved to output position ${to + 1}.`)
    setViewStart(Math.floor(to / VIEW_SIZE) * VIEW_SIZE)
  }
  const positionAt = (event: PointerEvent<HTMLElement>) => {
    const card = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-output-position]')
    return card && event.currentTarget.closest('.organize-tool')?.contains(card) ? Number(card.dataset.outputPosition) : null
  }
  const checkBlankPages = () => {
    if (!organizing || !doc || !selected || blankRequest.current) return
    const controller = new AbortController()
    blankRequest.current = controller
    setBlankReview({ phase: 'checking' })
    void findBlankPageCandidates(selected.bytes, doc, controller.signal).then(sources => {
      if (blankRequest.current === controller) setBlankReview(controller.signal.aborted ? { phase: 'cancelled' } : { phase: 'ready', sources })
    }).catch(() => {
      if (blankRequest.current === controller) setBlankReview({ phase: controller.signal.aborted ? 'cancelled' : 'failed' })
    }).finally(() => { if (blankRequest.current === controller) blankRequest.current = null })
  }
  const run = () => {
    if (!canRun || !selected) return
    blankRequest.current?.abort()
    setError(null)
    setResult(null)
    setProgress({ fraction: 0 })
    const next = startOrganize({ mode, file: { displayName: selected.displayName, bytes: selected.bytes }, plan: pages.map(({ sourcePage, rotation }) => ({ sourcePage, rotation })) }, {
      onProgress: (value) => { if (active.current && job.current === next) setProgress(value) },
      onState: () => { if (active.current && job.current === next) setState(next.state) },
    })
    job.current = next
    setState(next.state)
    session.jobs.track(next)
    void next.completion.then(() => {
      if (!active.current || job.current !== next) return
      if (next.state === 'done' && next.result) setResult(next.result)
      if (next.state === 'failed' && next.error) setError(next.error)
    })
  }
  const download = (output: VerifiedOutput) => {
    const stored = session.listOutputs()[0] ?? session.addOutput(output.name, output.mimeType, output.bytes)
    const anchor = document.createElement('a')
    anchor.href = session.objectUrlFor(stored.id)
    anchor.download = stored.name
    anchor.click()
  }
  const reset = () => changeFiles([])

  return (
    <div className="tool-screen organize-tool">
      <header className="tool-header"><h1 className="tool-heading">{t(tool.title)}</h1><p className="tool-subtitle">{t(tool.description)}</p></header>
      {phase === 'configure' ? <>
        {onReplacement&&!files.length?<button ref={replacementButton} type="button" className="btn-ghost" onClick={onReplacement}>Replace physical pages instead</button>:null}
        {onToc&&!files.length?<button ref={tocButton} type="button" className="btn-ghost" onClick={onToc}>{locale==='de'?'Inhaltsverzeichnis und Lesezeichen erstellen':locale==='es'?'Crear índice y marcadores':'Create contents and bookmarks instead'}</button>:null}
        <FileSelection expected="pdf" multiple={false} files={files} onChange={changeFiles} />
        {selected ? <section className="panel" aria-label={t('Page workspace')}>
          <h2 className="panel-title">{organizing ? t('Arrange the new copy') : t('Choose pages to rotate')}</h2>
          <p className="panel-summary">{organizing ? t('Drag a handle to another page, or use Move earlier/later with touch or keyboard. Thumbnails show the exact output order and orientation.') : t('Select pages, then rotate left or right. Existing rotations are included in the preview.')}</p>
          <p className="panel-hint">{pageCopyLimitations(locale)}</p>
          {doc ? <>
            {organizing ? <section aria-label={t('Blank page review')}>
              <h3>{t('Blank page review')}</h3>
              <p className="panel-hint">{t('Only structurally empty pages are suggested. Scans, faint marks and pages with uncertain content are kept. Review the thumbnails before deleting; nothing is removed automatically.')}</p>
              <div className="panel-actions">
                <button type="button" className="btn-ghost" disabled={blankReview.phase === 'checking'} onClick={checkBlankPages}>{t('Find blank page candidates')}</button>
                {blankReview.phase === 'checking' ? <button type="button" className="btn-ghost" onClick={() => blankRequest.current?.abort()}>{t('Cancel blank page check')}</button> : null}
                {blankReview.phase === 'ready' ? <button type="button" className="btn-ghost" disabled={!blankIds.length} onClick={() => {
                  changeSelection(() => blankIds)
                  setViewStart(Math.floor((blankPositions[0] - 1) / VIEW_SIZE) * VIEW_SIZE)
                }}>{t('Select only blank candidates')}</button> : null}
              </div>
              <p className="panel-hint" role="status">{blankReview.phase === 'checking' ? t('Checking for blank pages…') : blankReview.phase === 'cancelled' ? t('Blank page check cancelled. No pages changed.') : blankReview.phase === 'failed' ? t('Blank page check unavailable. Use the page previews to review manually.') : blankReview.phase === 'ready' ? (blankPositions.length ? (germanOrganize ? `Möglicherweise leere Ausgabeseiten: ${blankPositions.join(', ')}` : `Blank candidate output pages: ${blankPositions.join(', ')}`) : t('No blank page candidates in the current output.')) : ''}</p>
            </section> : null}
            {organizing ? <OrganizeRangeSelection key={selected.id} pageCount={pages.length} german={germanOrganize}
              onSelect={positions => changeSelection(() => positions.map(position => pages[position - 1].id))} /> : null}
            <div className="panel-actions organize-toolbar">
              <button type="button" className="btn-ghost" ref={selectAllRef} onClick={() => changeSelection(() => pages.map(p => p.id))}>{t("Select all pages")}</button>
              <button type="button" className="btn-ghost" onClick={() => changeSelection(() => [])}>{t("Clear selection")}</button>
              {organizing ? <button type="button" className="btn-ghost" disabled={!undoCount} onClick={() => {
                if (undoCount === 1) selectAllRef.current?.focus()
                undoSelection()
              }}>{germanOrganize ? 'Auswahl rückgängig machen' : 'Undo selection'}</button> : null}
              <button type="button" className="btn-ghost" disabled={!selectedIds.length} onClick={() => edit({ type: 'rotate', ids: selectedIds, delta: -90 }, german ? 'Ausgewählte Seiten nach links gedreht.' : 'Selected pages rotated left.')}>{t("Rotate selected left")}</button>
              <button type="button" className="btn-ghost" disabled={!selectedIds.length} onClick={() => edit({ type: 'rotate', ids: selectedIds, delta: 90 }, german ? 'Ausgewählte Seiten nach rechts gedreht.' : 'Selected pages rotated right.')}>{t("Rotate selected right")}</button>
              {organizing ? <button type="button" className="btn-ghost" disabled={!selectedIds.length || selectedIds.length === pages.length} onClick={() => edit({ type: 'delete', ids: selectedIds }, germanOrganize ? 'Ausgewählte Seiten aus der neuen Kopie entfernt. Rückgängig stellt sie wieder her.' : 'Selected pages removed from the new copy. Undo restores them.')}>{t("Delete selected pages")}</button> : null}
              {organizing ? <button type="button" className="btn-ghost" disabled={pages.length < 2} onClick={() => {
                edit({ type: 'reverse' }, t('Page order reversed.'))
                setViewStart(0)
              }}>{t('Reverse page order')}</button> : null}
              <button type="button" className="btn-ghost" disabled={!editor.history.length} onClick={() => edit({ type: 'undo' }, german ? 'Letzte Änderung rückgängig gemacht.' : 'Last change undone.')}>{t("Undo")}</button>
              {organizing ? <button type="button" className="btn-ghost" disabled={!editor.future.length} onClick={() => edit({ type: 'redo' }, t('Last change redone.'))}>{t('Redo')}</button> : null}
              <button type="button" className="btn-ghost" disabled={!dirty} onClick={() => edit({ type: 'restore', rotations }, german ? 'Originalseiten und Drehungen wiederhergestellt.' : 'Original pages and rotations restored.')}>{t("Restore original pages")}</button>
            </div>
            <p className="panel-hint" role={organizing ? 'status' : undefined}>{german ? `${pages.length} Ausgabeseiten · ${selectedIds.length} ausgewählt · Rückgängig für die letzten ${UNDO_LIMIT} Änderungen. Mindestens eine Seite behalten; Grenze: ${QUOTAS.maxPages} Seiten.` : `${pages.length} output pages · ${selectedIds.length} selected · undo keeps the last ${UNDO_LIMIT} changes. Keep at least one page; limit ${QUOTAS.maxPages} pages.`}</p>
            {organizing ? <div className="organize-move-field">
              <label htmlFor="organize-position">{t("Move one selected page to position")}</label>
              <input id="organize-position" type="number" min="1" max={pages.length} value={destination} onChange={e => setDestination(e.target.value)} aria-invalid={!validDestination} />
              <button type="button" className="btn-ghost" disabled={selectedIds.length !== 1 || !validDestination} onClick={() => move(selectedIds[0], Number(destination) - 1)}>{t("Move selected page")}</button>
            </div> : null}
            <div className="organize-grid" role="group" aria-label={t('Output page order')}>
              {pages.slice(start, start + VIEW_SIZE).map((page, offset) => {
                const index = start + offset
                const position = index + 1
                return <div className={`organize-card${dropPosition === index ? ' is-drop-target' : ''}`} key={page.id} data-output-position={index}>
                  <PageThumbnail key={`${page.id}:${page.rotation}`} doc={doc} pageNumber={page.sourcePage} rotation={page.rotation} selected={selectedIds.includes(page.id)} deleting={false}
                    label={(german ? `Ausgabeseite ${position}, Originalseite ${page.sourcePage}` : `Output page ${position}, source page ${page.sourcePage}`) + (organizing && blankSources.has(page.sourcePage) ? `, ${t('Blank page candidate')}` : '')} caption={german ? `Ausgabe ${position} · Original ${page.sourcePage}` : `Output ${position} · source ${page.sourcePage}`} detail={`${page.rotation}°`}
                    onToggle={() => changeSelection(ids => ids.includes(page.id) ? ids.filter(id => id !== page.id) : [...ids, page.id])} />
                  {organizing && blankSources.has(page.sourcePage) ? <p className="panel-hint"><strong>{t('Blank page candidate')}</strong></p> : null}
                  <div className="organize-card-actions">
                    {organizing ? <>
                      <span ref={prepareDragHandle} className="btn-ghost organize-drag" aria-hidden="true" title={germanOrganize ? 'Zum Sortieren ziehen; mit Tastatur „Früher“ oder „Später“ wählen.' : 'Drag to reorder; use Earlier/Later with a keyboard.'}
                        onPointerDown={e => { if (!e.isPrimary || e.button !== 0 || dragging.current !== null) return; e.preventDefault(); dragging.current = page.id; e.currentTarget.setPointerCapture(e.pointerId); setDropPosition(index) }}
                        onPointerMove={e => {
                          if (!e.isPrimary || dragging.current === null) return
                          if (e.clientY < 60) window.scrollBy(0, -24)
                          else if (e.clientY > window.innerHeight - 60) window.scrollBy(0, 24)
                          setDropPosition(positionAt(e))
                        }}
                        onPointerUp={e => {
                          if (!e.isPrimary) return
                          const to = positionAt(e)
                          if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
                          if (dragging.current !== null && to !== null) move(dragging.current, to)
                          dragging.current = null
                          setDropPosition(null)
                        }}
                        onPointerCancel={e => { if (e.isPrimary) { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); dragging.current = null; setDropPosition(null) } }}>{t("Drag")}</span>
                      <button type="button" className="btn-ghost" aria-label={germanOrganize ? `Seite an Position ${position} früher platzieren` : `Move earlier at position ${position}`} disabled={index === 0} onClick={() => move(page.id, index - 1)}>{t("Earlier")}</button>
                      <button type="button" className="btn-ghost" aria-label={germanOrganize ? `Seite an Position ${position} später platzieren` : `Move later at position ${position}`} disabled={position === pages.length} onClick={() => move(page.id, index + 1)}>{t("Later")}</button>
                    </> : null}
                    <button type="button" className="btn-ghost" aria-label={german ? `Seite an Position ${position} nach rechts drehen` : `Rotate right at position ${position}`} onClick={() => edit({ type: 'rotate', ids: [page.id], delta: 90 }, german ? `Ausgabeseite ${position} nach rechts gedreht.` : `Output page ${position} rotated right.`)}>{t("Rotate ↻")}</button>
                    {organizing ? <>
                      <button type="button" className="btn-ghost" aria-label={germanOrganize ? `Seite an Position ${position} duplizieren` : `Duplicate at position ${position}`} disabled={pages.length >= QUOTAS.maxPages} onClick={() => edit({ type: 'duplicate', id: page.id }, germanOrganize ? `Ausgabeseite ${position} dupliziert. Kopien lassen sich einzeln bearbeiten.` : `Output page ${position} duplicated. Copies can be edited independently.`)}>{t("Duplicate")}</button>
                      <button type="button" className="btn-ghost" aria-label={germanOrganize ? `Seite an Position ${position} entfernen` : `Delete at position ${position}`} disabled={pages.length === 1} onClick={() => edit({ type: 'delete', ids: [page.id] }, germanOrganize ? `Ausgabeseite ${position} entfernt. Rückgängig stellt sie wieder her.` : `Output page ${position} removed. Undo restores it.`)}>{t("Delete")}</button>
                    </> : null}
                  </div>
                </div>
              })}
            </div>
            <nav className="page-pagination" aria-label={t('Output thumbnails')}>
              <button type="button" className="btn-ghost" disabled={start === 0} onClick={() => setViewStart(start - VIEW_SIZE)}>{t("Previous pages")}</button>
              <span>{german ? `Ausgabeseiten ${start + 1}–${Math.min(start + VIEW_SIZE, pages.length)} von ${pages.length}` : `Output pages ${start + 1}–${Math.min(start + VIEW_SIZE, pages.length)} of ${pages.length}`}</span>
              <button type="button" className="btn-ghost" disabled={start + VIEW_SIZE >= pages.length} onClick={() => setViewStart(start + VIEW_SIZE)}>{t("Next pages")}</button>
            </nav>
          </> : null}
          <p className="page-selection-status" role={current?.error ? 'alert' : 'status'}>{current?.error ? t(current.error.message) : !doc ? t('Reading the document…') : message || t('Select pages or use the controls below each thumbnail.')}</p>
        </section> : null}
        <PreviewPanel title={organizing ? t('Organize preview') : t('Rotation preview')} summary={doc ? (german ? `PDF mit ${pages.length} Seiten · ${duplicateCount} Duplikate · ${removed.length} Originalseiten entfernt` : `${pages.length}-page PDF · ${duplicateCount} duplicate${duplicateCount === 1 ? '' : 's'} · ${removed.length} source page${removed.length === 1 ? '' : 's'} removed`) : t('Choose a PDF to edit locally.')}
          details={doc ? [german ? `Reihenfolge der Originalseiten: ${pages.map(p => p.sourcePage).join(', ')}` : `Output source order: ${pages.map(p => p.sourcePage).join(', ')}`, german ? `Endgültige Drehungen: ${pages.map(p => `${p.rotation}°`).join(', ')}` : `Final rotations: ${pages.map(p => `${p.rotation}°`).join(', ')}`, ...(removed.length ? [germanOrganize ? `Zu entfernende Originalseiten: ${removed.join(', ')}` : `Source pages to remove: ${removed.join(', ')}`] : []), t('A new copy is created. Your original stays untouched; changes can invalidate digital signatures. Document-level forms and bookmarks may not be preserved.')] : undefined}
          actionLabel={organizing ? t('Create organized copy') : t('Create rotated copy')} onConfirm={run} disabled={!canRun}
          disabledReason={!doc ? t('Choose a readable PDF first.') : !dirty ? t('Make at least one change above.') : t('Review and confirm the removed source pages below.')} onCancel={onExit} />
        {removed.length ? <label className="page-delete-confirmation"><input type="checkbox" checked={confirmed === reviewKey} onChange={e => setConfirmed(e.target.checked ? reviewKey : null)} /><span>{t("I reviewed the output order and source pages to remove. Create a new copy without those pages.")}</span></label> : null}
      </> : null}
      {phase === 'processing' ? <ProcessingPanel label={t('Creating and verifying your new copy')} progress={progress} formatDetail={german ? germanOrganizeProgress : undefined} onCancel={() => job.current?.cancel()} /> : null}
      {phase === 'result' && result ? <ResultPanel outputs={[result]} onDownload={download} onRetry={resetJob} retryLabel={t('Adjust settings')} onReset={reset} onContinue={onExit} /> : null}
      {phase === 'failed' && error ? <FailurePanel error={error} formatError={message => formatPageCopyGuardMessage(message, locale)} onRetry={resetJob} onReset={reset} /> : null}
      {phase === 'cancelled' ? <CancelledPanel onReset={reset} onAdjust={resetJob} /> : null}
    </div>
  )
}
