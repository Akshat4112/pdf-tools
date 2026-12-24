import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { initialLayerVisibility, inspectPdfLayers, layerPreviewConfiguration, savePdfLayerVisibility, type LayerVisibility, type PdfLayers } from '../tools/pdfLayerVisibility'
import { assertRenderedImages, type PdfjsPage } from '../engines/pdfjs'
import { FileSession } from '../session/fileSession'
import type { WorkspaceFile } from './FileSelection'
import './ReaderLayersPanel.css'

export interface ReaderLayersPanelProps { file: WorkspaceFile; readerPage: number; native: PDFDocumentProxy }
export function ReaderLayersPanel({ file, readerPage, native }: ReaderLayersPanelProps) {
  const [snapshot, setSnapshot] = useState<PdfLayers>()
  const [visibility, setVisibility] = useState<LayerVisibility>({})
  const [status, setStatus] = useState('Checking PDF layer structure…')
  const [error, setError] = useState('')
  const [previewStatus, setPreviewStatus] = useState('')
  const [previewReady, setPreviewReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [downloadName, setDownloadName] = useState('')
  const [session] = useState(() => new FileSession())
  const lifetime = useRef<AbortController | null>(null)
  const saving = useRef(false)
  const previewRef = useRef<HTMLCanvasElement>(null)
  const layers = snapshot?.layers
  const changed = Boolean(layers?.some(layer => visibility[layer.id] !== layer.visible))
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller
    void inspectPdfLayers(file.bytes, native, controller.signal).then(result => {
      if (controller.signal.aborted) return
      setSnapshot(result); setVisibility(initialLayerVisibility(result.layers)); setStatus(result.layers.length ? '' : 'No supported optional-content layers were found in this PDF.')
    }).catch(() => {
      if (controller.signal.aborted) return
      setStatus(''); setError('Layer editing is unavailable for this PDF. Complex nesting, usage rules, forms, signed PDFs, and files over 20 MiB are not supported. The original reader remains available.')
    })
    return () => { controller.abort(); session.resetSession() }
  }, [file, native, session])

  useEffect(() => {
    const canvas = previewRef.current
    if (!canvas || !layers?.length) return
    const controller = new AbortController()
    let task: RenderTask | undefined
    let source: Awaited<ReturnType<PDFDocumentProxy['getPage']>> | undefined
    setPreviewReady(false); setPreviewStatus('Rendering layer preview…')
    void (async () => {
      try {
        const config = await layerPreviewConfiguration(native, layers, visibility, controller.signal)
        if (controller.signal.aborted) return
        source = await native.getPage(readerPage)
        if (controller.signal.aborted) return
        const dimensions = source.getViewport({ scale: 1 })
        if (![dimensions.width, dimensions.height].every(n => Number.isFinite(n) && n > 0)) throw new Error('Invalid page size')
        const viewport = source.getViewport({ scale: Math.min(600 / dimensions.width, 760 / dimensions.height) })
        canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height)
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) throw new Error('No canvas')
        task = source.render({ canvas, canvasContext: context, viewport, background: '#ffffff', annotationMode: 1, optionalContentConfigPromise: Promise.resolve(config) })
        await task.promise
        if (controller.signal.aborted) return
        await assertRenderedImages(source as unknown as PdfjsPage, () => controller.signal.aborted)
        if (!controller.signal.aborted) { setPreviewReady(true); setPreviewStatus('Preview ready.') }
      } catch {
        if (!controller.signal.aborted) { canvas.width = 0; canvas.height = 0; setPreviewStatus('The preview could not be rendered. No copy can be prepared until a preview succeeds.') }
      } finally { source?.cleanup() }
    })()
    return () => { controller.abort(); task?.cancel(); canvas.width = 0; canvas.height = 0 }
  }, [layers, native, readerPage, visibility])

  const edit = (values: LayerVisibility) => {
    setVisibility(values); setError(''); setStatus(''); setDownloadName(''); setPreviewReady(false); session.resetSession()
  }
  const prepare = async () => {
    const current = lifetime.current
    if (!current || !changed || !previewReady || saving.current) return
    saving.current = true; setBusy(true); setError(''); setDownloadName(''); session.resetSession(); setStatus('Preparing and verifying the new copy…')
    try {
      const output = await savePdfLayerVisibility(file, visibility, current.signal)
      if (current.signal.aborted) return
      const stored = session.addOutput(output.name, output.mimeType, output.bytes)
      setDownloadName(stored.name); setStatus('Verified copy ready. Hidden layer content is still present in the PDF.')
    } catch { if (!current.signal.aborted) { setStatus(''); setError('The visibility edit could not be verified. No download was prepared.') } }
    finally { saving.current = false; if (!current.signal.aborted) setBusy(false) }
  }
  const download = () => {
    const stored = session.listOutputs()[0]
    if (!stored) return
    const link = document.createElement('a'); link.href = session.objectUrlFor(stored.id); link.download = stored.name; link.click()
  }
  return <section className="reader-layers" aria-label="PDF layer visibility" aria-busy={busy}>
    <h2 className="panel-title">PDF layers</h2>
    <p className="panel-hint">Adjust visibility of supported flat layers in a separate preview, then prepare a new PDF with those initial visibility settings. The main reader, search and print still use the original PDF.</p>
    <p className="panel-hint"><strong>Hiding a layer does not remove its content and is not redaction.</strong> Other readers can reveal hidden layers, and hidden text may remain searchable or extractable.</p>
    {status ? <p role="status" aria-label="Layer check status">{status}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
    {layers?.length ? <>
      <fieldset className="reader-layer-options" disabled={busy}><legend>Show layers in preview and saved copy</legend>
        {layers.map((layer, index) => <label key={layer.id}><input type="checkbox" checked={visibility[layer.id]} onChange={event => edit({ ...visibility, [layer.id]: event.target.checked })} /><span>Layer {index + 1}: {layer.name} <small>({layer.visible ? 'originally visible' : 'originally hidden'})</small></span></label>)}
      </fieldset>
      <figure className="reader-layer-preview"><figcaption>Layer preview, page {readerPage} of {snapshot!.pageCount}</figcaption><canvas ref={previewRef} width={0} height={0} aria-hidden="true" /></figure>
      <p role="status" aria-label="Layer preview status">{previewStatus}</p>
      <div className="panel-actions"><button type="button" className="btn-ghost" disabled={!changed || busy} onClick={() => edit(initialLayerVisibility(layers))}>Restore original visibility</button><button type="button" className="btn-primary" disabled={!changed || !previewReady || busy} onClick={() => void prepare()}>Prepare layer visibility copy</button>{downloadName ? <button type="button" className="btn-primary" onClick={download}>Download {downloadName}</button> : null}</div>
      <p className="panel-hint">The saved settings define initial visibility only; some viewers may ignore them. Closing this panel discards the working preview and download.</p>
    </> : null}
  </section>
}
