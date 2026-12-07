import { useLocale } from '../i18n'
/**
 * File selection workspace — PT-UX-002.
 *
 * The shared S1/S2 component (PT-PD-002 §3) every tool embeds:
 * - accessible file picker + drag/drop target (keyboard and touch complete)
 * - per-file rows with sanitized display names rendered as TEXT (never markup)
 * - validation runs on selection (PT-FND-006) and failures are marked with
 *   reason + Remove, never blocking other files
 * - measured limits displayed up front (PT-SP-002 §3)
 * - reorder (merge order) by pointer buttons and keyboard
 * - Clear files wired to the session reset (PT-PD-003 §5)
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type Ref } from 'react'
import { QUOTAS, toolError, type InputKind } from '../registry'
import { formatBytes } from './format'
import { validateSelection, type InputKind as ValidateKind } from '../validation/validate'
import type { ToolError } from '../registry'
import { sanitizeFileName } from '../session/fileSession'

/** registry per-file kind -> validator expectation */
function toValidateKind(kind: InputKind): ValidateKind {
  return kind === 'pdf' ? 'pdf' : 'image'
}

export interface WorkspaceFile {
  id: number
  displayName: string
  bytes: Uint8Array
  sizeLabel: string
  error?: ToolError
}

let nextWspId = 1

interface FileSelectionProps {
  expected: InputKind
  multiple: boolean
  files: WorkspaceFile[]
  onChange(files: WorkspaceFile[]): void
  pickerButtonRef?: Ref<HTMLButtonElement>
  /** i18n hook point (PT-UX-005); defaults en */
  labels?: Partial<FileSelectionLabels>
  /** Optional tool-local rendering of safe error messages. */
  formatError?: (message: string) => string
  /** Optional tool-specific PDF guidance in place of the shared warning. */
  pdfNotice?: string
  /** Read-only inspection can report locked PDFs without unlocking. */
  allowEncrypted?: boolean
  maxFiles?: number
  maxTotalBytes?: number
  /** A validated single file can replace the full dropzone with a compact row. */
  compactSingle?: { file: WorkspaceFile; onSelectionStart(): void }
  /** Opt in only within the Images-to-PDF picker. No clipboard API or document listener. */
  pasteImages?: { label: string; hint: string; unsupported: string; skipped: string }
}

export interface FileSelectionLabels {
  dropzone: string
  browse: string
  clear: string
  limits: string
  moveUp: string
  moveDown: string
  remove: string
  emptyHint: string
}

const DEFAULT_LABELS: FileSelectionLabels = {
  dropzone: 'Drop files here',
  browse: 'Choose files',
  clear: 'Clear files',
  limits: `Up to ${QUOTAS.maxInputBytes / (1024 * 1024)} MiB per file · ${QUOTAS.maxPages} pages · processed locally`,
  moveUp: 'Move earlier',
  moveDown: 'Move later',
  remove: 'Remove this file',
  emptyHint: 'No files selected yet.',
}

function formatLimit(maxBytes: number): string {
  return `Up to ${Math.round(maxBytes / (1024 * 1024))} MiB per file · ${QUOTAS.maxPages} pages · processed locally`
}

export function FileSelection({
  expected,
  multiple,
  files,
  onChange,
  pickerButtonRef,
  labels: labelOverrides,
  formatError,
  pdfNotice,
  allowEncrypted = false,
  maxFiles,
  maxTotalBytes,
  pasteImages,
  compactSingle,
}: FileSelectionProps) {
  const { t, locale } = useLocale()
  const labels = { ...DEFAULT_LABELS, ...labelOverrides }
  const [dragActive, setDragActive] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const generation = useRef(0)
  const mounted = useRef(true)
  const [selectionError, setSelectionError] = useState<ToolError | null>(null)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const previousFiles = useRef(files)
  useLayoutEffect(() => { if (previousFiles.current !== files) { generation.current++; previousFiles.current = files } }, [files])
  const change = (next: WorkspaceFile[]) => { generation.current++; setSelectionError(null); onChange(next) }

  const limitsLine = useMemo(() => formatLimit(QUOTAS.maxInputBytes), [])

  const ingest = useCallback(
    (incoming: Array<{ name: string; bytes: Uint8Array; error?: ToolError; size?: number }>) => {
      if (incoming.length === 0) return
      const outcomes = validateSelection(incoming, toValidateKind(expected), { allowEncrypted })
      const accepted: WorkspaceFile[] = []
      for (const o of outcomes) {
        const src = incoming[o.index]
        accepted.push({
          id: nextWspId++,
          displayName: o.ok ? o.meta!.displayName : sanitizeFileName(src.name),
          bytes: src.bytes,
          sizeLabel: formatBytes(src.size ?? src.bytes.byteLength),
          error: src.error ?? (o.ok ? undefined : o.error),
        })
      }
      // multiple=false keeps only the newest valid file (single-file tools)
      const next = multiple ? [...files, ...accepted] : accepted.slice(-1)
      onChange(next)
    },
    [expected, files, multiple, onChange, allowEncrypted],
  )

  const readFiles = async (list: File[], warning: ToolError | null = null) => {
    const token = ++generation.current
    compactSingle?.onSelectionStart()
    setSelectionError(warning)
    if (maxFiles && list.length + files.length > maxFiles) {
      setSelectionError(toolError('E-INPUT-04', locale === 'de' ? `Wähle höchstens ${maxFiles} Dateien. Entferne Dateien oder wähle eine kleinere Auswahl.` : `Choose at most ${maxFiles} files. Remove files or choose a smaller batch.`, 'show-limits'))
      return
    }
    const readable = list.filter(f => f.size <= QUOTAS.maxInputBytes)
    if (maxTotalBytes && readable.reduce((sum,f) => sum + f.size, files.reduce((sum,f) => sum + f.bytes.length, 0)) > maxTotalBytes) {
      setSelectionError(toolError('E-INPUT-04', 'The selection exceeds 50 MiB in total. Choose fewer or smaller images.', 'show-limits'))
      return
    }
    const incoming: Array<{ name: string; bytes: Uint8Array; error?: ToolError; size?: number }> = []
    for (const file of list) {
      if (!mounted.current || token !== generation.current) return
      if (file.size > QUOTAS.maxInputBytes) {
        incoming.push({ name: file.name, size: file.size, bytes: new Uint8Array(), error: toolError('E-INPUT-04', 'This file exceeds 50 MiB. Choose a smaller file.', 'show-limits') })
        continue
      }
      try { incoming.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }) }
      catch { incoming.push({ name: file.name, size: file.size, bytes: new Uint8Array(), error: toolError('E-INPUT-03', 'This file could not be read. Choose it again.', 'retry-file') }) }
    }
    if (!mounted.current || token !== generation.current) return
    ingest(incoming)
  }

  const onInputChange = async (e: { target: { files: FileList | null } }) => {
    const list = e.target.files
    if (list) await readFiles(Array.from(list))
    if (mounted.current && inputRef.current) inputRef.current.value = ''
  }
  const onDrop = async (e: DragEvent) => {
    e.preventDefault()
    setDragActive(false)
    await readFiles(Array.from(e.dataTransfer.files))
  }
  const onImagePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    // Listen only on the focusable target. Never intercept paste on any descendant or editable control.
    if (!pasteImages || e.target !== e.currentTarget || e.defaultPrevented) return
    const transfer = e.clipboardData
    if (!transfer) return
    const clipboardFiles = Array.from(transfer.files)
    const candidates = clipboardFiles.length ? clipboardFiles : Array.from(transfer.items)
      .filter(item => item.kind === 'file').flatMap(item => {
        const file = item.getAsFile()
        return file ? [file] : []
      })
    const supported = candidates.filter(file => /^(?:image\/(?:png|jpe?g))$/i.test(file.type))
    if (!supported.length) {
      setSelectionError(toolError('E-INPUT-01', pasteImages.unsupported, 'show-formats'))
      return
    }
    e.preventDefault()
    const warning = supported.length < candidates.length
      ? toolError('E-INPUT-01', pasteImages.skipped, 'show-formats')
      : null
    void readFiles(supported, warning)
  }
  const remove = (id: number) => change(files.filter((f) => f.id !== id))
  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= files.length) return
    const next = [...files]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    change(next)
  }

  const validCount = files.filter((f) => !f.error).length
  const hasErrors = files.some((f) => f.error)

  return (
    <section
      className="workspace"
      aria-label={t("File selection")}
      onDragOver={(e) => {
        e.preventDefault()
        setDragActive(true)
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={onDrop}
    >
      <div className={`${compactSingle ? 'file-row forms-file-compact' : 'dropzone'}${dragActive ? ' is-active' : ''}${pasteImages ? ' clipboard-image-target' : ''}`}
        tabIndex={pasteImages ? 0 : undefined}
        role={pasteImages ? 'group' : undefined}
        aria-label={pasteImages?.label}
        onPaste={pasteImages ? onImagePaste : undefined}
      >
        {compactSingle ? <span className="file-name" title={compactSingle.file.displayName}>{compactSingle.file.displayName}</span> : null}
        {compactSingle ? null : <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 16V4m0 0l-4 4m4-4l4 4" />
          <path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
        </svg>}
        {compactSingle ? null : <p className="dropzone-hint">{t(labels.dropzone)}</p>}
        {pasteImages && <p className="dropzone-hint">{pasteImages.hint}</p>}
        <button
          ref={pickerButtonRef}
          type="button"
          className={compactSingle ? "btn-ghost" : "btn-primary"}
          onClick={() => {
            if (compactSingle) {
              generation.current++
              setSelectionError(null)
              compactSingle.onSelectionStart()
            }
            inputRef.current?.click()
          }}
        >
          {t(compactSingle ? 'Replace file' : labels.browse)}
        </button>
        {compactSingle ? <button type="button" className="btn-ghost" onClick={() => change([])}>{t(labels.clear)}</button> : null}
        <input
          ref={inputRef}
          type="file"
          className="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          multiple={multiple}
          // accept built from expected kind (registry contract)
          accept={expected === 'pdf' ? 'application/pdf,.pdf' : 'image/jpeg,image/png,.jpg,.jpeg,.png'}
          onChange={onInputChange}
          aria-label={t(compactSingle ? 'Replace file' : labels.browse)}
        />
      </div>

      {compactSingle ? null : <>
        <p className="limits-line">{t(labelOverrides?.limits ?? limitsLine)}</p>
        {expected === 'pdf' ? <p className="panel-hint">{t(pdfNotice ?? "Keep your original PDF. Exporting a modified copy can invalidate digital signatures; interactive forms, annotations, bookmarks and document metadata may not be preserved. Image exports contain pixels, not searchable text. Text export does not perform OCR or preserve page layout.")}</p> : null}
      </>}
      {selectionError ? <p className="file-error" role="alert">{t(formatError?.(selectionError.message) ?? selectionError.message)}</p> : null}

      {compactSingle ? null : files.length === 0 ? (
        <p className="workspace-empty" role="status">{t(labels.emptyHint)}</p>
      ) : (
        <>
          <p className="workspace-count" role="status">
            {validCount} {locale === 'de' ? 'von' : t('of')} {files.length} {locale === 'de' ? (files.length === 1 ? 'Datei bereit' : 'Dateien bereit') : t(files.length === 1 ? 'file ready' : 'files ready')}
            {hasErrors ? t(' — remove files marked with errors') : ''}
          </p>
          <ul className="file-list">
            {files.map((f, i) => (
              <li key={f.id} className={f.error ? 'file-row is-error' : 'file-row'}>
                <span className="file-index" aria-hidden="true">{i + 1}</span>
                <span className="file-name" title={f.displayName}>{f.displayName}</span>
                <span className="file-size">{f.sizeLabel}</span>
                {f.error ? (
                  <span className="file-error" role="alert">
                    {t(formatError?.(f.error.message) ?? f.error.message)}
                  </span>
                ) : null}
                <span className="file-actions">
                  {multiple ? (
                    <>
                      <button
                        type="button"
                        className="btn-icon"
                        aria-label={`${t(labels.moveUp)}: ${f.displayName}`}
                        disabled={i === 0}
                        onClick={() => move(i, -1)}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5m0 0l-6 6m6-6l6 6" /></svg>
                      </button>
                      <button
                        type="button"
                        className="btn-icon"
                        aria-label={`${t(labels.moveDown)}: ${f.displayName}`}
                        disabled={i === files.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14m0 0l6-6m-6 6l-6-6" /></svg>
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label={`${t(labels.remove)}: ${f.displayName}`}
                    onClick={() => remove(f.id)}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                  </button>
                </span>
              </li>
            ))}
          </ul>
          <button type="button" className="btn-ghost" onClick={() => change([])}>
            {t(labels.clear)}
          </button>
        </>
      )}
    </section>
  )
}
