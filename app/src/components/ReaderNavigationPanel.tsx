import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { editPdfNavigation, inspectPdfNavigation } from '../engines/pdfNavigation'
import type { DocumentNavigation, LinkRect, NavigationEdit, NavigationTarget } from '../engines/pdfNavigation'
import { verifyOutput, verifyPdfPageCount } from '../outputs/verify'
import { readableOutputStem } from '../security/fileNames'
import { FileSession } from '../session/fileSession'
import type { WorkspaceFile } from './FileSelection'
import './ReaderNavigationPanel.css'

export interface ReaderNavigationPanelProps {
  file: WorkspaceFile
  readerPage: number
  navigate(page: number): void
  visualRect(page: number, x: number, y: number, w: number, h: number): Promise<LinkRect>
}
type Mode = Exclude<NavigationEdit['kind'], 'move-bookmark'> | 'move-bookmark-up' | 'move-bookmark-down'
const selectsBookmark = (mode: Mode) => mode === 'edit-bookmark' || mode === 'remove-bookmark' || mode.startsWith('move-bookmark-')
const selectsLink = (mode: Mode) => mode === 'retarget-link' || mode === 'remove-link'
type TargetMode = 'keep' | 'page' | 'url'
const LIMIT = 10
const fullPage = (page: number): NavigationTarget => ({ kind: 'page', page, view: 'Fit', args: [] })
const targetLabel = (t: NavigationTarget) => t.kind === 'page' ? `Page ${t.page}` : t.url

export function ReaderNavigationPanel({ file, readerPage, navigate, visualRect }: ReaderNavigationPanelProps) {
  const [snapshot, setSnapshot] = useState<DocumentNavigation>()
  const [status, setStatus] = useState('Reading bookmarks and links…')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)
  const [mode, setMode] = useState<Mode>('append-bookmark')
  const [index, setIndex] = useState(0)
  const [title, setTitle] = useState('')
  const [targetMode, setTargetMode] = useState<TargetMode>('page')
  const [targetPage, setTargetPage] = useState(String(readerPage))
  const [targetUrl, setTargetUrl] = useState('')
  const [sourcePage, setSourcePage] = useState(String(readerPage))
  const [left, setLeft] = useState('10'), [top, setTop] = useState('10'), [width, setWidth] = useState('30'), [height, setHeight] = useState('10')
  const [tab, setTab] = useState<'bookmarks' | 'links'>('bookmarks')
  const [from, setFrom] = useState(0)
  const [session] = useState(() => new FileSession())
  const working = useRef(file.bytes)
  const active = useRef<AbortController | null>(null)
  const saving = useRef(false)
  const titleInput = useRef<HTMLInputElement>(null)
  const targetInput = useRef<HTMLSelectElement>(null)
  const operationInput = useRef<HTMLSelectElement>(null)
  const restoreOperationFocus = useRef<AbortSignal | null>(null)
  useLayoutEffect(() => {
    if (busy) return
    const signal = restoreOperationFocus.current
    restoreOperationFocus.current = null
    if (signal && !signal.aborted && active.current?.signal === signal) operationInput.current?.focus()
  }, [busy, version])
  useEffect(() => {
    const current = new AbortController(); active.current = current
    void inspectPdfNavigation(file.bytes).then(nav => {
      if (current.signal.aborted) return
      setSnapshot(nav); setStatus('')
    }).catch(() => {
      if (current.signal.aborted) return
      setStatus(''); setError('Navigation editing is unavailable for this PDF. Reading and print are still available.')
    })
    return () => { current.abort(); session.resetSession() }
  }, [file, session])

  const changeMode = (next: Mode, i = 0) => {
    setMode(next); setIndex(i); setError('')
    const existing = selectsBookmark(next) ? snapshot?.bookmarks[i] : selectsLink(next) ? snapshot?.links[i] : undefined
    setTargetMode(next === 'edit-bookmark' && existing ? 'keep' : existing?.target.kind ?? 'page')
    setTargetPage(existing?.target.kind === 'page' ? String(existing.target.page) : String(readerPage))
    setTargetUrl(existing?.target.kind === 'url' ? existing.target.url : '')
    setTitle(next === 'edit-bookmark' ? snapshot?.bookmarks[i]?.title ?? '' : '')
    if (next === 'append-link') setSourcePage(String(readerPage))
  }
  const jumpEdit = (next: 'edit-bookmark' | 'retarget-link', i: number) => {
    changeMode(next, i)
    requestAnimationFrame(() => (next === 'edit-bookmark' ? titleInput.current : targetInput.current)?.focus())
  }
  const bounds = [Number(left), Number(top), Number(width), Number(height)]
  const validArea = [left, top, width, height].every(x => x.trim()) && bounds.every(Number.isFinite) &&
    bounds[0] >= 0 && bounds[1] >= 0 && bounds[2] > 0 && bounds[3] > 0 &&
    bounds[0] + bounds[2] <= 100 && bounds[1] + bounds[3] <= 100
  const moves = mode === 'move-bookmark-up' || mode === 'move-bookmark-down'
  const removes = mode === 'remove-bookmark' || mode === 'remove-link'
  const manages = moves || removes
  const editing = selectsBookmark(mode) || selectsLink(mode)
  const options = selectsBookmark(mode) ? snapshot?.bookmarks : snapshot?.links
  const selected = editing ? options?.[index] : undefined
  const direction = mode === 'move-bookmark-up' ? 'up' : 'down'
  const canMove = () => {
    const bookmarks = snapshot?.bookmarks
    if (!bookmarks?.[index]) return false
    const step = direction === 'up' ? -1 : 1, depth = bookmarks[index].depth
    let i = index + step
    while (bookmarks[i]?.depth > depth) i += step
    return bookmarks[i]?.depth === depth
  }
  async function apply(event: FormEvent) {
    event.preventDefault()
    const current = active.current
    if (!current || !snapshot || saving.current) return
    saving.current = true
    setBusy(true); setError(''); setStatus('Preparing a verified PDF copy…')
    try {
      let edit: NavigationEdit
      if (mode === 'remove-bookmark' || mode === 'remove-link') edit = { kind: mode, index }
      else if (mode === 'move-bookmark-up' || mode === 'move-bookmark-down') edit = { kind: 'move-bookmark', index, direction }
      else {
        const currentTarget = mode === 'edit-bookmark' ? snapshot.bookmarks[index]?.target : mode === 'retarget-link' ? snapshot.links[index]?.target : undefined
        const target = targetMode === 'keep' ? currentTarget : targetMode === 'page' ? fullPage(Number(targetPage)) : { kind: 'url' as const, url: targetUrl }
        if (!target) throw new Error('Choose an existing entry or a new destination.')
        if (mode === 'append-bookmark') edit = { kind: mode, title, target }
        else if (mode === 'edit-bookmark') edit = { kind: mode, index, title, target: targetMode === 'keep' ? undefined : target }
        else if (mode === 'retarget-link') edit = { kind: mode, index, target }
        else {
          const page = Number(sourcePage)
          if (!validArea || !Number.isInteger(page) || page < 1 || page > snapshot.pageCount) throw new Error('Choose a page and a link area within it.')
          const rect = await visualRect(page, ...bounds.map(n => n / 100) as [number, number, number, number])
          edit = { kind: mode, link: { page, rect, target } }
        }
      }
      const result = await editPdfNavigation(working.current, edit)
      await verifyPdfPageCount(result.bytes, snapshot.pageCount)
      const checked = await verifyOutput({ name: `${readableOutputStem(file.displayName)}-navigation.pdf`, mimeType: 'application/pdf', bytes: result.bytes })
      if (current.signal.aborted) return
      session.resetSession()
      session.addOutput(checked.name, checked.mimeType, checked.bytes)
      working.current = result.bytes
      setSnapshot(result.navigation); setVersion(v => v + 1); setStatus('Updated copy ready. The original shown in the reader has not changed.')
      if (manages) {
        const changed = mode === 'remove-link' ? 'links' : 'bookmarks'
        setTab(changed)
        setFrom(n => Math.min(n, Math.max(0, Math.floor((result.navigation[changed].length - 1) / LIMIT) * LIMIT)))
        changeMode('append-bookmark')
        restoreOperationFocus.current = current.signal
      }
    } catch (failure) {
      if (!current.signal.aborted) {
        setStatus('')
        setError(failure instanceof Error ? failure.message : 'The edit could not be verified. Your last saved copy is unchanged.')
      }
    } finally { saving.current = false; if (!current.signal.aborted) setBusy(false) }
  }
  const download = () => {
    const out = session.listOutputs()[0]
    if (!out) return
    const a = document.createElement('a')
    a.href = session.objectUrlFor(out.id); a.download = out.name; a.click()
  }
  const linked = snapshot?.[tab] ?? []
  const bookmarkMode = mode === 'append-bookmark' || mode === 'edit-bookmark'
  return <section className="reader-nav" aria-label="PDF bookmarks and links" aria-busy={busy}>
    <h2 className="panel-title">Bookmarks and links</h2>
    <p className="panel-hint">Read or edit supported bookmarks and links. Web addresses are shown as text and never opened by the reader. Changes apply only to the new copy.</p>
    {status ? <p role="status">{status}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
    {!snapshot ? null : <>
      <div className="panel-actions">
        <button type="button" className="btn-ghost" aria-pressed={tab === 'bookmarks'} onClick={() => { setTab('bookmarks'); setFrom(0) }}>Bookmarks ({snapshot.bookmarks.length})</button>
        <button type="button" className="btn-ghost" aria-pressed={tab === 'links'} onClick={() => { setTab('links'); setFrom(0) }}>Embedded links ({snapshot.links.length})</button>
      </div>
      {linked.length ? <>
        <ol start={from + 1} className="reader-nav-list">{linked.slice(from, from + LIMIT).map((item, i) => <li key={from + i}>
          <div className="reader-nav-row">
            <div className="reader-nav-entry">
              <strong>{'title' in item ? <bdi>{item.title}</bdi> : `Link on page ${item.page}`}</strong>
              {'depth' in item && item.depth > 0 ? <small> · Level {item.depth + 1}</small> : null}
              <span className="reader-nav-target"><bdi>{targetLabel(item.target)}</bdi></span>
            </div>
            {item.target.kind === 'page' ? <button type="button" className="btn-ghost" onClick={() => { if (item.target.kind === 'page') navigate(item.target.page) }}>Go to page {item.target.page}</button> : null}
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => jumpEdit('title' in item ? 'edit-bookmark' : 'retarget-link', from + i)}>{'title' in item ? 'Edit bookmark' : 'Edit link'}</button>
          </div>
        </li>)}</ol>
        {linked.length > LIMIT ? <div className="panel-actions">
          <button type="button" className="btn-ghost" disabled={from === 0} onClick={() => setFrom(n => n - LIMIT)}>Previous entries</button>
          <span>{from + 1}–{Math.min(from + LIMIT, linked.length)} of {linked.length}</span>
          <button type="button" className="btn-ghost" disabled={from + LIMIT >= linked.length} onClick={() => setFrom(n => n + LIMIT)}>Next entries</button>
        </div> : null}
      </> : <p>No {tab === 'bookmarks' ? 'bookmarks' : 'embedded links'} in this PDF yet.</p>}
      <form className="reader-nav-form" onSubmit={apply}>
        <fieldset disabled={busy}>
          <legend>Edit the copy</legend>
          <label htmlFor="reader-nav-operation">Change</label>
          <select id="reader-nav-operation" ref={operationInput} value={mode} onChange={e => changeMode(e.target.value as Mode)}>
            <option value="append-bookmark">Add a bookmark</option>
            <option value="edit-bookmark" disabled={!snapshot.bookmarks.length}>Edit a bookmark</option>
            <option value="move-bookmark-up" disabled={!snapshot.bookmarks.length}>Move a bookmark up</option>
            <option value="move-bookmark-down" disabled={!snapshot.bookmarks.length}>Move a bookmark down</option>
            <option value="remove-bookmark" disabled={!snapshot.bookmarks.length}>Remove a bookmark</option>
            <option value="append-link">Add a rectangular link</option>
            <option value="retarget-link" disabled={!snapshot.links.length}>Change a link destination</option>
            <option value="remove-link" disabled={!snapshot.links.length}>Remove an embedded link</option>
          </select>
          {editing ? <>
            <label htmlFor="reader-nav-item">Entry</label>
            <select id="reader-nav-item" value={index} onChange={e => changeMode(mode, Number(e.target.value))}>
              {options?.map((row, i) => <option value={i} key={i}>{i + 1}. {'title' in row ? row.title : `Page ${row.page}: ${targetLabel(row.target)}`}</option>)}
            </select>
          </> : null}
          {bookmarkMode ? <label>Bookmark title<input ref={titleInput} maxLength={512} required value={title} onChange={e => setTitle(e.target.value)} /></label> : null}
          {mode === 'append-link' ? <fieldset className="reader-nav-area">
            <legend>Link area</legend>
            <label>Page containing the link<input type="number" min={1} max={snapshot.pageCount} required value={sourcePage} onChange={e => setSourcePage(e.target.value)} /></label>
            <button type="button" className="btn-ghost" onClick={() => setSourcePage(String(readerPage))}>Use reader page {readerPage}</button>
            <p className="panel-hint">Percentages start at the top-left of the page as you see it, including rotation and cropping.</p>
            <div className="reader-nav-percentages">
              <label>Left (%)<input type="number" min={0} max={100} step="any" required value={left} onChange={e => setLeft(e.target.value)} /></label>
              <label>Top (%)<input type="number" min={0} max={100} step="any" required value={top} onChange={e => setTop(e.target.value)} /></label>
              <label>Width (%)<input type="number" min={0} max={100} step="any" required value={width} onChange={e => setWidth(e.target.value)} /></label>
              <label>Height (%)<input type="number" min={0} max={100} step="any" required value={height} onChange={e => setHeight(e.target.value)} /></label>
            </div>
            {validArea ? <svg viewBox="0 0 100 100" className="reader-nav-layout" role="img" aria-label={`Link spot preview on page ${sourcePage}`}>
              <rect x={0.5} y={0.5} width={99} height={99} fill="none" stroke="currentColor"/><rect x={bounds[0]} y={bounds[1]} width={bounds[2]} height={bounds[3]} fill="currentColor" opacity={0.55}/>
            </svg> : null}
          </fieldset> : null}
          {manages ? <p className="panel-hint">
            {moves ? (canMove() ? 'Moves this bookmark and its children together, within the same level.' : 'This bookmark has no sibling in that direction.') :
              mode === 'remove-bookmark' ? 'Removes this bookmark and all its children from the copy.' : 'Removes the link area from the copy without changing the page content.'}
          </p> : <>
          <label htmlFor="reader-nav-kind">Destination type</label>
          <select id="reader-nav-kind" ref={targetInput} value={targetMode} onChange={e => setTargetMode(e.target.value as TargetMode)}>
            {mode === 'edit-bookmark' ? <option value="keep">Keep current destination</option> : null}
            <option value="page">Page in this PDF</option><option value="url">HTTP or HTTPS address</option>
          </select>
          {targetMode === 'page' ? <label>Destination page<input type="number" min={1} max={snapshot.pageCount} required value={targetPage} onChange={e => setTargetPage(e.target.value)} /></label> : null}
          {targetMode === 'url' ? <label>Web address<input type="url" required maxLength={2048} value={targetUrl} onChange={e => setTargetUrl(e.target.value)} /></label> : null}
          </>}
          <button className="btn-primary" type="submit" disabled={(editing && !selected) || (moves && !canMove())}>Apply to copy</button>
        </fieldset>
      </form>
      {version ? <button type="button" className="btn-primary" onClick={download} disabled={busy}>Download navigation copy</button> : null}
    </>}
  </section>
}
