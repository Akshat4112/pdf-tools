import { afterEach, expect, test, vi } from 'vitest'
import { CANDIDATE_TRANSPORT_LIMITS, parseCandidateResponse, runCandidateWorker } from '../../candidates/protocol'

afterEach(() => vi.unstubAllGlobals())

const candidate = {
  ok: true, result: { bytes: new Uint8Array([37, 80, 68, 70]), pageCount: 1, expectedPageText: ['Café'] },
}

test('candidate transport accepts only a complete bounded success or failure response', () => {
  expect(parseCandidateResponse(candidate, 120)).toEqual(candidate)
  expect(parseCandidateResponse({ ok: false, message: 'Unsupported glyph.' }, 120)).toEqual({ ok: false, message: 'Unsupported glyph.' })
  for (const invalid of [
    null, {}, { ok: 'true', result: candidate.result }, { ok: true }, { ok: false },
    { ok: false, message: '' }, { ok: false, message: 'x'.repeat(513) },
    ...[
      { bytes: [] }, { bytes: new Uint8Array() }, { pageCount: 0 },
      { pageCount: 1.5 }, { pageCount: 121 }, { expectedPageText: [] },
      { expectedPageText: [null] }, { expectedPageText: Array(1) },
      { expectedPageText: ['x'.repeat(CANDIDATE_TRANSPORT_LIMITS.manifestUnits + 1)] },
      { bytes: new Uint8Array(CANDIDATE_TRANSPORT_LIMITS.pdfBytes + 1) },
    ].map(result => ({ ok: true, result: { ...candidate.result, ...result } })),
  ]) expect(() => parseCandidateResponse(invalid, 120)).toThrow('Invalid candidate worker result')
})

function createHost() {
  const host = { onmessage: async (_event: { data: unknown }): Promise<void> => {}, postMessage: vi.fn() }
  vi.stubGlobal('self', host)
  const convert = vi.fn(async () => candidate.result)
  runCandidateWorker(256 * 1024, convert, (error): error is Error => error instanceof Error)
  return { host, convert }
}

test('candidate worker refuses malformed requests without beginning conversion', async () => {
  const file = new File(['content'], 'synthetic.txt')
  for (const data of [
    null, {}, { file }, { file, options: null }, { file, options: { paper: 1 } },
    { file, options: { heading: 'x'.repeat(121) } },
    { file, options: { a: '', b: '', c: '' } },
    { file: new File([], 'empty.txt'), options: {} },
  ]) {
    const { host, convert } = createHost()
    await host.onmessage({ data })
    expect(convert).not.toHaveBeenCalled()
    expect(host.postMessage).toHaveBeenCalledOnce()
    expect(host.postMessage.mock.calls[0][0]).toMatchObject({ ok: false })
  }
})

test('candidate worker accepts one request only, including while its first file read is pending', async () => {
  const { host, convert } = createHost()
  const file = new File(['Café'], 'synthetic.txt')
  const data = { file, options: { paper: 'a4', heading: '' } }
  await Promise.all([host.onmessage({ data }), host.onmessage({ data })])
  await host.onmessage({ data })
  expect(convert).toHaveBeenCalledOnce()
  expect(host.postMessage).toHaveBeenCalledExactlyOnceWith(candidate)
})
