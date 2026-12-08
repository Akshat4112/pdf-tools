import { assertCompressionSource, repackPdf, type RepackResult } from './pdfCompression'
import type { ToolError } from '../registry'

type Request = { bytes: Uint8Array; pages: number; inspectOnly: boolean }
type Reply = RepackResult | { error: Pick<ToolError, 'code' | 'message' | 'recovery'> }
const worker = globalThis as unknown as {
  onmessage: ((message: MessageEvent<Request>) => void) | null
  postMessage(value: Reply, transfer?: Transferable[]): void
}

worker.onmessage = ({ data: { bytes, pages, inspectOnly } }) => {
  const operation = inspectOnly
    ? assertCompressionSource(bytes, pages).then(() => ({ bytes: null, attemptedBytes: 0 }))
    : repackPdf(bytes, pages)
  void operation.then(
    result => worker.postMessage(result, result.bytes ? [result.bytes.buffer as ArrayBuffer] : []),
    (err: Partial<ToolError>) => worker.postMessage({
      error: typeof err.code === 'string' && err.code.startsWith('E-') && err.message && err.recovery
        ? { code: err.code, message: err.message, recovery: err.recovery }
        : { code: 'E-PROC-01', message: 'The PDF could not be safely repacked.', recovery: 'retry-file' },
    }),
  )
}
