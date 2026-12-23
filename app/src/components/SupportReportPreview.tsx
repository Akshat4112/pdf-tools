import { Component, lazy, Suspense, useContext, useId, useState, type ReactNode } from 'react'
import { useLocale } from '../i18n'
import { SupportReportToolContext } from '../lib/supportReportContext'
import type { ErrorCode } from '../registry'
import { createSupportReport, type SupportReportFields, type SupportReportLocale } from '../lib/supportReport'
import { supportReportCopy } from '../lib/supportReportCopy'

const SupportReportEditor = lazy(() => import('./SupportReportEditor'))


/** Explicit disclosure; closing or changing the tool/error discards the in-memory draft. */
export function SupportReportControl({ errorCode }: { errorCode?: ErrorCode }) {
  const toolId = useContext(SupportReportToolContext)
  const { locale } = useLocale()
  return toolId ? <SupportReportDisclosure key={toolId + ':' + locale + ':' + (errorCode ?? '')} toolId={toolId} errorCode={errorCode} locale={locale} /> : null
}

function SupportReportDisclosure({ toolId, errorCode, locale }: { toolId: string; errorCode?: ErrorCode; locale: SupportReportLocale }) {
  const id = useId()
  const labels = supportReportCopy[locale]
  const [open, setOpen] = useState(false)
  return <div lang={locale} style={{ marginBlock: 12, maxWidth: "74ch", minWidth: 0 }}>
    <button className="btn-ghost" type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      {open ? labels.close : errorCode ? labels.errorOpen : labels.open}
    </button>
    <div id={id} hidden={!open}>
      {open ? <ReportLoadBoundary message={labels.loadFailed}><Suspense fallback={<p role="status">{labels.loading}</p>}><SupportReportPreview fields={{ toolId, errorCode }} locale={locale} /></Suspense></ReportLoadBoundary> : null}
    </div>
  </div>
}

/** A failed optional module must never unmount the document workspace. */
class ReportLoadBoundary extends Component<{ message: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? <p role="status">{this.props.message}</p> : this.props.children }
}

export function SupportReportPreview({ fields, locale }: { fields: SupportReportFields; locale: SupportReportLocale }) {
  const initialReport = createSupportReport(fields, locale)
  // Key only on the formatter's allowlisted, public text, never user edits or raw fields.
  return <SupportReportEditor key={locale + '\n' + initialReport} locale={locale} initialReport={initialReport} />
}
