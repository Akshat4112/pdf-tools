import { useEffect, useId, useRef, useState, type PointerEvent } from 'react'
import { DRAW_HEIGHT, DRAW_WIDTH, MAX_SIGNATURE_STROKES, MAX_STROKE_POINTS, makeVisualSignature, type InkPoint, type SignatureSource, type VisualSignature } from '../editor/visualSignature'
import './VisualSignatureCreator.css'

const modes = [['type', 'Type'], ['draw', 'Draw'], ['image', 'Upload image']] as const
const ink = '#172d50'
type Mode = SignatureSource['kind']
type Gesture = { id: number; points: InkPoint[] }

function SignaturePreview({ value }: { value: VisualSignature }) {
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const url = URL.createObjectURL(new Blob([new Uint8Array(value.bytes)], { type: 'image/png' }))
    node.src = url
    return () => { node.removeAttribute('src'); URL.revokeObjectURL(url) }
  }, [value])
  return <img ref={ref} className="visual-signature-preview" alt="Preview of your visual signature" width={value.width} height={value.height} />
}

function Stroke({ points }: { points: readonly InkPoint[] }) {
  return points.length === 1 ? <circle cx={points[0]!.x} cy={points[0]!.y} r={3} fill={ink} />
    : <polyline points={points.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke={ink} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
}

/**
 * Editor-consumable creator only. Parent owns open/close, focus return, placement,
 * and export. Mount only on request, and keep the returned bytes in memory.
 */
export default function VisualSignatureCreator({ onUse, onCancel }: { onUse(value: VisualSignature): void; onCancel(): void }) {
  const id = useId()
  const [mode, setMode] = useState<Mode>('type')
  const [name, setName] = useState('')
  const [initials, setInitials] = useState('')
  const [date, setDate] = useState('')
  const [file, setFile] = useState<File>()
  const [strokes, setStrokes] = useState<readonly (readonly InkPoint[])[]>([])
  const [trace, setTrace] = useState<readonly InkPoint[]>([])
  const [result, setResult] = useState<VisualSignature>()
  const [issue, setIssue] = useState('')
  const [busy, setBusy] = useState(false)
  const gesture = useRef<Gesture | null>(null)
  const revision = useRef(0)
  useEffect(() => () => { revision.current++ }, [])

  function changed() {
    revision.current++
    setResult(undefined); setIssue(''); setBusy(false)
  }
  function forget() {
    changed(); gesture.current = null
    setName(''); setInitials(''); setDate(''); setFile(undefined); setStrokes([]); setTrace([])
  }
  function point(e: PointerEvent<SVGSVGElement>): InkPoint {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: Math.min(DRAW_WIDTH, Math.max(0, (e.clientX - r.left) * DRAW_WIDTH / r.width)),
      y: Math.min(DRAW_HEIGHT, Math.max(0, (e.clientY - r.top) * DRAW_HEIGHT / r.height)) }
  }
  function begin(e: PointerEvent<SVGSVGElement>) {
    if (!e.isPrimary || e.button !== 0 || gesture.current) return
    if (strokes.length >= MAX_SIGNATURE_STROKES) { setIssue('Undo or clear some strokes before drawing more.'); return }
    e.preventDefault()
    changed()
    const first = point(e)
    gesture.current = { id: e.pointerId, points: [first] }; setTrace([first])
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    const g = gesture.current
    if (!g || g.id !== e.pointerId || g.points.length >= MAX_STROKE_POINTS) return
    g.points.push(point(e)); setTrace([...g.points])
  }
  function finishDrawing(e: PointerEvent<SVGSVGElement>, commit: boolean) {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    gesture.current = null; setTrace([])
    if (!commit) return
    const end = point(e), last = g.points[g.points.length - 1]!
    if (g.points.length < MAX_STROKE_POINTS && (last.x !== end.x || last.y !== end.y)) g.points.push(end)
    setStrokes(prev => [...prev, g.points])
  }
  async function prepare() {
    const source: SignatureSource | undefined = mode === 'type' ? { kind: 'type', name }
      : mode === 'draw' ? { kind: 'draw', strokes } : file ? { kind: 'image', file } : undefined
    if (!source) { setIssue('Choose a PNG or JPG image first.'); return }
    const token = ++revision.current
    setIssue(''); setResult(undefined); setBusy(true)
    try {
      const completed = await makeVisualSignature(source, initials, date)
      if (token === revision.current) setResult(completed)
    } catch (error) {
      if (token === revision.current) setIssue(error instanceof Error ? error.message : 'This signature could not be created.')
    } finally { if (token === revision.current) setBusy(false) }
  }

  return <section className="visual-signature" aria-labelledby={`${id}-heading`}>
    <h3 id={`${id}-heading`}>Create a visual signature</h3>
    <p>A visible mark only. It does not create a digital certificate or verify identity. Your signature stays in this session.</p>
    <fieldset className="visual-signature-modes">
      <legend>Signature method</legend>
      {modes.map(([value, label]) => <label key={value}>
        <input type="radio" name={`${id}-mode`} checked={mode === value} onChange={() => { changed(); gesture.current = null; setTrace([]); setMode(value) }} /> {label}
      </label>)}
    </fieldset>
    {mode === 'type' ? <label className="visual-signature-field">Signature text
      <input type="text" value={name} onChange={e => { changed(); setName(e.currentTarget.value) }} autoComplete="off" maxLength={160} />
    </label> : mode === 'draw' ? <div>
      <p>Draw with a finger, stylus, or mouse. For a keyboard-only option, choose Type.</p>
      <svg className="visual-signature-pad" viewBox={`0 0 ${DRAW_WIDTH} ${DRAW_HEIGHT}`} preserveAspectRatio="none" role="img" aria-label="Signature drawing pad"
        onPointerDown={begin} onPointerMove={move} onPointerUp={e => finishDrawing(e, true)} onPointerCancel={e => finishDrawing(e, false)} onLostPointerCapture={e => finishDrawing(e, false)}>
        {strokes.map((line, index) => <Stroke key={index} points={line} />)}
        {trace.length ? <Stroke points={trace} /> : null}
      </svg>
      <div className="visual-signature-actions">
        <button type="button" className="btn-secondary" disabled={!strokes.length || !!trace.length} onClick={() => { changed(); setStrokes(prev => prev.slice(0, -1)) }}>Undo stroke</button>
        <button type="button" className="btn-secondary" disabled={!strokes.length || !!trace.length} onClick={() => { changed(); setStrokes([]) }}>Clear drawing</button>
      </div>
    </div> : <div>
      <label className="visual-signature-field">Signature image
        <input type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg" onChange={e => { const selected = e.currentTarget.files?.[0]; if (selected) { changed(); setFile(selected) }; e.currentTarget.value = '' }} />
      </label>
      <p>Static PNG or JPG, up to 5 MiB and 4 million pixels. Transparent padding is trimmed; white pixels stay.</p>
      {file ? <p className="visual-signature-filename">Selected: {file.name} <button type="button" className="btn-secondary" onClick={() => { changed(); setFile(undefined) }}>Remove image</button></p> : null}
    </div>}
    <div className="visual-signature-details">
      <label className="visual-signature-field">Initials (optional)<input type="text" value={initials} maxLength={24} autoComplete="off" onChange={e => { changed(); setInitials(e.currentTarget.value) }} /></label>
      <label className="visual-signature-field">Date (optional)<input type="date" value={date} onChange={e => { changed(); setDate(e.currentTarget.value) }} /></label>
    </div>
    {issue ? <p role="alert">{issue}</p> : null}
    {busy ? <p role="status">Creating signature preview…</p> : null}
    {result ? <><p role="status">Signature preview created.</p><SignaturePreview value={result} /></> : null}
    <div className="visual-signature-actions">
      <button type="button" className="btn-primary" disabled={busy || !!trace.length} onClick={() => {
        if (result) { forget(); onUse(result) } else void prepare()
      }}>{result ? 'Use visual signature' : 'Create preview'}</button>
      <button type="button" className="btn-secondary" onClick={() => { forget(); onCancel() }}>Cancel</button>
    </div>
  </section>
}
