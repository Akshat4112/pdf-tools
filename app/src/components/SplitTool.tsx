import { useLocale } from '../i18n'
/**
 * Split PDF tool screen — PT-CORE-005.
 *
 * Composes the PT-CORE-004 flow with the shared screens:
 * - S1/S2: single-PDF FileSelection (PT-UX-002)
 * - configure: split mode (ranges / every N / one per page / odd/even) with live
 *   preview of the resulting parts (PT-PD-002 §4: understand before run)
 * - S4: PreviewPanel states the part count and coverage before confirming
 * - S5/S6/S7: shared processing/result/failure panels; result is the ZIP
 * Session lifecycle per PT-PD-003: memory-only; Start over clears everything.
 */

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import {
  CancelledPanel,
  FailurePanel,
  ProcessingPanel,
  PreviewPanel,
  ResultPanel,
} from './ToolScreens'
import { phaseFromJobState } from './screenPhase'
import { startSplit, resolveSplitGroups, type SplitMode, type SplitOutcome } from '../tools/splitFlow'
import { validateMaxSplitBytes } from '../tools/splitBySize'
import { formatPageCopyGuardMessage, pageCopyLimitations } from '../engines/pageCopyGuard'
import { FileSession } from '../session/fileSession'
import { getTool, toolError, type ToolError } from '../registry'
import type { Job, JobProgress, JobState } from '../jobs/orchestrator'
import type { VerifiedOutput } from '../outputs/verify'
import { BookmarkSplitTool } from './BookmarkSplitTool'
const TextRuleSplitTool = lazy(() => import('./TextRuleSplitTool'))

const MODES: Array<{ id: SplitMode; label: string; hint: string }> = [
  { id: 'ranges', label: 'Custom ranges', hint: 'e.g. 1-5, 8, 12-30 — one PDF per range' },
  { id: 'every', label: 'Every N pages', hint: 'fixed-size chunks covering the whole document' },
  { id: 'single', label: 'One file per page', hint: 'every page becomes its own PDF' },
  { id: 'odd-even', label: 'Odd and even pages', hint: 'by physical position, starting at page 1' },
  { id: 'max-size', label: 'Maximum file size', hint: 'measure output bytes without recompressing pages' },
]

export function SplitTool({ onExit }: { onExit?: () => void }) {
  const {locale}=useLocale()
  const [view,setView]=useState<'ordinary'|'bookmarks'|'text-rule'>('ordinary')
  const [returned,setReturned]=useState<'bookmarks'|'text-rule'|null>(null)
  const goBack=()=>{setReturned(view==='ordinary'?null:view);setView('ordinary')}
  if(view==='bookmarks')return <BookmarkSplitTool onExit={onExit} onBack={goBack}/>
  if(view==='text-rule')return <Suspense fallback={<p role="status">{locale==='de'?'Textregel wird geladen …':locale==='es'?'Cargando regla de texto…':'Loading text rule…'}</p>}><TextRuleSplitTool onBack={goBack} onExit={onExit}/></Suspense>
  return <OrdinarySplitTool onExit={onExit} onBookmarks={()=>setView('bookmarks')} onTextRule={()=>setView('text-rule')} restoreModeFocus={returned}/>
}

function OrdinarySplitTool({ onExit, onBookmarks, onTextRule, restoreModeFocus }: { onExit?: () => void; onBookmarks(): void; onTextRule():void; restoreModeFocus:'bookmarks'|'text-rule'|null }) {
  const { locale, t } = useLocale()
  const german = locale === 'de'
  const splitText = (en: string, de: string) => german ? de : t(en)
  const sizeText = (en: string, de: string, es: string) => german ? de : locale === 'es' ? es : en
  const tool = getTool('split')
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [mode, setMode] = useState<SplitMode>('ranges')
  const [rangesExpr, setRangesExpr] = useState('')
  const [everyN, setEveryN] = useState(1)
  const [maxPartBytes, setMaxPartBytes] = useState('5000000')
  const job = useRef<Job<never, VerifiedOutput> | null>(null)
  const active = useRef(true)
  const [state, setState] = useState<JobState | null>(null)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [result, setResult] = useState<SplitOutcome[] | null>(null)
  const [error, setError] = useState<ToolError | null>(null)

  const session = useMemo(() => new FileSession(), [])
  useEffect(() => {
    active.current = true
    return () => { active.current = false; job.current = null; session.resetSession() }
  }, [session])

  const bookmarkButton = useRef<HTMLButtonElement>(null)
  const textRuleButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (restoreModeFocus==='bookmarks') bookmarkButton.current?.focus(); else if(restoreModeFocus==='text-rule')textRuleButton.current?.focus() }, [restoreModeFocus])
  const selected = files.find((f) => !f.error)
  const phase = phaseFromJobState(state)

  // Inspect each selected file once. Editing mode parameters only recomputes
  // the pure page plan; no new PDF.js worker is opened on each keystroke.
  const [inspected, setInspected] = useState<{ id: number; pageCount?: number; error?: ToolError } | null>(null)
  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    void (async () => {
      try {
        const { openDocument } = await import('../engines/pdfjs')
        const doc = await openDocument(selected.bytes, { signal: controller.signal })
        const pageCount = doc.numPages
        await doc.destroy()
        if (!controller.signal.aborted) setInspected({ id: selected.id, pageCount })
      } catch (error) {
        if (!controller.signal.aborted) {
          const known = error as ToolError
          setInspected({ id: selected.id, error: known?.code?.startsWith('E-') ? known : toolError('E-INPUT-03', 'This file could not be read as a PDF.', 'retry-file') })
        }
      }
    })()
    return () => controller.abort()
  }, [selected])

  interface SplitPlan {
    pageCount?: number
    groups?: number[][]
    maxPartBytes?: number
    warning?: string
    error?: ToolError
  }
  const plan = useMemo((): SplitPlan | null => {
    if (!selected || inspected?.id !== selected.id) return null
    if (inspected.error) return { error: inspected.error }
    const pageCount = inspected.pageCount
    if (!pageCount) return null
    try {
      if (mode === 'max-size') {
        return { pageCount, maxPartBytes: validateMaxSplitBytes(Number(maxPartBytes)) }
      }
      const groups = resolveSplitGroups({
        file: { displayName: selected.displayName, bytes: selected.bytes },
        mode, rangesExpr, everyN,
      }, pageCount)
      if (mode === 'ranges' && groups.length === 1) return { pageCount, groups, warning: 'One range produces a single file — add another range or use Extract pages.' }
      return { pageCount, groups }
    } catch (error) { return { error: error as ToolError } }
  }, [selected, inspected, mode, rangesExpr, everyN, maxPartBytes])

  const run = useCallback(() => {
    if (!selected || !plan || plan.error || plan.warning || (mode === 'max-size' ? !plan.maxPartBytes : !plan.groups?.length)) return
    const old = job.current
    job.current = null
    old?.cancel()
    session.resetSession()
    setError(null)
    setResult(null)
    setProgress({ fraction: 0 })
    const j = startSplit(
      {
        file: { displayName: selected.displayName, bytes: selected.bytes },
        mode,
        rangesExpr: mode === 'ranges' ? rangesExpr : undefined,
        everyN: mode === 'every' ? everyN : undefined,
        maxPartBytes: mode === 'max-size' ? Number(maxPartBytes) : undefined,
      },
      {
        onProgress: value => { if (active.current && job.current === j) setProgress(value) },
        onState: () => { if (active.current && job.current === j) setState(j.state) },
      },
    )
    session.jobs.track(j)
    void j.completion.then(() => {
      if (!active.current || job.current !== j) return
      if (j.state === 'done' && j.result) setResult([j.result])
      if (j.state === 'failed' && j.error) setError(j.error)
    })
    job.current = j as unknown as Job<never, VerifiedOutput>
    setState(j.state)
  }, [selected, mode, rangesExpr, everyN, maxPartBytes, session, plan])

  const download = useCallback(
    (out: VerifiedOutput) => {
      const stored = session.listOutputs().find(item => item.name === out.name) ?? session.addOutput(out.name, out.mimeType, out.bytes)
      const url = session.objectUrlFor(stored.id)
      const a = document.createElement('a')
      a.href = url
      a.download = stored.name
      a.click()
    },
    [session],
  )

  const adjust = useCallback(() => {
    const old = job.current
    job.current = null
    old?.cancel()
    session.resetSession()
    setState(null)
    setResult(null)
    setError(null)
    setProgress({ fraction: 0 })
  }, [session])

  const reset = useCallback(() => {
    adjust()
    setFiles([])
    setInspected(null)
  }, [adjust])

  const canRun =
    Boolean(selected && plan && !plan.error && !plan.warning && (mode === 'max-size' ? plan.maxPartBytes : (plan.groups?.length ?? 0) > 0))

  function formatSizeError(message: string) {
    if (message === 'This PDF contains a digital signature indicator. Use an unsigned copy.') return sizeText(message, 'Diese PDF-Datei enthält Hinweise auf eine digitale Signatur. Verwende eine unsignierte Kopie.', 'Este PDF contiene un indicio de firma digital. Usa una copia sin firma.')
    if (message === 'The PDF source stream or object structure cannot be safely rewritten. Choose a different PDF.') return sizeText(message, 'Die Quelldaten oder Objektstruktur können nicht sicher neu geschrieben werden. Wähle eine andere PDF-Datei.', 'No se pueden reescribir de forma segura los datos o la estructura del PDF original. Elige otro PDF.')
    if (message === 'The size-bounded split did not pass independent page-content verification.') return sizeText(message, 'Die größenbegrenzte Teilung hat die unabhängige Prüfung der Seiteninhalte nicht bestanden.', 'La división por tamaño no superó la verificación independiente del contenido de las páginas.')
    if (message === 'The PDF page-content preservation check exceeds the supported inspection limit.') return sizeText(message, 'Die Prüfung der Seiteninhalte überschreitet das unterstützte Prüflimit.', 'La comprobación de conservación del contenido supera el límite compatible.')
    if (message === 'Enter a whole number from 1 to 52428800 bytes.') return sizeText(message, 'Gib eine ganze Zahl zwischen 1 und 52428800 Byte ein.', 'Introduce un número entero entre 1 y 52428800 bytes.')
    if (message === 'Could not verify the source page count.') return sizeText(message, 'Die Seitenzahl der Quelldatei konnte nicht geprüft werden.', 'No se pudo verificar el número de páginas del PDF original.')
    if (message === 'Could not verify the size-bounded split.') return sizeText(message, 'Die größenbegrenzte Teilung konnte nicht geprüft werden.', 'No se pudo verificar la división por tamaño.')
    if (message === 'The combined PDF parts exceed the 50 MiB output limit. Use a larger maximum part size or a smaller source PDF.') {
      return sizeText(message, 'Die PDF-Teile überschreiten zusammen 50 MiB. Wähle eine größere maximale Dateigröße oder ein kleineres Original.', 'Las partes PDF superan en total 50 MiB. Elige un tamaño máximo por archivo mayor o un PDF original más pequeño.')
    }
    const match = /^Page (\d+) alone needs (\d+) bytes, above the (\d+)-byte limit\. Increase the limit or use a separately compressed copy\.$/.exec(message)
    return match ? sizeText(message, `Seite ${match[1]} allein benötigt ${match[2]} Byte, mehr als das Limit von ${match[3]} Byte. Erhöhe das Limit oder nutze eine separat komprimierte Kopie.`, `La página ${match[1]} por sí sola necesita ${match[2]} bytes, por encima del límite de ${match[3]} bytes. Aumenta el límite o usa una copia comprimida por separado.`) : formatPageCopyGuardMessage(message, locale)
  }
  const modeFieldInvalid = plan?.error !== undefined
  const paritySummary = plan?.groups && mode === 'odd-even'
    ? plan.groups.length === 1
      ? splitText('One odd-pages PDF in a ZIP. There are no even pages.', 'Eine PDF mit ungeraden Seiten in einer ZIP-Datei. Es gibt keine geraden Seiten.')
      : splitText('Two PDFs in one ZIP: odd pages and even pages.', 'Zwei PDFs in einer ZIP-Datei: ungerade und gerade Seiten.')
    : undefined
  const parityDetails = paritySummary && plan?.groups
    ? [
        ...plan.groups.map((group, i) => {
          const label = i === 0 ? splitText('Odd', 'Ungerade') : splitText('Even', 'Gerade')
          const list = group.length <= 6 ? group.join(', ') : `${group.slice(0, 3).join(', ')}, …, ${group.at(-1)}`
          return `${label}: ${list} (${group.length} ${group.length === 1 ? splitText('page', 'Seite') : splitText('pages', 'Seiten')})`
        }),
        splitText('Uses page positions, not printed numbers or custom page labels.', 'Maßgeblich ist die Seitenposition, nicht die gedruckte Seitenzahl oder die PDF-Seitenbezeichnung.'),
      ]
    : undefined

  return (
    <div className="tool-screen">
      <header className="tool-header">
        <h1 className="tool-heading">{t(tool.title)}</h1>
        <p className="tool-subtitle">{t(tool.description)}</p>
      </header>

      {phase === 'configure' || phase === 'preview' ? (
        <>
          {!files.length ? <><button ref={bookmarkButton} type="button" className="btn-ghost" onClick={onBookmarks}>{locale==='de'?'Stattdessen nach Lesezeichen teilen':locale==='es'?'Dividir por marcadores en su lugar':'Split by bookmarks instead'}</button><button ref={textRuleButton} type="button" className="btn-ghost" onClick={onTextRule}>{locale==='de'?'Nach Textregel teilen oder umbenennen':locale==='es'?'Dividir o renombrar por regla de texto':'Split or rename by text rule instead'}</button></> : null}
          <FileSelection
            expected="pdf"
            multiple={false}
            files={files}
            onChange={setFiles}
          />

          {selected ? (
            <section className="panel" aria-label={t('Split configuration')}>
              <h2 className="panel-title">{t("How should it be split?")}</h2>
              <p className="panel-hint">{pageCopyLimitations(locale)}</p>
              <div className="split-modes" role="radiogroup" aria-label={t('Split mode')}>
                {MODES.map((m) => (
                  <label key={m.id} className={`split-mode${mode === m.id ? ' is-active' : ''}`}>
                    <input
                      type="radio"
                      name="split-mode"
                      value={m.id}
                      checked={mode === m.id}
                      onChange={() => setMode(m.id)}
                    />
                    <span>{m.id === 'odd-even' ? splitText(m.label, 'Ungerade und gerade Seiten') : m.id === 'max-size' ? sizeText(m.label, 'Maximale Dateigröße', 'Tamaño máximo de archivo') : t(m.label)}</span>
                    <small>{m.id === 'odd-even' ? splitText(m.hint, 'nach Seitenposition, beginnend bei Seite 1') : m.id === 'max-size' ? sizeText(m.hint, 'Ausgabegröße messen, ohne Seiten erneut zu komprimieren', 'Medir el tamaño de salida sin volver a comprimir las páginas') : t(m.hint)}</small>
                  </label>
                ))}
              </div>

              {mode === 'ranges' ? (
                <div className="split-field">
                  <label htmlFor="split-ranges">{t("Ranges (comma separated)")}</label>
                  <input
                    id="split-ranges"
                    type="text"
                    inputMode="numeric"
                    placeholder="1-5, 8, 12-30"
                    value={rangesExpr}
                    onChange={(e) => setRangesExpr(e.target.value)}
                    aria-invalid={modeFieldInvalid}
                  />
                </div>
              ) : null}

              {mode === 'max-size' ? (
                <div className="split-field">
                  <label htmlFor="split-max-bytes">{sizeText('Maximum bytes per PDF', 'Maximale Größe pro PDF (Byte)', 'Máximo de bytes por PDF')}</label>
                  <input id="split-max-bytes" type="number" inputMode="numeric" min={1} max={52428800} step={1}
                    value={maxPartBytes} onChange={event => setMaxPartBytes(event.target.value)} aria-invalid={modeFieldInvalid} aria-describedby="split-max-hint"/>
                  <p className="panel-hint" id="split-max-hint">{sizeText(
                    'Example: 5000000 bytes = 5 MB. The limit applies to each PDF, not the ZIP. Combined PDF parts cannot exceed 50 MiB.',
                    'Beispiel: 5000000 Byte = 5 MB. Das Limit gilt je PDF, nicht für die ZIP-Datei. Alle PDF-Teile zusammen dürfen 50 MiB nicht überschreiten.',
                    'Ejemplo: 5000000 bytes = 5 MB. El límite se aplica a cada PDF, no al ZIP. Todas las partes PDF juntas no pueden superar 50 MiB.')}</p>
                </div>
              ) : null}
              {mode === 'every' ? (
                <div className="split-field">
                  <label htmlFor="split-every">{t("Pages per file")}</label>
                  <input
                    id="split-every"
                    type="number"
                    min={1}
                    max={plan?.pageCount ?? 300}
                    value={everyN}
                    onChange={(e) => setEveryN(Math.max(1, Number(e.target.value) || 1))}
                  />
                </div>
              ) : null}
            </section>
          ) : null}

          <PreviewPanel
            title={t("Split preview")}
            summary={
              !selected
                ? 'Select a PDF to split. It is processed entirely on your device.'
                : plan?.error
                  ? formatSizeError(plan.error.message)
                  : plan?.warning
                    ? plan.warning
                    : plan
                      ? mode === 'max-size' ? sizeText(
                        `All ${plan.pageCount} pages in order. Each PDF is at most ${plan.maxPartBytes} bytes. The exact part count is determined during processing.`,
                        `Alle ${plan.pageCount} Seiten in Reihenfolge. Jede PDF-Datei hat maximal ${plan.maxPartBytes} Byte. Die Anzahl der Teile wird bei der Verarbeitung ermittelt.`,
                        `Las ${plan.pageCount} páginas en orden. Cada PDF tendrá como máximo ${plan.maxPartBytes} bytes. El número exacto de partes se determina al procesar.`) : paritySummary ?? `${plan.groups?.length ?? 0} file${(plan.groups?.length ?? 0) === 1 ? '' : 's'} from a ${plan.pageCount}-page document, zipped into one download.`
                      : 'Reading the document…'
                    }
                    details={
                    mode === 'max-size' && plan && !plan.error ? [sizeText(
                      'If a single page cannot fit, no download is produced. Pages are not recompressed; the split does not minimize the number of files.',
                      'Passt eine einzelne Seite nicht, wird kein Download erstellt. Seiten werden nicht erneut komprimiert; die Anzahl der Dateien wird nicht minimiert.',
                      'Si una sola página no cabe, no se genera una descarga. Las páginas no se vuelven a comprimir y la división no minimiza el número de archivos.')] :
                    plan && !plan.error && !plan.warning && plan.groups
                    ? parityDetails ?? [
                        `Parts: ${plan.groups.map((g: number[]) => (g.length === 1 ? `${g[0]}` : `${g[0]}–${g[g.length - 1]}`)).join(', ')}`,
                        'A new ZIP is created; your original stays untouched.',
                      ]
                    : undefined
                    }
            actionLabel={mode === 'odd-even' ? t('Split PDF') : 'Split PDF'}
            onConfirm={run}
            disabled={!canRun}
            disabledReason={
              !selected
                ? 'No file selected yet.'
                : plan?.error
                  ? 'Fix the split configuration above.'
                  : plan?.warning
                    ? 'This configuration would not split anything.'
                    : 'Reading the document…'
            }
            onCancel={onExit}
          />
        </>
      ) : null}

      {phase === 'processing' ? (
        <ProcessingPanel label="Splitting your PDF" progress={progress} onCancel={() => job.current?.cancel()} />
      ) : null}

      {phase === 'result' && result ? (
        <>
          <ResultPanel outputs={result} onDownload={download} onRetry={adjust} retryLabel="Adjust settings" onContinue={onExit} onReset={reset} />
          {result[0]?.partReceipts ? <section className="panel" aria-label={sizeText('Verified PDF parts', 'Geprüfte PDF-Teile', 'Partes PDF verificadas')}>
            <h2 className="panel-title">{sizeText('Verified PDF parts', 'Geprüfte PDF-Teile', 'Partes PDF verificadas')}</h2>
            <p className="panel-hint">{sizeText(`Limit: ${result[0].maxPartBytes} bytes per PDF; the ZIP itself may be larger.`, `Limit: ${result[0].maxPartBytes} Byte je PDF; die ZIP-Datei selbst kann größer sein.`, `Límite: ${result[0].maxPartBytes} bytes por PDF; el ZIP puede ser mayor.`)}</p>
            <ul className="panel-details">{result[0].partReceipts.map(part => <li key={part.name}>
              {part.name} · {sizeText('Pages', 'Seiten', 'Páginas')} {part.firstPage}–{part.lastPage} · {part.actualBytes} {sizeText('bytes', 'Byte', 'bytes')}
            </li>)}</ul>
          </section> : null}
        </>
      ) : null}

      {phase === 'failed' && error ? (
        <FailurePanel error={error} formatError={formatSizeError} onRetry={adjust} onReset={reset} />
      ) : null}

      {phase === 'cancelled' ? <CancelledPanel onReset={reset} onAdjust={adjust} /> : null}
    </div>
  )
}
