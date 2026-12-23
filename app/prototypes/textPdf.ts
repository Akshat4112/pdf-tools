/** PT-CONV-001 bounded local conversion. Only imported by the opt-in candidate. */
import { PDFDocument } from 'pdf-lib'
import { embedTextFont, unsupportedGlyph, wrapMeasuredLine } from './textLayout'

import { TEXT_PDF_LIMITS } from './textLimits'
export { TEXT_PDF_LIMITS } from './textLimits'
const sizes = { a4: [595.28, 841.89], letter: [612, 792] } as const
const margin = 42
export interface TextPdfOptions {
  paper?: keyof typeof sizes
  heading?: string
}
export class TextPdfError extends Error {
  readonly code: 'input' | 'limit' | 'glyph' | 'layout'
  constructor(code: TextPdfError['code'], message: string) {
    super(message)
    this.code = code
    this.name = 'TextPdfError'
  }
}

export function readBoundedUtf8(bytes: Uint8Array): string {
  if (bytes.length > TEXT_PDF_LIMITS.bytes) throw new TextPdfError('limit', 'Choose a UTF-8 text file of at most 256 KiB.')
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { throw new TextPdfError('input', 'This file is not valid UTF-8.') }
  text = text.replace(/\r\n?/g, '\n')
  // Refuse controls before laying out text. Tab expansion has a documented cap.
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(text)) throw new TextPdfError('input', 'This file contains unsupported control characters.')
  const expandedLength = text.length + 3 * (text.match(/\t/g)?.length ?? 0)
  if (expandedLength > TEXT_PDF_LIMITS.chars) throw new TextPdfError('limit', 'Use at most 100,000 characters, including expanded tabs.')
  if (!text.trim()) throw new TextPdfError('input', 'Choose a text file with readable content.')
  return text.replace(/\t/g, '    ')
}

export async function makeTextPdf(bytes: Uint8Array, options: TextPdfOptions = {}) {
  const text = readBoundedUtf8(bytes)
  const paper = options.paper ?? 'a4'
  if (paper !== 'a4' && paper !== 'letter') throw new TextPdfError('input', 'Choose A4 or Letter paper.')
  const heading = options.heading ?? ''
  if (heading.length > TEXT_PDF_LIMITS.headingChars || /[\r\n\t]/u.test(heading)) {
    throw new TextPdfError('input', 'Use a single-line heading of at most 120 characters.')
  }
  const doc = await PDFDocument.create()
  const font = await embedTextFont(doc)
  const coverage = new Set(font.getCharacterSet())
  const missing = unsupportedGlyph(text, coverage) ?? unsupportedGlyph(heading, coverage)
  if (missing) throw new TextPdfError('glyph', 'The font cannot preserve ' + missing + '.')
  const tooWide = () => new TextPdfError('layout', 'A character does not fit the available page width.')
  const [width, height] = sizes[paper]
  const lineWidth = width - 2 * margin - 2 // leave a small ink overhang allowance
  let page = doc.addPage([width, height]), y = height - margin
  let pageCount = 1
  const expectedPageText: string[][] = [[]]
  function draw(line: string, size: number, step: number) {
    if (y - step < margin) {
      if (pageCount === TEXT_PDF_LIMITS.pages) throw new TextPdfError('limit', 'This layout exceeds 120 pages.')
      page = doc.addPage([width, height]); pageCount++; y = height - margin
      expectedPageText.push([])
    }
    if (line) {
      if (font.widthOfTextAtSize(line, size) > lineWidth + 0.0001) {
        throw new TextPdfError('layout', 'Measured text exceeds the available page width.')
      }
      page.drawText(line, { x: margin, y: y - size, size, font, lineHeight: step })
      expectedPageText[pageCount - 1].push(line)
    }
    y -= step
  }
  const widths = new Map<string, number>()
  const advance = (size: number) => (char: string) => {
    const key = `${size}${char}`
    const cached = widths.get(key)
    if (cached !== undefined) return cached
    const measured = font.widthOfTextAtSize(char, size)
    if (!Number.isFinite(measured) || measured < 0) throw new TextPdfError('layout', 'A character width is invalid.')
    widths.set(key, measured)
    return measured
  }
  if (heading.trim()) {
    for (const line of wrapMeasuredLine(heading, lineWidth, advance(16), tooWide)) draw(line, 16, 23)
    y -= 10
  }
  const bodyAdvance = advance(11)
  for (const physicalLine of text.split('\n')) {
    for (const line of wrapMeasuredLine(physicalLine, lineWidth, bodyAdvance, tooWide)) draw(line, 11, 16)
  }
  return { bytes: await doc.save({ addDefaultPage: false }), pageCount, expectedPageText: expectedPageText.map(lines => lines.join('\n')) }
}
