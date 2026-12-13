import { useId, useRef, useState } from 'react'
import { createSupportReport, publicReportWarning, type SupportReportFields, type SupportReportLocale } from '../lib/supportReport'

const copy = {
  en: {
    title: 'Review bug-report details',
    help: 'Nothing is copied or sent automatically. Edit the text before copying.',
    label: 'Report text', copy: 'Copy report text', copied: 'Report text copied. Nothing was sent.',
    failed: 'Copy was unavailable. Select the reviewed text and copy it manually.',
  },
  de: {
    title: 'Angaben zum Fehlerbericht prüfen',
    help: 'Es wird nichts automatisch kopiert oder gesendet. Bearbeite den Text vor dem Kopieren.',
    label: 'Berichtstext', copy: 'Berichtstext kopieren', copied: 'Berichtstext kopiert. Es wurde nichts gesendet.',
    failed: 'Kopieren war nicht möglich. Markiere den geprüften Text und kopiere ihn manuell.',
  },
  es: {
    title: 'Revisar los datos del informe de error',
    help: 'No se copia ni se envía nada automáticamente. Edita el texto antes de copiarlo.',
    label: 'Texto del informe', copy: 'Copiar el texto del informe', copied: 'Texto copiado. No se ha enviado nada.',
    failed: 'No se pudo copiar. Selecciona y copia manualmente el texto revisado.',
  },
} as const

/** Unmount when the review session closes; changed public diagnostics reset the draft. */
export function SupportReportPreview({ fields, locale }: { fields: SupportReportFields; locale: SupportReportLocale }) {
  const initialReport = createSupportReport(fields, locale)
  // Key only on the formatter's allowlisted, public text, never user edits or raw fields.
  return <SupportReportEditor key={locale + '\n' + initialReport} locale={locale} initialReport={initialReport} />
}

function SupportReportEditor({ locale, initialReport }: { locale: SupportReportLocale; initialReport: string }) {
  const id = useId()
  const labels = copy[locale]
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
    <section lang={locale} aria-labelledby={id + '-title'}>
      <h2 id={id + '-title'}>{labels.title}</h2>
      <p id={id + '-warning'}>{publicReportWarning(locale)}</p>
      <p id={id + '-help'}>{labels.help}</p>
      <label htmlFor={id + '-text'}>{labels.label}</label>
      <textarea id={id + '-text'} ref={box} rows={10} value={report} readOnly={busy}
        aria-describedby={id + '-warning ' + id + '-help'}
        onChange={event => { setReport(event.target.value); setStatus(null) }} />
      <button type="button" disabled={busy || report.trim().length === 0} onClick={() => void copyReviewed()}>
        {labels.copy}
      </button>
      <p role="status">{status ? labels[status] : ''}</p>
    </section>
  )
}
