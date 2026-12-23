export type CandidateOptions = Record<string, string>
export type CandidateRequest = { file: File; options: CandidateOptions }
export type CandidateResult = { bytes: Uint8Array<ArrayBufferLike>; pageCount: number; expectedPageText: string[] }
export type CandidateResponse = { ok: true; result: CandidateResult } | { ok: false; message: string }

type CandidateWorkerHost = {
  onmessage: ((event: MessageEvent<CandidateRequest>) => void) | null
  postMessage: (response: CandidateResponse) => void
}

export function runCandidateWorker(
  limit: number,
  convert: (bytes: Uint8Array<ArrayBuffer>, options: CandidateOptions) => Promise<CandidateResult>,
  isExpectedError: (error: unknown) => error is Error,
) {
  const host = self as unknown as CandidateWorkerHost
  host.onmessage = async ({ data: { file, options } }) => {
    try {
      if (!(file instanceof File) || file.size === 0 || file.size > limit) {
        host.postMessage({ ok: false, message: 'Choose a non-empty file of at most 256 KiB.' })
        return
      }
      const result = await convert(new Uint8Array(await file.arrayBuffer()), options)
      host.postMessage({ ok: true, result })
    } catch (error) {
      host.postMessage({ ok: false, message: isExpectedError(error) ? error.message : 'Could not produce the PDF. Try another file.' })
    }
  }
}
