/** PT-CONV-001 local prototype. Not imported by the application or any route. */
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument } from 'pdf-lib'
import { OVERLAY_FONT_BASE64 } from '../src/assets/overlayFont'

export const TEXT_PDF_LIMITS = { bytes: 256 * 1024, chars: 100_000, headingChars: 120, pages: 120 } as const
const sizes = { a4: [595.28, 841.89], letter: [612, 792] } as const
const margin = 42
const supportedText = /^[\x20-\x7e\xa0-\xac\xae-\u017f\u2010-\u2015\u2018-\u201d\u2022\u2026\u20ac]$/u
export interface TextPdfOptions {
  paper?: keyof typeof sizes
  heading?: string
}
export class TextPdfError extends Error {
  constructor(public readonly code: 'input' | 'limit' | 'glyph' | 'layout', message: string) {
    super(message)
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

function assertGlyphs(text: string, coverage: Set<number>) {
  for (const char of text) {
    if (char === '\n') continue
    const code = char.codePointAt(0)!
    if (!supportedText.test(char) || !coverage.has(code)) {
      throw new TextPdfError('glyph', `The prototype font cannot preserve U+${code.toString(16).toUpperCase().padStart(4, '0')}.`)
    }
  }
}

function* wrapLine(line: string, maxWidth: number, advance: (char: string) => number) {
  if (!line) { yield ''; return }
  // Prefer words at ASCII spaces, but preserve every character. A long word
  // is split at glyph boundaries; input was checked to be uncombined Latin.
  for (let from = 0; from < line.length;) {
    let end = from, lastSpace = from, used = 0
    while (end < line.length) {
      const next = used + advance(line[end])
      if (next > maxWidth) break
      used = next
      end++
      if (line[end - 1] === ' ') lastSpace = end
    }
    if (end === from) throw new TextPdfError('layout', 'A character does not fit the available page width.')
    if (end < line.length && lastSpace > from) end = lastSpace
    yield line.slice(from, end)
    from = end
  }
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
  doc.registerFontkit(fontkit)
  // Use the existing OFL-1.1 project font; no download or new asset. Turn off
  // Latin ligatures and kerning to keep PDF placement and ToUnicode predictable.
  const font = await doc.embedFont(Uint8Array.from(atob(OVERLAY_FONT_BASE64), ch => ch.charCodeAt(0)), {
    subset: false, features: { liga: false, clig: false, dlig: false, kern: false },
  })
  const coverage = new Set(font.getCharacterSet())
  assertGlyphs(text, coverage)
  assertGlyphs(heading, coverage)
  const [width, height] = sizes[paper]
  const lineWidth = width - 2 * margin - 2 // leave a small ink overhang allowance
  let page = doc.addPage([width, height]), y = height - margin
  let pageCount = 1
  function draw(line: string, size: number, step: number) {
    if (y - step < margin) {
      if (pageCount === TEXT_PDF_LIMITS.pages) throw new TextPdfError('limit', 'This layout exceeds 120 pages.')
      page = doc.addPage([width, height]); pageCount++; y = height - margin
    }
    if (line) {
      if (font.widthOfTextAtSize(line, size) > lineWidth + 0.0001) {
        throw new TextPdfError('layout', 'Measured text exceeds the available page width.')
      }
      page.drawText(line, { x: margin, y: y - size, size, font, lineHeight: step })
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
    for (const line of wrapLine(heading, lineWidth, advance(16))) draw(line, 16, 23)
    y -= 10
  }
  const bodyAdvance = advance(11)
  for (const physicalLine of text.split('\n')) {
    for (const line of wrapLine(physicalLine, lineWidth, bodyAdvance)) draw(line, 11, 16)
  }
  return { bytes: await doc.save({ addDefaultPage: false }), pageCount }
}
