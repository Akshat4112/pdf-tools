/** Candidate-only limits, not approved for a public route. */
export const DOCX_LIMITS = Object.freeze({ bytes: 2 * 1024 * 1024, pages: 20,
  pagePoints: 2000, itemsPerPage: 4000, operatorsPerPage: 20_000,
  paragraphs: 1200, paragraphChars: 1000, chars: 40_000, packageBytes: 1024 * 1024, timeoutMs: 30_000 })
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
export class ReconstructionError extends Error {
  constructor(message: string) { super(message); this.name = 'ReconstructionError' }
}
const allowed = /^[\x20-\x7e\xa0-\xac\xae-\xff\u2010-\u2015\u2018-\u201d\u2022\u2026\u20ac]+$/u
export function policyText(value: string) {
  if (!value || !allowed.test(value)) throw new ReconstructionError('This text uses characters outside the supported simple Latin and punctuation subset.')
  return value
}
export function checkAbort(signal: AbortSignal) {
  if (signal.aborted) throw new ReconstructionError('Conversion cancelled.')
}
export function validateParagraphs(pages: string[][]) {
  if (!Array.isArray(pages) || pages.length < 1 || pages.length > DOCX_LIMITS.pages) throw new ReconstructionError('This document exceeds the candidate page limit.')
  let lines=0, chars=0
  for (const page of pages) {
    if (!Array.isArray(page) || !page.length) throw new ReconstructionError('A page has no supported selectable text. OCR is not available in this candidate.')
    for (const line of page) {
      if (typeof line !== 'string' || !line.trim() || line.length > DOCX_LIMITS.paragraphChars ||
          ++lines > DOCX_LIMITS.paragraphs || (chars+=line.length) > DOCX_LIMITS.chars) {
        throw new ReconstructionError('The extracted text exceeds the candidate limits.')
      }
      policyText(line)
    }
  }
  return { lines, chars }
}
