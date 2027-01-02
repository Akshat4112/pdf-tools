import { expect, test, vi } from 'vitest'
import { verifyCandidateText } from '../../candidates/verifyCandidateText'
import type { PdfjsDocument } from '../engines/pdfjs'

function document(text: string[]) {
  const cleanup = vi.fn()
  const streamTextContent = vi.fn()
  const doc = { numPages: text.length, getPage: async (i: number) => ({
    cleanup, streamTextContent: (options: unknown) => {
      streamTextContent(options)
      const content = text[i - 1]
      const stream = new ReadableStream({ start(controller) {
        controller.enqueue({ items: [{ str: content.slice(0, 3) }] })
        controller.enqueue({ items: [{ str: content.slice(3) }] })
        controller.close()
      } })
      Object.defineProperty(stream, Symbol.asyncIterator, { value: undefined })
      return stream
    },
  }) } as unknown as PdfjsDocument
  return { doc, cleanup, streamTextContent }
}

test('candidate text gate preserves non-whitespace code point order page by page', async () => {
  const { doc, cleanup, streamTextContent } = document(['Café\u00A0€', 'M² & Stra ße'])
  await expect(verifyCandidateText(doc, 2, ['Café €', 'M² & Straße'], new AbortController().signal)).resolves.toBeUndefined()
  expect(streamTextContent).toHaveBeenCalledWith({ disableNormalization: true })
  expect(cleanup).toHaveBeenCalledTimes(2)
})

test('candidate text gate refuses lost or substituted text despite a valid page count and cleans up', async () => {
  for (const [actual, expected] of [['Heading A', 'Heading B'], ['M2', 'M²'], ['Cafe', 'Café']]) {
    const { doc, cleanup } = document([actual])
    await expect(verifyCandidateText(doc, 1, [expected], new AbortController().signal)).rejects.toThrow('Candidate PDF readback failed')
    expect(cleanup).toHaveBeenCalledOnce()
  }
  await expect(verifyCandidateText(document(['A','B']).doc, 2, ['B','A'], new AbortController().signal)).rejects.toThrow('Candidate PDF readback failed')
})

test('candidate text gate rejects missing page manifest or cancelled operation before extraction', async () => {
  const { doc, streamTextContent } = document(['source'])
  await expect(verifyCandidateText(doc, 1, [], new AbortController().signal)).rejects.toThrow('Candidate PDF readback failed')
  const abort = new AbortController(); abort.abort()
  await expect(verifyCandidateText(doc, 1, ['source'], abort.signal)).rejects.toThrow('Candidate verification cancelled')
  expect(streamTextContent).not.toHaveBeenCalled()
})

test('abort releases an in-flight text read even if the underlying stream cancel never settles', async () => {
  const cleanup = vi.fn()
  const cancelled = vi.fn(() => new Promise<void>(() => {}))
  let pulled!: () => void
  const started = new Promise<void>(resolve => { pulled = resolve })
  const stream = new ReadableStream({
    pull() { pulled(); return new Promise<void>(() => {}) },
    cancel: cancelled,
  }, { highWaterMark: 0 })
  const doc = { numPages: 1, getPage: async () => ({
    cleanup, streamTextContent: () => stream,
  }) } as unknown as PdfjsDocument
  const abort = new AbortController()
  const verification = verifyCandidateText(doc, 1, ['synthetic'], abort.signal)
  const assertion = expect(verification).rejects.toThrow('Candidate verification cancelled')
  await started
  abort.abort()
  await assertion
  expect(cancelled).toHaveBeenCalledOnce()
  expect(cleanup).toHaveBeenCalledOnce()
  expect(stream.locked).toBe(false)
})
