import { useId, useRef, useState } from 'react'
import { createSupportReport, PUBLIC_REPORT_WARNING, type SupportReportFields } from '../lib/supportReport'

const copy = {
  en: {
    title: 'Review bug-report details',
    help: 'Nothing is copied or sent automatically. Edit the text before copying.',
    label: 'Report text', copy: 'Copy report text', copied: 'Report text copied. Nothing was sent.',
    failed: 'Copy was unavailable. Select the reviewed text and copy it manually.',
    warning: PUBLIC_REPORT_WARNING,
  },
  de: {
    title: 'Angaben zum Fehlerbericht prüfen',
    help: 'Es wird nichts automatisch kopiert oder gesendet. Bearbeite den Text vor dem Kopieren.',
    label: 'Berichtstext', copy: 'Berichtstext kopieren', copied: 'Berichtstext kopiert. Es wurde nichts gesendet.',
    failed: 'Kopieren war nicht möglich. Markiere den geprüften Text und kopiere ihn manuell.',
    warning: 'Öffentliche GitHub-Berichte sind für alle sichtbar. Verwende nur künstliche Beispiele und teile keine privaten Dateien, Dateinamen, Inhalte, Passwörter, Bildschirmfotos oder unbearbeiteten Protokolle.',
  },
} as const

/** Draft UI: mount a fresh instance when the reviewed tool/error context changes. */
export function SupportReportPreview({ fields, locale }: { fields: SupportReportFields; locale: keyof typeof copy }) {
  const id = useId()
  const labels = copy[locale]
  const [report, setReport] = useState(() => createSupportReport(fields))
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
    <section aria-labelledby={id + '-title'}>
      <h2 id={id + '-title'}>{labels.title}</h2>
      <p id={id + '-warning'}>{labels.warning}</p>
      <p id={id + '-help'}>{labels.help}</p>
      <label htmlFor={id + '-text'}>{labels.label}</label>
      <textarea id={id + '-text'} ref={box} lang="en" rows={10} value={report} readOnly={busy}
        aria-describedby={id + '-warning ' + id + '-help'}
        onChange={event => { setReport(event.target.value); setStatus(null) }} />
      <button type="button" disabled={busy || report.trim().length === 0} onClick={() => void copyReviewed()}>
        {labels.copy}
      </button>
      <p role="status">{status ? labels[status] : ''}</p>
    </section>
  )
}
