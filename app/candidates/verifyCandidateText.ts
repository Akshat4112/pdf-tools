import type { PdfjsDocument, PdfjsPage } from '../src/engines/pdfjs'

// Verification concerns the visual content contract, not exact source whitespace
// round-tripping: PDF readers insert or normalize layout spaces and line breaks.
// Preserve all other Unicode code points and their page-specific order.
function canonical(text: string): string {
  return text.replace(/\s/gu, '')
}

type TextPage = PdfjsPage & {
  streamTextContent(options: { disableNormalization: true }): ReadableStream<{ items: Array<{ str: string }> }>
}

export async function verifyCandidateText(doc: PdfjsDocument, expectedPages: number, expectedText: string[], signal: AbortSignal) {
  if (doc.numPages !== expectedPages || !Array.isArray(expectedText) || expectedText.length !== expectedPages ||
    expectedText.some(text => typeof text !== 'string')) throw new Error('Candidate PDF readback failed')
  // PDF.js getTextContent uses a ReadableStream async iterator, which is not
  // always supported in WebKit. Consume the same stream with its standard reader.
  for (let i = 0; i < expectedPages; i++) {
    if (signal.aborted) throw new Error('Candidate verification cancelled')
    const page = await doc.getPage(i + 1) as TextPage
    try {
      const expected = canonical(expectedText[i])
      const reader = page.streamTextContent({ disableNormalization: true }).getReader()
      let actual = '', done = false
      try {
        while (!done) {
          if (signal.aborted) throw new Error('Candidate verification cancelled')
          const next = await reader.read()
          if (next.done) { done = true; break }
          for (const item of next.value.items) {
            if (typeof item.str !== 'string') throw new Error('Candidate PDF readback failed')
            actual += canonical(item.str)
            if (actual.length > expected.length) throw new Error('Candidate PDF readback failed')
          }
        }
        if (signal.aborted || actual !== expected) throw new Error('Candidate PDF readback failed')
      } finally {
        if (!done) await reader.cancel().catch(() => undefined)
        reader.releaseLock()
      }
    } finally { page.cleanup() }
  }
}
