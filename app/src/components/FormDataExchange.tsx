import { useEffect, useRef, useState } from 'react'
import type { AcroFormEdit, AcroFormField } from '../engines/acroform'
import { exportXfdf, mapXfdf, MAX_XFDF_BYTES, parseXfdf, type XfdfEntry } from '../engines/xfdf'
import { FileSession } from '../session/fileSession'

type Supported = Exclude<AcroFormField, { kind: 'unsupported' }>
type FieldValue = Supported['value']

export function FormDataExchange({ fields, current, onApply, disabled = false }: {
  fields: readonly AcroFormField[]
  current(field: Supported): FieldValue
  onApply(edits: readonly AcroFormEdit[]): void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<XfdfEntry[]>([])
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [reading, setReading] = useState(false)
  const epoch = useRef(0)
  const [downloads] = useState(() => new FileSession())
  useEffect(() => () => { epoch.current++; downloads.resetSession() }, [downloads])
  const mapping = mapXfdf(entries, fields, current)
  const edits = mapping.flatMap(row => row.edit ? [row.edit] : [])
  function clear() {
    epoch.current++
    setEntries([]); setStatus(''); setError(''); setReading(false)
    downloads.resetSession()
  }
  async function importFile(file: File) {
    clear()
    const token = epoch.current
    if (!/\.xfdf$/i.test(file.name) || !file.size || file.size > MAX_XFDF_BYTES) {
      setError('Choose a non-empty .xfdf file no larger than 256 KiB.'); return
    }
    setReading(true)
    try {
      const parsed = parseXfdf(new Uint8Array(await file.arrayBuffer()))
      if (token === epoch.current) setEntries(parsed)
    } catch {
      if (token === epoch.current) setError('This XFDF cannot be imported. Use a UTF-8 file containing only single-valued fields (no attachments, document references or annotations).')
    } finally { if (token === epoch.current) setReading(false) }
  }
  function exportFile() {
    setError(''); setStatus('')
    try {
      const bytes = exportXfdf(fields, current)
      downloads.resetSession()
      const output = downloads.addOutput('form-values.xfdf', 'application/vnd.adobe.xfdf', bytes)
      const link = document.createElement('a')
      link.href = downloads.objectUrlFor(output.id)
      link.download = output.name
      link.click()
      setStatus('Form values exported. The XFDF contains answers, not the PDF; keep it private if it contains personal information.')
    } catch { setError('The current values cannot be exported within the supported XFDF limits.') }
  }
  return <section className="forms-field forms-data" aria-label="Form data exchange">
    <button type="button" className="btn-ghost" aria-expanded={open} aria-controls="form-data-options"
      disabled={disabled} onClick={() => { clear(); setOpen(!open) }}>{open ? 'Hide' : 'Show'} form data exchange (XFDF)</button>
    {open ? <div id="form-data-options">
      <h3>Import or export form answers</h3>
      <p className="panel-hint">Only the supported UTF-8 XFDF single-value subset is accepted. Field names must match exactly. Read-only or unsupported fields and unset radio/dropdown choices are not exported. FDF, CSV, annotations and document references are not supported. Nothing is sent to a server.</p>
      <label>Choose XFDF data file <input type="file" style={{ display: 'block', maxWidth: '100%' }} accept=".xfdf,application/vnd.adobe.xfdf" disabled={disabled}
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importFile(file) }}/></label>
      {reading ? <p role="status">Reading form values…</p> : null}
      {mapping.length ? <>
        <h4>Review imported values</h4>
        <p className="panel-hint">{edits.length} changed field{edits.length === 1 ? '' : 's'} ready. Skipped fields retain the current answer. Review matching names and types before applying; XFDF does not declare field types.</p>
        <ul style={{ maxHeight: '15rem', overflow: 'auto', paddingInlineStart: '1.25rem', overflowWrap: 'anywhere' }} aria-label="Field mapping">
          {mapping.map((row, i) => <li key={i}>
            <strong>{row.name}</strong> ({fields.find(field => field.name === row.name)?.kind ?? 'unknown field'})<br/>
            <span>Imported: {row.value || '(empty)'}</span><br/><span>{row.status}</span>
          </li>)}
        </ul>
        <button type="button" className="btn-primary" disabled={disabled || !edits.length} onClick={() => {
          onApply(edits); setEntries([]); setStatus(`${edits.length} imported field${edits.length === 1 ? '' : 's'} applied. Review the fields before preparing a PDF.`)
        }}>Apply matching values</button>{' '}
        <button type="button" className="btn-ghost" onClick={clear}>Discard imported values</button>
      </> : null}
      <p className="panel-hint">Export downloads your current supported answers, including unsaved edits.</p>
      <button type="button" className="btn-ghost" disabled={disabled} onClick={exportFile}>Download current values (XFDF)</button>
      {error ? <p role="alert" className="file-error">{error}</p> : null}
      {status ? <p role="status">{status}</p> : null}
    </div> : null}
  </section>
}
