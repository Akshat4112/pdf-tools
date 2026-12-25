import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react'
import { EDITOR_FONT_FACES, isEditorFontFace } from '../editor/fontChoice'
import { applyEditorAction, createEditorState, type EditorObject } from '../editor/model'
import { pagePointToViewport, pageSize, viewportPointToPage, type PageGeometry, type Point, type Rect } from '../editor/geometry'
import { compileEditorMark, markPathData } from '../editor/marks'
import { isNativeShape, NATIVE_SHAPE_ONLY, type MarkOutput } from '../editor/nativeMarks'
import type { VisualSignature } from '../editor/visualSignature'
import type { EditorAsset } from '../editor/content'
import { inspectEditorSource, startEditorExport, type EditorInput } from '../tools/editorFlow'
import type { Job, JobProgress } from '../jobs/orchestrator'
import type { VerifiedOutput } from '../outputs/verify'
import { FileSession } from '../session/fileSession'
import { FileSelection, type WorkspaceFile } from './FileSelection'
import { EditorPdfPreview } from './EditorPdfPreview'
import { WorkspaceCleanupNote, ProcessingPanel, MobileDownloadHint } from './ToolScreens'
import './PdfEditorTool.css'

const VisualSignatureCreator = lazy(() => import('./VisualSignatureCreator'))

type State = ReturnType<typeof createEditorState>
type Action = Parameters<typeof applyEditorAction>[1]
type Kind = EditorObject['kind']
const names: Record<Kind, string> = { text: 'Text box', image: 'Image', rectangle: 'Rectangle', ellipse: 'Ellipse', arrow: 'Arrow', highlight: 'Highlight', freehand: 'Freehand stroke' }
const kinds = ['rectangle', 'ellipse', 'arrow', 'highlight'] as const
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
const number = (n: number) => Math.round(n * 100) / 100
const PREVIEW_TIMEOUT = 'The preview could not be checked. Try this page again before downloading.'
const UNSAVED = 'Leave without downloading your current edits?'

function useUnsavedWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return
    const leave = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    // Router intercepts normal anchors in bubbling phase; refuse before then.
    const link = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const anchor = (e.target as Element | null)?.closest<HTMLAnchorElement>('a[href]')
      if (!anchor || anchor.download || (anchor.target && anchor.target !== '_self')) return
      const next = new URL(anchor.href), current = window.location
      // Same-page anchors are just navigation within this editor.
      if (next.origin !== current.origin || next.pathname.replace(/\/$/, '') === current.pathname.replace(/\/$/, '')) return
      if (!window.confirm(UNSAVED)) { e.preventDefault(); e.stopPropagation() }
    }
    const nav = (window as unknown as { navigation?: EventTarget }).navigation
    const traverse = (e: Event) => {
      if ((e as Event & { navigationType?: string }).navigationType === 'traverse' && e.cancelable && !window.confirm(UNSAVED)) e.preventDefault()
    }
    window.addEventListener('beforeunload', leave)
    document.addEventListener('click', link, true)
    nav?.addEventListener('navigate', traverse)
    return () => { window.removeEventListener('beforeunload', leave); document.removeEventListener('click', link, true); nav?.removeEventListener('navigate', traverse) }
  }, [dirty])
}

function AssetPreview({ asset, rect }: { asset: EditorAsset; rect: Rect }) {
  const image = useRef<SVGImageElement>(null)
  useEffect(() => {
    const target = image.current
    if (!target) return
    const jpeg = asset.bytes[0] === 255 && asset.bytes[1] === 216
    const value = URL.createObjectURL(new Blob([new Uint8Array(asset.bytes)], { type: jpeg ? 'image/jpeg' : 'image/png' }))
    target.setAttribute('href', value)
    return () => { target.removeAttribute('href'); URL.revokeObjectURL(value) }
  }, [asset])
  return <image ref={image} x={rect.x} y={rect.y} width={rect.width} height={rect.height} preserveAspectRatio="xMidYMid meet" />
}

type Gesture = { id: string; rect: Rect; start: Point; pointer: number } | { points: Point[]; pointer: number }

function EditOverlay({ geometry, objects, assets, selected, drawing, onSelect, onMove, onDraw }: {
  geometry: PageGeometry
  objects: readonly EditorObject[]
  assets: readonly EditorAsset[]
  selected?: string | null
  drawing: boolean
  onSelect(id: string): void
  onMove(id: string, rect: Rect): void
  onDraw(points: Point[]): void
}) {
  const svg = useRef<SVGSVGElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const [trace, setTrace] = useState<Point[]>([])
  const [moving, setMoving] = useState<{id:string; rect:Rect} | null>(null)
  const size = pageSize(geometry), swap = geometry.rotation === 90 || geometry.rotation === 270
  const w = swap ? size.height : size.width, h = swap ? size.width : size.height
  const vp = { scale: 1 }
  const o = pagePointToViewport(geometry, { x: 0, y: 0 }, vp)
  const x = pagePointToViewport(geometry, { x: 1, y: 0 }, vp)
  const y = pagePointToViewport(geometry, { x: 0, y: 1 }, vp)
  const matrix = `matrix(${x.x-o.x} ${x.y-o.y} ${y.x-o.x} ${y.y-o.y} ${o.x} ${o.y})`
  function point(e: PointerEvent) {
    const box = svg.current!.getBoundingClientRect()
    const pos = viewportPointToPage(geometry, { x: (e.clientX-box.left)*w/box.width, y: (e.clientY-box.top)*h/box.height }, vp)
    return { x: clamp(pos.x, 0, size.width), y: clamp(pos.y, 0, size.height) }
  }
  function moveRect(g: Extract<Gesture, {id:string}>, e: PointerEvent) {
    const p = point(e)
    return { ...g.rect, x: number(clamp(g.rect.x + p.x-g.start.x, 0, size.width-g.rect.width)), y: number(clamp(g.rect.y + p.y-g.start.y, 0, size.height-g.rect.height)) }
  }
  function start(e: PointerEvent, item?: EditorObject) {
    if (!e.isPrimary || e.button !== 0 || gesture.current || (!drawing && !item)) return
    e.preventDefault(); e.stopPropagation()
    if (item && !drawing) { onSelect(item.id); gesture.current = { id: item.id, rect: item.rect, start: point(e), pointer: e.pointerId } }
    else { const p = point(e); gesture.current = { points: [p], pointer: e.pointerId }; setTrace([p]) }
    svg.current?.setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent) {
    const g = gesture.current
    if (!g || g.pointer !== e.pointerId) return
    if ('points' in g) {
      if (g.points.length < 128) g.points.push(point(e))
      setTrace([...g.points])
    } else setMoving({ id: g.id, rect: moveRect(g, e) })
  }
  function finish(e: PointerEvent, commit: boolean) {
    const g = gesture.current
    if (!g || g.pointer !== e.pointerId) return
    gesture.current = null; setTrace([]); setMoving(null)
    if (!commit) return
    if ('points' in g) { if (g.points.length > 1) onDraw(g.points) }
    else {
      const area = moveRect(g, e)
      if (area.x !== g.rect.x || area.y !== g.rect.y) onMove(g.id, area)
    }
  }
  return <svg ref={svg} className={drawing ? 'editor-overlay drawing' : 'editor-overlay'} viewBox={`0 0 ${w} ${h}`} aria-hidden="true"
    onPointerDown={e => start(e)} onPointerMove={move} onPointerUp={e => finish(e, true)} onPointerCancel={e => finish(e, false)} onLostPointerCapture={e => finish(e, false)}>
    <g transform={matrix}>
      {objects.map(item => {
        const a = moving?.id === item.id ? { ...item, rect: moving.rect } : item, r = a.rect
        return <g key={a.id}>
          <svg x={r.x} y={r.y} width={r.width} height={r.height} viewBox={`${r.x} ${r.y} ${r.width} ${r.height}`} overflow={a.kind === 'text' ? 'hidden' : 'visible'} opacity={a.kind === 'image' || a.kind === 'text' ? a.opacity : undefined}>
            {a.kind === 'text' ? <text x={r.x} y={r.y + Math.min(a.fontSize, r.height)} fontSize={Math.min(a.fontSize, r.height)} fontWeight={a.fontFace === 'bold' ? 700 : 400} fill={a.color}>{a.text.split('\n')[0].slice(0, 40)}</text>
              : a.kind === 'image' ? (() => { const asset = assets.find(b => b.id === a.assetId); return asset ? <AssetPreview asset={asset} rect={r} /> : null })()
                : <MarkPreview object={a} />}
          </svg>
          <rect x={r.x} y={r.y} width={r.width} height={r.height} className={selected === a.id ? 'editor-hover selected' : 'editor-hover'}
            vectorEffect="non-scaling-stroke" onPointerDown={e => start(e, a)} />
        </g>
      })}
      {trace.length > 1 ? <polyline points={trace.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#1b67c9" strokeWidth="2" /> : null}
    </g>
  </svg>
}

function MarkPreview({ object }: { object: Exclude<EditorObject, {kind:'image'|'text'}> }) {
  const plan = compileEditorMark(object)
  return <path d={markPathData(plan)} fill={plan.fill ?? 'none'} stroke={plan.stroke ?? 'none'} fillOpacity={plan.opacity} strokeOpacity={plan.opacity} strokeWidth={plan.strokeWidth} strokeLinecap={plan.lineCap} strokeLinejoin={plan.lineJoin} />
}

function Properties({ object, geometry, onChange }: { object: EditorObject; geometry: PageGeometry; onChange(object: EditorObject): void }) {
  const propertyId = useId()
  const size = pageSize(geometry)
  function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const value = (key: string) => Number(data.get(key))
    const rect = { x: value('x'), y: value('y'), width: value('width'), height: value('height') }
    const common = { rect, opacity: value('opacity') / 100 }
    const face = data.get('face')
    if (object.kind === 'text' && !isEditorFontFace(face)) return
    const next = object.kind === 'text' ? { ...object, ...common, fontFace: isEditorFontFace(face) ? face : object.fontFace, text: String(data.get('text')), fontSize: value('font'), color: String(data.get('color')) }
      : object.kind === 'image' ? { ...object, ...common }
        : { ...object, ...common, color: String(data.get('color')), strokeWidth: value('stroke') }
    onChange(next)
  }
  const dims = [
    { key: 'x', label: 'Left (pt)', value: object.rect.x, min: 0, max: size.width },
    { key: 'y', label: 'Top (pt)', value: object.rect.y, min: 0, max: size.height },
    { key: 'width', label: 'Width (pt)', value: object.rect.width, min: 1, max: size.width },
    { key: 'height', label: 'Height (pt)', value: object.rect.height, min: 1, max: size.height },
  ]
  return <form className="editor-properties" aria-labelledby={propertyId} onSubmit={apply}>
    <h3 id={propertyId}>Selected {names[object.kind].toLowerCase()}</h3>
    <p className="panel-hint">Position uses the page before rotation. Drag on the preview or type exact values.</p>
    <div className="editor-inputs">{dims.map(d => <label key={d.key}>{d.label}<input name={d.key} type="number" step="any" min={d.min} max={d.max} defaultValue={number(d.value)} required /></label>)}
      <label>Opacity (%)<input name="opacity" type="number" step="any" min="1" max="100" defaultValue={number(object.opacity * 100)} required /></label>
      {object.kind !== 'image' ? <label>Color<input name="color" type="color" defaultValue={object.color} /></label> : null}
      {object.kind === 'text' ? <>
        <label>Text size (pt)<input name="font" type="number" min="6" max="120" step="any" defaultValue={object.fontSize} required /></label>
        <label>Font<select name="face" defaultValue={object.fontFace ?? 'regular'}>{EDITOR_FONT_FACES.map(face => <option key={face.id} value={face.id}>{face.label}</option>)}</select></label>
      </> : null}
      {object.kind !== 'image' && object.kind !== 'text' ? <label>Stroke width (pt)<input name="stroke" type="number" min="0.5" max="30" step="any" defaultValue={object.strokeWidth} required /></label> : null}
    </div>
    {object.kind === 'text' ? <label>Text content<textarea name="text" defaultValue={object.text} maxLength={500} required /></label> : null}
    <button className="btn-ghost" type="submit">Apply item settings</button>
  </form>
}

export default function PdfEditorTool({ onExit, signOnly = false }: { onExit(): void; signOnly?: boolean }) {
  const headings = signOnly ? { title: 'Sign PDF visually', review: 'Review signed copy', download: 'Download visually signed PDF' }
    : { title: 'Edit PDF', review: 'Review edited PDF', download: 'Download edited PDF' }
  const [files, setFiles] = useState<WorkspaceFile[]>([])
  const [draft, setDraft] = useState<{ id: number; pages: PageGeometry[]; state: State }>()
  const latestDraft = useRef(draft)
  useEffect(() => { latestDraft.current = draft }, [draft])
  const [assets, setAssets] = useState<EditorAsset[]>([])
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [label, setLabel] = useState('')
  const [signatureOpen, setSignatureOpen] = useState(false)
  const [signatureIds, setSignatureIds] = useState<ReadonlySet<string>>(() => new Set())
  const signatureButton = useRef<HTMLButtonElement>(null)
  const signaturePanel = useRef<HTMLDivElement>(null)
  useEffect(() => { if (signatureOpen) signaturePanel.current?.focus() }, [signatureOpen])
  const [drawing, setDrawing] = useState(false)
  const [issue, setIssue] = useState('')
  const [markOutput, setMarkOutput] = useState<MarkOutput>('flattened')
  const [review, setReview] = useState<{ output: VerifiedOutput; objects: readonly EditorObject[]; markOutput: MarkOutput }>()
  const [previewSettled, setPreviewSettled] = useState(false)
  const [reviewReady, setReviewReady] = useState(false)
  const [working, setWorking] = useState(false)
  const [progress, setProgress] = useState<JobProgress>({ fraction: 0 })
  const [saved, setSaved] = useState<{ objects: readonly EditorObject[]; markOutput: MarkOutput }>()
  const [session] = useState(() => new FileSession())
  const activeJob = useRef<Job<EditorInput, VerifiedOutput> | null>(null)
  const generation = useRef(0)
  const source = files.find(item => !item.error)
  const editor = draft?.id === source?.id ? draft : undefined
  const state = editor?.state, geometry = editor?.pages[page - 1]
  const selected = state?.objects.find(item => item.id === state.selection)
  const objects = state?.objects.filter(item => item.pageNumber === page) ?? []
  const dirty = Boolean(state?.objects.length && (state.objects !== saved?.objects || markOutput !== saved?.markOutput))
  const nativeBlocked = markOutput === 'native-shapes' && Boolean(state?.objects.some(object => !isNativeShape(object)))
  const ingesting = useRef(false)
  const [readingImage, setReadingImage] = useState(false)
  const reviewHeading = useRef<HTMLHeadingElement>(null)
  const editingHeading = useRef<HTMLHeadingElement>(null)
  const returnToEditing = useRef(false)
  useUnsavedWarning(dirty)
  useEffect(() => () => { generation.current++; activeJob.current = null; session.resetSession() }, [session])
  useEffect(() => {
    if (!source) return
    const controller = new AbortController()
    void inspectEditorSource(source.bytes, controller.signal).then(pages => {
      if (!controller.signal.aborted) setDraft({ id: source.id, pages, state: createEditorState(pages) })
    }).catch(error => {
      if (!controller.signal.aborted) setIssue(error?.code && typeof error.message === 'string' ? error.message : 'This PDF could not be opened for editing.')
    })
    return () => controller.abort()
  }, [source])
  useEffect(() => { if (review) reviewHeading.current?.focus() }, [review])
  useLayoutEffect(() => {
    if (!review && returnToEditing.current) {
      returnToEditing.current = false
      editingHeading.current?.focus()
    }
  }, [review])

  function leave() { if (!dirty || window.confirm(UNSAVED)) onExit() }
  function filesChanged(next: WorkspaceFile[]) {
    if (dirty && !window.confirm('Replace this PDF and discard the current edits?')) return
    generation.current++; activeJob.current = null; session.resetSession()
    ingesting.current = false; setReadingImage(false)
    setDraft(undefined); setFiles(next); setAssets([]); setPage(1); setSaved(undefined); setMarkOutput('flattened')
    setIssue(''); setLabel(''); setSignatureOpen(false); setSignatureIds(new Set()); setDrawing(false); setWorking(false); setReview(undefined); setPreviewSettled(false)
  }
  function dispatch(action: Action) {
    if (!editor || !state) return
    try {
      const next = applyEditorAction(state, action)
      setDraft({ ...editor, state: next })
      setIssue('')
      if (action.type === 'select') {
        const nextPage = next.objects.find(item => item.id === next.selection)?.pageNumber
        if (nextPage && page !== nextPage) changePage(nextPage)
      }
    } catch { setIssue('Check that the item fits on its page and its settings are within the supported ranges.') }
  }
  function pageRect(kind: Kind): Rect {
    if (!geometry) return { x: 0, y: 0, width: 10, height: 10 }
    const { width, height } = pageSize(geometry)
    return { x: width / 10, y: height / 10, width: Math.min(width * .65, kind === 'text' ? 220 : 140), height: Math.min(height * .55, kind === 'text' ? 65 : kind === 'highlight' ? 24 : 100) }
  }
  function putObject(object: EditorObject) {
    if (!editor || !state) return false
    try {
      const next = applyEditorAction(applyEditorAction(state, { type: 'add', object }), { type: 'select', id: object.id })
      setDraft({ ...editor, state: next })
      setIssue('')
      return true
    } catch { setIssue('This item does not fit on the page or exceeds the editor limit.'); return false }
  }
  function closeSignature() {
    setSignatureOpen(false)
    signatureButton.current?.focus()
  }
  function addSignature({ bytes, width, height }: VisualSignature) {
    if (!geometry || signatureIds.size >= 24 || assets.length >= 24 ||
        assets.reduce((sum, asset) => sum + asset.bytes.length, bytes.length) > 24 * 1024 * 1024) {
      closeSignature(); setIssue('Signature could not be added. The workspace allows up to 24 images and signatures, 24 MiB combined.'); return
    }
    const size = pageSize(geometry), scale = Math.min(140 / width, size.width * .7 / width, size.height * .25 / height)
    const w = width * scale, h = height * scale
    const id = crypto.randomUUID()
    if (putObject({ id, pageNumber: page, kind: 'image', assetId: id, opacity: 1,
      rect: { x: size.width * .1, y: size.height * .15, width: Math.max(1, w), height: Math.max(1, h) } })) {
      setAssets(previous => [...previous, { id, bytes }])
      setSignatureIds(previous => new Set([...previous, id]))
    }
    closeSignature()
  }
  function addText(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget), text = String(data.get('newText')).trim()
    if (!text) { setIssue('Enter text to add.'); return }
    if (putObject({ id: crypto.randomUUID(), pageNumber: page, rect: pageRect('text'), kind: 'text', text, opacity: 1, color: '#202936', fontSize: 13, fontFace: 'regular' })) setLabel('')
  }
  async function addImage(file?: File) {
    if (!file || !source || !editor || ingesting.current) return
    if (file.size < 1 || file.size > 10 * 1024 * 1024 || assets.length >= 24 || assets.reduce((n, a) => n + a.bytes.length, file.size) > 24 * 1024 * 1024) {
      setIssue('Image limit: 10 MiB each, at most 24 images and 24 MiB in total.'); return
    }
    ingesting.current = true; setReadingImage(true)
    const current = generation.current
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const png = bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71
      const jpeg = bytes[0] === 255 && bytes[1] === 216
      if (current !== generation.current) return
      if (!png && !jpeg) { setIssue('Choose a static JPG or PNG image.'); return }
      const id = crypto.randomUUID()
      const object: EditorObject = { id, pageNumber: page, rect: pageRect('image'), kind: 'image', assetId: id, opacity: 1 }
      const active = latestDraft.current
      if (!active || active.id !== source.id) return
      try {
        const state = applyEditorAction(applyEditorAction(active.state, {type:'add',object}), {type:'select',id})
        // Keep image bytes available while its addition can be undone or redone.
        setAssets(values => [...values, { id, bytes }])
        setDraft({ ...active, state })
        setIssue('')
      } catch { setIssue('This image does not fit on the page or exceeds the editor limit.') }
    } catch { if (current === generation.current) setIssue('The image could not be read.') }
    finally {
      if (current === generation.current) { ingesting.current = false; setReadingImage(false) }
    }
  }
  function mark(kind: typeof kinds[number]) {
    const common = { id: crypto.randomUUID(), pageNumber: page, rect: pageRect(kind), opacity: kind === 'highlight' ? .33 : 1,
      color: kind === 'highlight' ? '#fff275' : '#1b67c9', strokeWidth: 2 }
    if (kind === 'arrow') putObject({ ...common, kind, points: [{x:.1,y:.9}, {x:.9,y:.1}] })
    else if (kind === 'highlight') putObject({ ...common, kind })
    else if (kind === 'rectangle') putObject({ ...common, kind })
    else putObject({ ...common, kind })
  }
  function freehand(points: Point[]) {
    if (!geometry) return
    const size = pageSize(geometry)
    const lx = Math.min(...points.map(p => p.x)), ty = Math.min(...points.map(p => p.y))
    const rx = Math.max(...points.map(p => p.x)), by = Math.max(...points.map(p => p.y))
    if (Math.hypot(rx - lx, by - ty) < 2) return
    const width = Math.min(size.width, Math.max(2, rx - lx)), height = Math.min(size.height, Math.max(2, by - ty))
    const rect = { x: Math.min(lx, size.width-width), y: Math.min(ty, size.height-height), width, height }
    putObject({ id: crypto.randomUUID(), pageNumber: page, kind: 'freehand', rect, points: points.map(p => ({x:clamp((p.x-rect.x)/width,0,1),y:clamp((p.y-rect.y)/height,0,1)})),
      opacity: 1, color: '#1b67c9', strokeWidth: 2 })
    setDrawing(false)
  }
  function changePage(next: number) { setPage(next); setPreviewSettled(false); setReviewReady(false); setDrawing(false) }
  function changeZoom(next: number) { setZoom(next); setPreviewSettled(false); setReviewReady(false) }
  const editSettled = useCallback((ready: boolean) => setPreviewSettled(signOnly ? ready : true), [signOnly])
  const outputSettled = useCallback((ready: boolean) => { setReviewReady(ready); if (!ready) setIssue(PREVIEW_TIMEOUT) }, [])

  function exportReview() {
    if (!source || !state || !previewSettled || !state.objects.length || working || signatureOpen || ingesting.current || nativeBlocked) return
    setIssue(''); setWorking(true); setReviewReady(false); setPreviewSettled(false)
    const objects = state.objects
    const next = startEditorExport({ file: { displayName: source.displayName, bytes: source.bytes }, objects, assets, markOutput }, {
      onProgress: p => { if (activeJob.current === next) setProgress(p) },
    }, signOnly ? 'sign-pdf' : 'edit-pdf')
    activeJob.current = next; session.jobs.track(next)
    void next.completion.then(() => {
      if (activeJob.current !== next) return
      activeJob.current = null; setWorking(false)
      if (next.result) setReview({ output: next.result, objects, markOutput })
      else setIssue(next.error?.message ?? 'Review cancelled. Your edits are still here.')
    })
  }
  function download() {
    if (!review?.output.verified || !reviewReady) return
    const { output: verified, objects } = review
    const output = session.listOutputs().find(item => item.name === verified.name) ?? session.addOutput(verified.name, verified.mimeType, verified.bytes)
    const link = document.createElement('a')
    link.href = session.objectUrlFor(output.id); link.download = output.name; link.click()
    setSaved({ objects, markOutput: review.markOutput })
  }
  function backToEdits() {
    returnToEditing.current = true
    session.resetSession(); setReview(undefined); setReviewReady(false); setPreviewSettled(false); setIssue('')
  }
  const viewKey = `${source?.id ?? 0}-${page}-${zoom}`
  const selectedIndex = selected && state ? state.objects.filter(x => x.pageNumber === selected.pageNumber).findIndex(x => x.id === selected.id) : -1
  const selectedCount = selected && state ? state.objects.filter(x => x.pageNumber === selected.pageNumber).length : 0

  return <div className="tool-screen">
    <header className="tool-header"><h1 className="tool-heading">{headings.title}</h1><p className="tool-subtitle">{signOnly ? 'Draw, type or upload a visual signature, then place it on an unsigned local copy.' : 'Add text, images and marks to a local PDF copy.'}</p></header>
    {signOnly ? <p className="panel-hint" role="note">A visual signature is an image. It does not create a certificate or verify identity. Rewriting can invalidate existing digital signatures. Use an unsigned copy and keep the original.</p> : <p className="panel-hint" role="note">By default, drawing and highlight marks are flattened into visible page content, not saved as editable annotations. You may instead choose editable annotation output for rectangles and ellipses only (see Prepare download). Neither mode replaces existing text or redacts covered information. The original stays unchanged.</p>}
    {issue ? <p className="editor-error" role="alert">{issue}</p> : null}
    {!working && !review ? <FileSelection expected="pdf" multiple={false} files={files} onChange={filesChanged} /> : null}
    {source && !editor && !issue ? <p role="status">Reading PDF pages…</p> : null}
    {working ? <ProcessingPanel label="Preparing the reviewed PDF copy" progress={progress} onCancel={() => activeJob.current?.cancel()} /> : null}
    {source && state && geometry && !working && !review ? <>
      <section className="panel editor-tools" aria-label={signOnly ? 'Signature tools' : 'Editing tools'}>
        <h2 className="panel-title" ref={editingHeading} tabIndex={-1}>{signOnly ? 'Signature tools' : 'Editing tools'}</h2>
        <div className="editor-buttons">
          <button type="button" className="btn-ghost" disabled={!state.past.length} onClick={() => dispatch({type:'undo'})}>Undo</button>
          <button type="button" className="btn-ghost" disabled={!state.future.length} onClick={() => dispatch({type:'redo'})}>Redo</button>
          {!signOnly ? <>{kinds.map(kind => <button key={kind} type="button" className="btn-ghost" onClick={() => mark(kind)}>Add {names[kind].toLowerCase()}</button>)}
          <button type="button" className="btn-ghost" aria-pressed={drawing} onClick={() => setDrawing(!drawing)}>Draw freehand</button></> : null}
        </div>
        {drawing ? <p className="panel-hint" role="status">Draw on the page. Select Draw freehand again to cancel.</p> : null}
        {!signOnly ? <div className="editor-add-content" role="group" aria-labelledby="editor-add-content-heading">
          <h3 id="editor-add-content-heading">Add content</h3>
          <p className="panel-hint">Add new content only. After adding text, choose the embedded Regular or Bold face in item settings. Both support the same Latin letters and selected punctuation; other scripts and uploaded fonts are not supported.</p>
          <form className="editor-add-text" onSubmit={addText}>
            <label>Add text<textarea value={label} name="newText" maxLength={500} onChange={e => setLabel(e.currentTarget.value)} /></label>
            <button className="btn-ghost" type="submit">Add text box</button>
          </form>
          <label className="editor-image-picker">Add image (JPG/PNG)<input type="file" disabled={readingImage} accept=".jpg,.jpeg,.png,image/jpeg,image/png" onChange={e => { void addImage(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} /></label>
          {readingImage ? <p className="panel-hint" role="status">Reading image before review…</p> : null}
        </div> : null}
        <button ref={signatureButton} type="button" className="btn-ghost" aria-expanded={signatureOpen}
          onClick={() => { if (signatureOpen) closeSignature(); else { setDrawing(false); setSignatureOpen(true) } }}>Add visual signature</button>
        {signatureOpen ? <div ref={signaturePanel} tabIndex={-1} aria-label="Signature creator">
          <Suspense fallback={<p role="status">Loading signature creator…</p>}>
            <VisualSignatureCreator onUse={addSignature} onCancel={closeSignature} />
          </Suspense>
        </div> : null}
      </section>
      <section className="panel" aria-label="Page preview">
        <h2 className="panel-title">Page preview</h2>
        <div className="editor-buttons">
          <label>Preview page<select value={page} onChange={e => changePage(Number(e.currentTarget.value))}>{editor.pages.map((_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
          <label>Preview zoom<select value={zoom} onChange={e => changeZoom(Number(e.currentTarget.value))}><option value={1}>Fit</option><option value={1.25}>125%</option><option value={1.5}>150%</option></select></label>
        </div>
        <p className="panel-hint">This is a placement guide. Review the actual PDF to check text wrapping and image sizing.</p>
        <EditorPdfPreview key={viewKey} bytes={source.bytes} page={page} zoom={zoom} geometry={geometry} onSettled={editSettled}
          overlay={<EditOverlay geometry={geometry} objects={objects} assets={assets} selected={state.selection} drawing={drawing}
            onSelect={id => dispatch({type:'select',id})} onMove={(id,r) => dispatch({type:'move',id,x:r.x,y:r.y})} onDraw={freehand} />} />
      </section>
      <section className="panel" aria-label="Edit items">
        <h2 className="panel-title">Edit items</h2>
        {state.objects.length ? <ol className="editor-item-list">{state.objects.map((item, i) => <li key={item.id}>
          <button type="button" className="btn-ghost" aria-pressed={state.selection === item.id} onClick={() => dispatch({type:'select',id:item.id})}>{signatureIds.has(item.id) ? 'Visual signature' : names[item.kind]} {i + 1}, page {item.pageNumber}</button>
        </li>)}</ol> : <p className="panel-hint">No edits yet.</p>}
        {selected ? <>
          <Properties key={JSON.stringify(selected)} object={selected} geometry={editor.pages[selected.pageNumber-1]} onChange={object => dispatch({type:'update',object})} />
          <div className="editor-buttons">
            <button type="button" className="btn-ghost" disabled={selectedIndex <= 0} onClick={() => dispatch({type:'reorder',id:selected.id,index:selectedIndex-1})}>Send backward</button>
            <button type="button" className="btn-ghost" disabled={selectedIndex >= selectedCount-1} onClick={() => dispatch({type:'reorder',id:selected.id,index:selectedIndex+1})}>Bring forward</button>
            <button type="button" className="btn-ghost" onClick={() => dispatch({type:'remove',id:selected.id})}>Remove selected item</button>
          </div>
        </> : null}
      </section>
      <section className="panel" aria-label="Prepare download"><h2 className="panel-title">Prepare download</h2><p className="panel-hint">Review the generated copy before downloading it.</p>
        {!signOnly ? <>
          <label className="editor-mark-output">Mark output<select value={markOutput} onChange={event => {
            const value = event.currentTarget.value
            if (value === 'flattened' || value === 'native-shapes') { setMarkOutput(value); setIssue('') }
          }}>
            <option value="flattened">Flatten marks into page content (all mark types)</option>
            <option value="native-shapes">Editable annotations (rectangles and ellipses only)</option>
          </select></label>
          {markOutput === 'native-shapes' ? <p className="panel-hint">Add only rectangles and ellipses. Their full borders must fit within the visible page, using standard PDF page units (UserUnit 1). Other PDF readers may show or edit these annotations differently; this editor cannot reopen an annotated PDF.</p> : null}
          {nativeBlocked ? <p role="status">{NATIVE_SHAPE_ONLY}</p> : null}
        </> : null}
        <button type="button" className="btn-primary" disabled={!previewSettled || !state.objects.length || signatureOpen || readingImage || nativeBlocked} onClick={exportReview}>{headings.review}</button>
      </section>
    </> : null}
    {review && geometry && editor ? <section className="panel" aria-label="Results">
      <h2 className="panel-title" ref={reviewHeading} tabIndex={-1}>{headings.review}</h2>
      <p className="panel-hint">This preview is the generated copy. The same bytes will be downloaded.</p>
      {review.markOutput === 'native-shapes' ? <p className="panel-hint">This copy contains editable rectangle and ellipse annotations with embedded appearances, not flattened marks.</p> : null}
      <label>Review page<select value={page} onChange={e => changePage(Number(e.currentTarget.value))}>{editor.pages.map((_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
      <EditorPdfPreview key={`review-${viewKey}`} reviewed bytes={review.output.bytes} page={page} zoom={zoom} geometry={geometry} onSettled={outputSettled} />
      <div className="editor-buttons"><button type="button" className="btn-primary" disabled={!reviewReady} onClick={download}>{headings.download}</button>
        <button type="button" className="btn-ghost" onClick={backToEdits}>Back to edits</button>
        <button type="button" className="btn-ghost" onClick={() => filesChanged([])}>Start over</button></div>
      <MobileDownloadHint />
    </section> : null}
    {signOnly && source && !working && !review ? <button type="button" className="btn-ghost" onClick={() => filesChanged([])}>Start over</button> : null}
    <WorkspaceCleanupNote />
    <button type="button" className="btn-ghost" onClick={leave}>Back to all tools</button>
  </div>
}
