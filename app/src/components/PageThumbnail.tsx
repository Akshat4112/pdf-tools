import { useEffect, useRef, useState } from 'react'
import { useLocale } from '../i18n'
import type { PdfjsDocument, PdfjsPage } from '../engines/pdfjs'
import { observeThumbnail, thumbnailWorkQueue } from './thumbnailWorkQueue'

// Short documents retain eager previews. Long documents also defer raster work
// within the existing paginated group, without hiding or changing the buttons.
const VIRTUALIZE_AFTER_PAGES = 24

/** Only the current eight-page group is mounted; offscreen raster memory is released. */
export function PageThumbnail({ doc, pageNumber, selected, deleting, onToggle, rotation, label, caption, detail, background = 'white' }: {
  doc: PdfjsDocument
  pageNumber: number
  selected: boolean
  deleting: boolean
  onToggle(): void
  /** Absolute final rotation: the preview uses the same angle as the export plan. */
  rotation?: number
  label?: string
  caption?: string
  detail?: string
  background?: 'white' | 'transparent'
}) {
  const { t, locale } = useLocale()
  const german = locale === 'de'
  const pageLabel = german ? `Seite ${pageNumber}` : `Page ${pageNumber}`
  const selectionLabel = german
    ? selected ? (deleting ? 'Entfernen' : 'Ausgewählt') : 'Auswählen'
    : selected ? (deleting ? 'Remove' : 'Selected') : 'Select'
  const surface = useRef<HTMLSpanElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [nearViewport, setNearViewport] = useState(false)
  const [focused, setFocused] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const virtual = doc.numPages > VIRTUALIZE_AFTER_PAGES
  const shouldRender = !virtual || nearViewport || focused

  useEffect(() => {
    const target = surface.current
    if (virtual && target) return observeThumbnail(target, setNearViewport)
  }, [virtual])

  useEffect(() => {
    const target = canvas.current
    if (!shouldRender || !target) return
    const release = () => { target.width = 0; target.height = 0 }
    const cancel = thumbnailWorkQueue.request(target, async signal => {
      let page: PdfjsPage | undefined
      let task: ReturnType<PdfjsPage['render']> | undefined
      const interrupt = () => task?.cancel?.()
      signal.addEventListener('abort', interrupt, { once: true })
      try {
        setStatus('loading')
        page = await doc.getPage(pageNumber)
        if (signal.aborted) return
        const original = page.getViewport({ scale: 1, rotation })
        const viewport = page.getViewport({ scale: Math.min(280 / original.width, 360 / original.height), rotation })
        target.width = Math.ceil(viewport.width)
        target.height = Math.ceil(viewport.height)
        const context = target.getContext('2d')
        if (!context) throw new Error('Canvas unavailable')
        task = page.render({ canvas: target, canvasContext: context, viewport, background: background === 'white' ? '#ffffff' : 'rgba(0,0,0,0)' })
        await task.promise
        if (!signal.aborted) setStatus('ready')
      } catch {
        if (!signal.aborted) { release(); setStatus('failed') }
      } finally {
        signal.removeEventListener('abort', interrupt)
        page?.cleanup()
      }
    })
    return () => {
      cancel()
      release()
    }
  }, [doc, pageNumber, rotation, background, shouldRender])

  return (
    <button type="button" className={`page-pick${selected ? ' is-selected' : ''}${selected && deleting ? ' is-removal' : ''}`}
      aria-label={label ?? pageLabel} aria-pressed={selected} onClick={onToggle} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
      <span ref={surface} className={`page-image${background === 'transparent' ? ' is-transparent' : ''}`}>
        <canvas ref={canvas} aria-hidden="true" width={0} height={0} />
        {shouldRender && status !== 'ready' ? <span className="page-placeholder">{status === 'loading' ? (german ? 'Vorschau wird geladen …' : 'Loading preview…') : t('Preview unavailable')}</span> : null}
      </span>
      <span className="page-pick-label">{caption ?? pageLabel}<span>{detail ?? selectionLabel}</span></span>
    </button>
  )
}
