import { useEffect, useRef, useState, type ReactNode } from 'react'
import { openDocument, type PdfjsDocument, type PdfjsPage } from '../engines/pdfjs'
import { pageSize, type PageGeometry } from '../editor/geometry'

function editorPreviewScale(geometry: PageGeometry, zoom: number): number {
  const size = pageSize(geometry), swap = geometry.rotation === 90 || geometry.rotation === 270
  return Math.min(780 / (swap ? size.height : size.width), 920 / (swap ? size.width : size.height)) * zoom
}

export function EditorPdfPreview({ bytes, page, geometry, zoom, overlay, reviewed = false, onSettled }: {
  bytes: Uint8Array
  page: number
  geometry: PageGeometry
  zoom: number
  overlay?: ReactNode
  reviewed?: boolean
  onSettled(ready: boolean): void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState('')
  useEffect(() => {
    const controller = new AbortController(), target = canvas.current
    let doc: PdfjsDocument | undefined, pdfPage: PdfjsPage | undefined
    let task: ReturnType<PdfjsPage['render']> | undefined
    let ready = false
    const timeout = setTimeout(() => {
      controller.abort()
      task?.cancel?.()
      onSettled(false)
      setStatus('Preview timed out. Use the item controls, or change pages and try again.')
    }, 10_000)
    void (async () => {
      try {
        doc = await openDocument(bytes, { strict: true, signal: controller.signal, maxCanvasBytes: 16_000_000 })
        if (controller.signal.aborted || !target) return
        pdfPage = await doc.getPage(page)
        if (controller.signal.aborted) return
        const viewport = pdfPage.getViewport({ scale: editorPreviewScale(geometry, zoom) })
        target.width = Math.max(1, Math.round(viewport.width)); target.height = Math.max(1, Math.round(viewport.height))
        const canvasContext = target.getContext('2d')
        if (!canvasContext) throw Error('Canvas unavailable')
        task = pdfPage.render({ canvas: target, canvasContext, viewport, background: '#ffffff' })
        await task.promise
        ready = true
      } catch {
        // Never expose document-controlled parser messages in the interface.
      } finally {
        pdfPage?.cleanup()
        await doc?.destroy().catch(() => {})
        clearTimeout(timeout)
        if (!controller.signal.aborted) {
          setStatus(ready ? 'Page preview ready.' : 'This page could not be previewed. Use the item controls, or try another page.')
          onSettled(ready)
        }
      }
    })()
    return () => { clearTimeout(timeout); controller.abort(); task?.cancel?.() }
  }, [bytes, page, geometry, zoom, onSettled])

  const { width, height } = pageSize(geometry)
  const swap = geometry.rotation === 90 || geometry.rotation === 270, scale = editorPreviewScale(geometry, zoom)
  return <>
    <div className="editor-preview-scroll">
      <div className="editor-preview-sheet" style={{ width: (swap ? height : width) * scale, maxWidth: zoom <= 1 ? '100%' : undefined, aspectRatio: swap ? height / width : width / height }}>
        <canvas ref={canvas} role="img" aria-label={`${reviewed ? 'Edited copy' : 'Original PDF'} page ${page}`} />
        {status === 'Page preview ready.' ? overlay : null}
      </div>
    </div>
    <p className="panel-hint" role="status">{status || 'Rendering page preview…'}</p>
  </>
}
