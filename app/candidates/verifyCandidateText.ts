import type { PdfjsDocument, PdfjsPage } from '../src/engines/pdfjs'

// Verification concerns the visual content contract, not exact source whitespace
// round-tripping: PDF readers insert or normalize layout spaces and line breaks.
// Preserve all other Unicode code points and their page-specific order.
function canonical(text: string): string {
  return text.replace(/\s/gu, '')
}

type TextPage = PdfjsPage & {
  getTextContent(options: { disableNormalization: true }): Promise<{ items: Array<{ str: string }> }>
}

export async function verifyCandidateText(doc: PdfjsDocument, expectedPages: number, expectedText: string[], signal: AbortSignal) {
  if (doc.numPages !== expectedPages || !Array.isArray(expectedText) || expectedText.length !== expectedPages ||
    expectedText.some(text => typeof text !== 'string')) throw new Error('Candidate PDF readback failed')
  // The writer's bounded input/result is held only in-memory; never disclose it
  // in errors or telemetry. Check the intended per-page content actually reopened.
  for (let i = 0; i < expectedPages; i++) {
    if (signal.aborted) throw new Error('Candidate verification cancelled')
    const page = await doc.getPage(i + 1) as TextPage
    try {
      const { items } = await page.getTextContent({ disableNormalization: true })
      if (signal.aborted || canonical(items.map(item => item.str).join('')) !== canonical(expectedText[i])) {
        throw new Error('Candidate PDF readback failed')
      }
    } finally { page.cleanup() }
  }
}
