import { useEffect, useId, useRef, useState } from 'react'
import { useLocale } from '../i18n'
import type { Job, JobProgress } from '../jobs/orchestrator'
import type { VerifiedOutput } from '../outputs/verify'
import type { ToolError } from '../registry'
import { FileSession } from '../session/fileSession'
import type { DocumentInfo, DocumentInfoInput } from '../tools/documentInfoFlow'
import { canEditDocumentMetadata, METADATA_EDIT_LIMIT, METADATA_INSPECT_ONLY, startDocumentMetadataEdit, type MetadataEditInput } from '../tools/documentMetadataFlow'
import { formatBytes } from './format'
import { ProcessingPanel } from './ToolScreens'

export function DocumentMetadataEditor({ file, inspection }: { file: DocumentInfoInput['file']; inspection: DocumentInfo }) {
  const { t } = useLocale(), id = useId()
  const [title, setTitle] = useState(''), [author, setAuthor] = useState('')
  const [removeTitle, setRemoveTitle] = useState(false), [removeAuthor, setRemoveAuthor] = useState(false)
  const hasChanges = removeTitle || removeAuthor || Boolean(title.trim() || author.trim())
  const [working, setWorking] = useState(false), [output, setOutput] = useState<VerifiedOutput | null>(null)
  const [error, setError] = useState<ToolError | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [session] = useState(() => new FileSession())
  const job = useRef<Job<MetadataEditInput, VerifiedOutput> | null>(null)
  const enabled = canEditDocumentMetadata(inspection)
  useEffect(() => () => {
    const old = job.current; job.current = null; old?.cancel(); session.resetSession()
  }, [session])
  function clearResult() {
    const old = job.current; job.current = null; old?.cancel(); session.resetSession()
    setWorking(false); setOutput(null); setError(null); setProgress({ fraction: 0 })
  }
  function run() {
    if (working || !enabled || !hasChanges) return
    clearResult()
    const next = startDocumentMetadataEdit({ file: { displayName: file.displayName, bytes: file.bytes }, title: removeTitle ? undefined : title, author: removeAuthor ? undefined : author, removeTitle, removeAuthor }, {
      onProgress: value => { if (job.current === next) setProgress(value) },
    })
    job.current = next
    setWorking(true)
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
  return <section className="panel" aria-label={t('Edit title and author')}>
    <h2 className="panel-title">{t('Edit title and author')}</h2>
    <p className="panel-hint" id={`${id}-help`}>{t('Change or remove only the title and author in File Properties. This does not remove other metadata, attachments or hidden data and is not full sanitization. The original is unchanged.')}</p>
    {enabled ? <>
      <p className="panel-hint">{t('Leave a field blank to keep it. Select Remove to delete that field from the copy.')}</p>
      <form onSubmit={event => { event.preventDefault(); run() }} aria-describedby={`${id}-help`}>
        <div className="overlay-settings">
          <label htmlFor={`${id}-title`}>{t('New title')}<input id={`${id}-title`} maxLength={METADATA_EDIT_LIMIT} value={title} disabled={working || removeTitle} autoComplete="off" onChange={event => { clearResult(); setTitle(event.target.value) }}/></label>
          <label htmlFor={`${id}-author`}>{t('New author')}<input id={`${id}-author`} maxLength={METADATA_EDIT_LIMIT} value={author} disabled={working || removeAuthor} autoComplete="off" onChange={event => { clearResult(); setAuthor(event.target.value) }}/></label>
        </div>
        <div className="panel-actions">
          <label><input type="checkbox" checked={removeTitle} disabled={working} onChange={event => { clearResult(); setRemoveTitle(event.target.checked) }} /> {t('Remove title')}</label>
          <label><input type="checkbox" checked={removeAuthor} disabled={working} onChange={event => { clearResult(); setRemoveAuthor(event.target.checked) }} /> {t('Remove author')}</label>
        </div>
        <div className="panel-actions"><button className="btn-primary" type="submit" disabled={working || !hasChanges}>{t('Prepare PDF copy')}</button></div>
      </form>
      {working ? <ProcessingPanel label="Preparing metadata copy" progress={progress} onCancel={clearResult} /> : null}
      {error ? <p role="alert">{t(error.message)}</p> : null}
      {output?.verified ? <div className="panel-actions" role="status"><p>{t('Verified PDF copy')}: {output.name} ({formatBytes(output.actualBytes)})</p><button className="btn-primary" type="button" onClick={download}>{t('Download PDF copy')}</button></div> : null}
    </> : <p className="panel-hint">{t(METADATA_INSPECT_ONLY)}</p>}
  </section>
}
