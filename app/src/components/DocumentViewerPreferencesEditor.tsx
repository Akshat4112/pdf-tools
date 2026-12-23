import { useEffect, useId, useRef, useState } from 'react'
import { useLocale } from '../i18n'
import type { Job, JobProgress } from '../jobs/orchestrator'
import type { VerifiedOutput } from '../outputs/verify'
import type { ToolError } from '../registry'
import { FileSession } from '../session/fileSession'
import type { DocumentInfo, DocumentInfoInput } from '../tools/documentInfoFlow'
import { canEditViewerPreferences, OPENING_ZOOM, PAGE_LAYOUTS, PAGE_MODES, startDocumentViewerPreferences, VIEWER_INSPECT_ONLY, type OpeningZoom, type PageLayout, type PageMode, type ViewerPreferencesInput } from '../tools/documentViewerPreferencesFlow'
import { formatBytes } from './format'
import { ProcessingPanel } from './ToolScreens'

export function DocumentViewerPreferencesEditor({ file, inspection }: { file: DocumentInfoInput['file']; inspection: DocumentInfo }) {
  const { t } = useLocale(), id = useId()
  const [changeOpening, setChangeOpening] = useState(false), [page, setPage] = useState('1'), [zoom, setZoom] = useState<OpeningZoom>('Fit')
  const [layout, setLayout] = useState<PageLayout | ''>(''), [pane, setPane] = useState<PageMode | ''>('')
  const [working, setWorking] = useState(false), [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [output, setOutput] = useState<VerifiedOutput | null>(null), [error, setError] = useState<ToolError | null>(null)
  const [session] = useState(() => new FileSession())
  const job = useRef<Job<ViewerPreferencesInput, VerifiedOutput> | null>(null)
  const enabled = canEditViewerPreferences(inspection)
  const validPage = /^\d+$/.test(page) && Number.isInteger(Number(page)) && Number(page) >= 1 && Number(page) <= (inspection.pageCount ?? 0)
  const mayPrepare = (changeOpening || layout !== '' || pane !== '') && (!changeOpening || validPage)
  useEffect(() => () => {
    const old = job.current; job.current = null; old?.cancel(); session.resetSession()
  }, [session])
  function clearResult() {
    const old = job.current; job.current = null; old?.cancel(); session.resetSession()
    setWorking(false); setOutput(null); setError(null); setProgress({ fraction: 0 })
  }
  function run() {
    if (!enabled || !mayPrepare || working) return
    clearResult()
    const next = startDocumentViewerPreferences({ file: { displayName: file.displayName, bytes: file.bytes },
      opening: changeOpening ? { page: Number(page), zoom } : undefined,
      layout: layout || undefined, pane: pane || undefined }, {
      onProgress: value => { if (job.current === next) setProgress(value) },
    })
    job.current = next; setWorking(true)
    void next.completion.then(() => {
      if (job.current !== next) return
      setWorking(false); setOutput(next.result ?? null); setError(next.error ?? null)
    })
  }
  function download() {
    if (!output?.verified) return
    const stored = session.listOutputs()[0] ?? session.addOutput(output.name, output.mimeType, output.bytes)
    const a = document.createElement('a')
    a.href = session.objectUrlFor(stored.id); a.download = stored.name; a.click()
  }
  return <section className="panel" aria-label={t('Initial PDF viewer preferences')}>
    <h2 className="panel-title">{t('Initial PDF viewer preferences')}</h2>
    <p className="panel-hint" id={`${id}-help`}>{t('Save opening page, zoom, layout and navigation-pane hints in a separate PDF copy. Your original stays unchanged. PDF readers can ignore these hints or use their own settings; this is not a change to the page content or a guarantee of how a viewer opens the file. The built-in PDF Reader uses its own initial view. Content verification also checks page text and drawing operator sequences locally; complex files that cannot be verified are refused.')}</p>
    {enabled ? <>
      <form onSubmit={event => { event.preventDefault(); run() }} aria-describedby={`${id}-help`}>
        <p className="panel-hint">{t('Unselected settings are kept as stored. An existing opening action that is not a supported local page destination cannot be replaced here.')}</p>
        <label><input type="checkbox" checked={changeOpening} disabled={working} onChange={event => { clearResult(); setChangeOpening(event.target.checked) }} /> {t('Set opening page and zoom')}</label>
        <div className="overlay-settings">
          <label htmlFor={`${id}-page`}>{t('Opening page')}<input id={`${id}-page`} type="number" min="1" max={inspection.pageCount} step="1" value={page} disabled={working || !changeOpening} aria-invalid={changeOpening && !validPage} aria-describedby={`${id}-page-help`} onChange={event => { clearResult(); setPage(event.target.value) }}/></label>
          <label htmlFor={`${id}-zoom`}>{t('Opening zoom')}<select id={`${id}-zoom`} value={zoom} disabled={working || !changeOpening} onChange={event => { clearResult(); setZoom(event.target.value as OpeningZoom) }}>{OPENING_ZOOM.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
          <label htmlFor={`${id}-layout`}>{t('Opening page layout')}<select id={`${id}-layout`} value={layout} disabled={working} onChange={event => { clearResult(); setLayout(event.target.value as PageLayout | '') }}><option value="">{t('Keep existing')}</option>{PAGE_LAYOUTS.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
          <label htmlFor={`${id}-pane`}>{t('Opening navigation pane')}<select id={`${id}-pane`} value={pane} disabled={working} onChange={event => { clearResult(); setPane(event.target.value as PageMode | '') }}><option value="">{t('Keep existing')}</option>{PAGE_MODES.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
        </div>
        <p className="panel-hint" id={`${id}-page-help`}>{t('Choose a page number from 1 to')} {inspection.pageCount}. {changeOpening && !validPage ? t('Enter a valid opening page.') : ''}</p>
        <div className="panel-actions"><button className="btn-primary" type="submit" disabled={working || !mayPrepare}>{t('Prepare viewer preferences copy')}</button></div>
      </form>
      {working ? <ProcessingPanel label="Preparing viewer preferences copy" progress={progress} onCancel={clearResult} /> : null}
      {error ? <p role="alert">{t(error.message)}</p> : null}
      {output?.verified ? <div className="panel-actions" role="status"><p>{t('Verified viewer preferences copy')}: {output.name} ({formatBytes(output.actualBytes)})</p><button className="btn-primary" type="button" onClick={download}>{t('Download viewer preferences copy')}</button></div> : null}
    </> : <p className="panel-hint">{t(VIEWER_INSPECT_ONLY)}</p>}
  </section>
}
