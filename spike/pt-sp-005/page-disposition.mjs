/**
 * Gate whole-page OCR against PDF.js text extraction. This is a conservative
 * preflight, not a coverage claim: mixed content and prior OCR both take the
 * same skip path. Do not write an OCR layer after an error, and don't report
 * skipped pages as fully searchable. Probe the exact immutable input to OCR.
 */
export async function inspectOcrPageText(page) {
  let reader
  let foundText = false
  try {
    // Explicit reader works even where ReadableStream is not async-iterable.
    reader = page.streamTextContent({ includeMarkedContent: false }).getReader()
    // Bound streams that keep returning chunks without reaching EOF.
    for (let reads = 0; reads < 10000; reads++) {
      const result = await reader.read()
      if (result?.done === true) {
        return foundText ? 'skip-existing-text' : 'eligible-no-detected-text'
      }
      if (result?.done !== false || !Array.isArray(result.value?.items)) {
        return 'skip-text-inspection-failed'
      }
      for (const item of result.value.items) {
        if (typeof item?.str !== 'string') return 'skip-text-inspection-failed'
        // Non-empty but blank-looking text also errs on the side of skipping.
        if (item.str.length !== 0) foundText = true
      }
    }
    return 'skip-text-inspection-failed'
  } catch {
    return 'skip-text-inspection-failed'
  } finally {
    // Drain normal streams to EOF. Cancel after a positive chunk can race
    // PDF.js's worker closing the stream. The caller owns the document.
    reader?.releaseLock()
  }
}
