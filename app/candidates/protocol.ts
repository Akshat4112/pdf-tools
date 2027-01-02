export type CandidateOptions = Record<string, string>
export type CandidateRequest = { file: File; options: CandidateOptions }
export type CandidateResult = { bytes: Uint8Array<ArrayBufferLike>; pageCount: number; expectedPageText: string[] }
export type CandidateResponse = { ok: true; result: CandidateResult } | { ok: false; message: string }

// Conservative transport ceilings for the bounded 120-page candidates, not
// public file quotas. A CSV can repeat a header on every page, so its
// page-text manifest may legitimately be larger than its source input.
export const CANDIDATE_TRANSPORT_LIMITS = { pdfBytes: 32 * 1024 * 1024, manifestUnits: 8_000_000, errorUnits: 512 } as const

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseCandidateResponse(data: unknown, pageLimit: number): CandidateResponse {
  const invalid = () => new Error('Invalid candidate worker result')
  if (!record(data)) throw invalid()
  if (data.ok === false && typeof data.message === 'string' && data.message.length > 0 &&
    data.message.length <= CANDIDATE_TRANSPORT_LIMITS.errorUnits) return { ok: false, message: data.message }
  if (data.ok !== true || !record(data.result)) throw invalid()
  const { bytes, pageCount, expectedPageText } = data.result
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > CANDIDATE_TRANSPORT_LIMITS.pdfBytes ||
    typeof pageCount !== 'number' || !Number.isInteger(pageCount) || pageCount < 1 || pageCount > pageLimit ||
    !Array.isArray(expectedPageText) || expectedPageText.length !== pageCount) throw invalid()
  let units = 0
  for (const page of expectedPageText) {
    if (typeof page !== 'string') throw invalid()
    units += page.length
    if (units > CANDIDATE_TRANSPORT_LIMITS.manifestUnits) throw invalid()
  }
  return { ok: true, result: { bytes, pageCount, expectedPageText } }
}

type CandidateWorkerHost = {
  onmessage: ((event: MessageEvent<unknown>) => void) | null
  postMessage: (response: CandidateResponse) => void
}

export function runCandidateWorker(
  limit: number,
  convert: (bytes: Uint8Array<ArrayBuffer>, options: CandidateOptions) => Promise<CandidateResult>,
  isExpectedError: (error: unknown) => error is Error,
) {
  const host = self as unknown as CandidateWorkerHost
  // Each conversion owns a fresh worker. Ignore duplicate requests, including
  // those arriving while file.arrayBuffer() or conversion is still pending.
  let started = false
  host.onmessage = async ({ data }) => {
    if (started) return
    started = true
    try {
      if (!record(data) || !(data.file instanceof File) || data.file.size === 0 || data.file.size > limit) {
        host.postMessage({ ok: false, message: 'Choose a non-empty file of at most 256 KiB.' })
        return
      }
      if (!record(data.options) || Object.entries(data.options).some(([key, value]) =>
        key.length > 32 || typeof value !== 'string' || value.length > 120) || Object.keys(data.options).length > 2) {
        host.postMessage({ ok: false, message: 'Invalid PDF settings.' })
        return
      }
      const result = await convert(new Uint8Array(await data.file.arrayBuffer()), data.options as CandidateOptions)
      host.postMessage({ ok: true, result })
    } catch (error) {
      host.postMessage({ ok: false, message: isExpectedError(error) ? error.message : 'Could not produce the PDF. Try another file.' })
    }
  }
}
