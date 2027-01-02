import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent, ReactNode } from 'react'
import { verifyOutput } from '../src/outputs/verify'
import { readableOutputStem } from '../src/security/fileNames'
import { parseCandidateResponse } from './protocol'
import type { CandidateOptions } from './protocol'
import { verifyCandidateText } from './verifyCandidateText'
import './workspace.css'

type Output = { url: string; name: string; byteCount: number; pages: number }
type Running = { worker: Worker; abort: AbortController; timeout?: number }

interface Props {
  title: string
  formats: readonly string[]
  hint: string
  byteLimit: number
  pageLimit: number
  createWorker: () => Worker
  settings: ReactNode
}

function dispose(job: Running) {
  window.clearTimeout(job.timeout)
  job.abort.abort()
  job.worker.terminate()
}

export function DocumentConversionWorkspace({ title, formats, hint, byteLimit, pageLimit, createWorker, settings }: Props) {
  const [selected, setSelected] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [result, setResult] = useState<Output>()
  const running = useRef<Running>(undefined)
  const downloadUrl = useRef<string>(undefined)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const prepareButton = useRef<HTMLButtonElement>(null)
  const resultHeading = useRef<HTMLHeadingElement>(null)
  const retryFocus = useRef(false)

  useEffect(() => () => {
    if (running.current) dispose(running.current)
    if (downloadUrl.current) URL.revokeObjectURL(downloadUrl.current)
  }, [])

  // Focus the retry button after React commits the enabled state. A scheduled
  // frame can run before the commit in Firefox, leaving it disabled/unfocused.
  useLayoutEffect(() => {
    if (busy) cancelButton.current?.focus()
    else if (result) resultHeading.current?.focus()
    else if (retryFocus.current) { retryFocus.current = false; prepareButton.current?.focus() }
  }, [busy, result, error])

  function clearResult() {
    if (downloadUrl.current) URL.revokeObjectURL(downloadUrl.current)
    downloadUrl.current = undefined
    setResult(undefined)
  }

  function cancel() {
    if (!running.current) return
    const job = running.current
    running.current = undefined
    retryFocus.current = true
    dispose(job)
    setBusy(false)
    setStatus('Conversion cancelled. Your selected file is still available.')
  }

  function select(event: ChangeEvent<HTMLInputElement>) {
    const next = event.target.files?.[0]
    if (!next) return
    setSelected(undefined)
    clearResult()
    setError('')
    setStatus('')
    const ext = next.name.slice(next.name.lastIndexOf('.')).toLowerCase()
    if (!formats.includes(ext) || !next.size || next.size > byteLimit) {
      setError('Choose a non-empty ' + formats.join(' or ') + ' file of at most 256 KiB.')
      event.target.value = ''
      return
    }
    setSelected(next)
    setStatus('File selected. Adjust settings or create the PDF.')
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected || running.current) return
    retryFocus.current = false
    const options = Object.fromEntries([...new FormData(event.currentTarget).entries()].filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    )) as CandidateOptions
    clearResult()
    setError('')
    let worker: Worker
    try { worker = createWorker() }
    catch {
      retryFocus.current = true
      setStatus('')
      setError('This browser could not start local conversion.')
      return
    }
    const job: Running = { worker, abort: new AbortController() }
    running.current = job
    setBusy(true)
    setStatus('Converting the file in this browser.')
    const stop = () => {
      if (running.current !== job) return false
      running.current = undefined
      dispose(job)
      setBusy(false)
      return true
    }
    const fail = (message: string) => {
      if (running.current !== job) return
      retryFocus.current = true
      if (!stop()) return
      setStatus('')
      setError(message)
    }
    job.timeout = window.setTimeout(() => fail('Conversion timed out. Try a smaller file.'), 30_000)
    worker.onerror = e => {
      e.preventDefault()
      fail('This browser could not run local conversion.')
    }
    worker.onmessageerror = () => fail('This browser could not read the conversion result.')
    let received = false
    worker.onmessage = async ({ data }: MessageEvent<unknown>) => {
      if (running.current !== job || received) return
      received = true
      worker.terminate()
      try {
        const response = parseCandidateResponse(data, pageLimit)
        if (!response.ok) { fail(response.message); return }
        const { bytes, pageCount, expectedPageText } = response.result
        const out = await verifyOutput({
          name: readableOutputStem(selected.name) + '.pdf', mimeType: 'application/pdf', bytes, expectedPages: pageCount,
        })
        const { openDocument } = await import('../src/engines/pdfjs')
        const readback = await openDocument(bytes, { signal: job.abort.signal, maxPages: pageLimit, strict: true })
        try { await verifyCandidateText(readback, pageCount, expectedPageText, job.abort.signal) }
        finally { await readback.destroy() }
        if (running.current !== job) return
        const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }))
        if (!stop()) { URL.revokeObjectURL(url); return }
        downloadUrl.current = url
        setResult({ url, name: out.name, byteCount: out.actualBytes, pages: pageCount })
        setStatus('PDF verified and ready to download.')
      } catch {
        fail('The PDF did not pass verification. No file was made available.')
      }
    }
    try { worker.postMessage({ file: selected, options }) }
    catch { fail('This browser could not read the selected file.') }
  }

  return <main className="candidate" id="main-content">
    <p className="candidate-eyebrow">PDF TOOLS · LOCAL RELEASE CANDIDATE</p>
    <h1>{title}</h1>
    <p>File contents stay in this browser. This preview is not part of the public app.</p>
    <form onSubmit={prepare} onChange={event => {
      if (event.target instanceof HTMLInputElement && event.target.type === 'file') return
      clearResult()
      setError('')
      setStatus('')
    }}>
      <label htmlFor="candidate-file">Choose a {formats[0]} file</label>
      <input id="candidate-file" type="file" accept={formats.join(',')} disabled={busy} onChange={select}
        aria-describedby="candidate-hint" />
      {selected && <p className="candidate-selection">Selected: {selected.name}</p>}
      <p id="candidate-hint">{hint}</p>
      <fieldset disabled={busy}><legend>PDF settings</legend>{settings}</fieldset>
      <div className="candidate-actions">
        <button ref={prepareButton} type="submit" disabled={!selected || busy}>Create PDF</button>
        {busy && <button ref={cancelButton} type="button" onClick={cancel}>Cancel conversion</button>}
      </div>
    </form>
    <p role="status" aria-atomic="true">{status}</p>
    <p role="alert" aria-atomic="true">{error}</p>
    {result && <section aria-labelledby="candidate-result">
      <h2 id="candidate-result" tabIndex={-1} ref={resultHeading}>Verified PDF</h2>
      <p>{result.name} · {result.pages} {result.pages === 1 ? 'page' : 'pages'} · {result.byteCount.toLocaleString('en')} bytes</p>
      <a href={result.url} download={result.name} tabIndex={0}>Download PDF</a>
    </section>}
  </main>
}
