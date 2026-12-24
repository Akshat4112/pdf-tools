import { useId, useRef, useState } from 'react'
import { publicReportWarning, type SupportReportLocale } from '../lib/supportReport'
import { supportReportCopy } from '../lib/supportReportCopy'
import '../styles/supportReport.css'

export default function SupportReportEditor({ locale, initialReport }: { locale: SupportReportLocale; initialReport: string }) {
  const id = useId()
  const labels = supportReportCopy[locale]
  const [report, setReport] = useState(initialReport)
  const [status, setStatus] = useState<'copied' | 'failed' | null>(null)
  const [busy, setBusy] = useState(false)
  const copying = useRef(false)
  const box = useRef<HTMLTextAreaElement>(null)

  async function copyReviewed() {
    if (copying.current || report.trim().length === 0) return
    copying.current = true
    setBusy(true)
    setStatus(null)
    try {
      await navigator.clipboard.writeText(report)
      setStatus('copied')
    } catch {
      box.current?.focus()
      box.current?.select()
      setStatus('failed')
    } finally {
      copying.current = false
      setBusy(false)
    }
  }

  return (
    <section className="support-report-editor" lang={locale} aria-labelledby={id + '-title'}>
      <h2 id={id + '-title'}>{labels.title}</h2>
      <p id={id + '-warning'}>{publicReportWarning(locale)}</p>
      <p id={id + '-help'}>{labels.help}</p>
      <label htmlFor={id + '-text'}>{labels.label}</label>
      <textarea id={id + '-text'} ref={box} rows={10} value={report} readOnly={busy} spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off"
        aria-describedby={id + '-warning ' + id + '-help'}
        onChange={event => { setReport(event.target.value); setStatus(null) }} />
      <button className="btn-primary" type="button" disabled={busy || report.trim().length === 0} onClick={() => void copyReviewed()}>
        {labels.copy}
      </button>
      <p role="status">{status ? labels[status] : ''}</p>
      <p>{labels.linkHelp}</p>
      <a href="https://github.com/Akshat4112/pdf-tools/issues/new?template=bug_report.yml" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{labels.link}</a>
    </section>
  )
}
