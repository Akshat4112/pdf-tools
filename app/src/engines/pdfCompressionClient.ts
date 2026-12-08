import type { RepackResult } from './pdfCompression'
import { CancelledError } from '../jobs/orchestrator'
import { toolError, type ToolError } from '../registry'

/** One job per isolated worker. The original buffer never leaves the workspace. */
export async function runPdfRepack(source: Uint8Array, pages: number, signal: AbortSignal, inspectOnly = false): Promise<RepackResult> {
  if (signal.aborted) throw new CancelledError()
  if (typeof Worker === 'undefined') throw toolError('E-SYS-01', 'Content-preserving compression needs a browser with Web Worker support.', 'suggest-browser')
  let worker: Worker
  try { worker = new Worker(new URL('./pdfCompression.worker.ts', import.meta.url), { type: 'module' }) }
  catch { throw toolError('E-SYS-01', 'The compression worker could not start.', 'suggest-browser') }

  let abort = () => {}
  try {
    return await new Promise<RepackResult>((resolve, reject) => {
      abort = () => reject(new CancelledError())
      signal.addEventListener('abort', abort, { once: true })
      const failed = () => reject(toolError('E-PROC-01', 'The compression worker could not complete the PDF.', 'retry-job'))
      worker.onerror = event => { event.preventDefault(); failed() }
      worker.onmessageerror = failed
      worker.onmessage = ({ data }: MessageEvent<RepackResult | { error: Pick<ToolError, 'code' | 'message' | 'recovery'> }>) => {
        if ('error' in data) reject(toolError(data.error.code, data.error.message, data.error.recovery))
        else if (data.bytes === null || data.bytes instanceof Uint8Array) resolve(data)
        else failed()
      }
      const bytes = Uint8Array.from(source)
      worker.postMessage({ bytes, pages, inspectOnly }, [bytes.buffer])
    })
  } finally { signal.removeEventListener('abort', abort); worker.terminate() }
}
