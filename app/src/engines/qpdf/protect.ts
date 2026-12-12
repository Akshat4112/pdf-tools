import { CancelledError } from '../../jobs/orchestrator'
import { QUOTAS } from '../../registry'
import { validateFile } from '../../validation/validate'
import {
  protectionError, validateProtectionSettings,
  type PdfProtectionSettings, type ProtectionReply, type ProtectionRequest,
} from './protectProtocol'

export type { PdfProtectionSettings, PdfReaderPermissions } from './protectProtocol'

/**
 * Return a new AES-256 encrypted copy. No download or UI is wired here (#197).
 * Run each job in its own worker, transfer only a private file copy, and terminate
 * the worker on success, failure, timeout, or cancellation. The caller owns its
 * password fields; browser JS strings are not securely erasable.
 */
export async function protectPdf(
  input: Uint8Array,
  settings: PdfProtectionSettings,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (signal?.aborted) throw new CancelledError()
  validateFile('source.pdf', input, 'pdf', { allowEncrypted: true })
  validateProtectionSettings(settings)
  if (!globalThis.isSecureContext || typeof globalThis.Worker === 'undefined') throw protectionError('unsupported')
  const bytes = new Uint8Array(input.byteLength)
  bytes.set(input)
  let worker: Worker
  try { worker = new Worker(new URL('./protectWorker.ts', import.meta.url), { type: 'module' }) }
  catch { bytes.fill(0); throw protectionError('unsupported') }
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      worker.terminate()
    }
    const onAbort = () => { finish(); reject(new CancelledError()) }
    const timer = setTimeout(() => { finish(); reject(protectionError('timeout')) }, QUOTAS.jobTimeoutMs)
    worker.onmessage = ({ data }: MessageEvent<ProtectionReply>) => {
      finish()
      if (data && 'output' in data) resolve(data.output)
      else reject(protectionError(data?.error ?? 'engine'))
    }
    worker.onerror = event => {
      event.preventDefault()
      finish()
      reject(protectionError('engine'))
    }
    worker.onmessageerror = () => { finish(); reject(protectionError('engine')) }
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const request: ProtectionRequest = {
        input: bytes, openPassword: settings.openPassword, ownerPassword: settings.ownerPassword,
        permissions: { print: settings.permissions.print, modify: settings.permissions.modify, extract: settings.permissions.extract },
      }
      worker.postMessage(request, [bytes.buffer])
    } catch {
      finish()
      if (bytes.byteLength) bytes.fill(0)
      reject(protectionError('engine'))
    }
  })
}
