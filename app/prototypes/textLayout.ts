import fontkit from '@pdf-lib/fontkit'
import type { PDFDocument } from 'pdf-lib'
import { OVERLAY_FONT_BASE64 } from '../src/assets/overlayFont'

// A deliberately bounded Latin subset: never silently map unsupported Unicode.
const simpleLatin = /^[\x20-\x7e\xa0-\xac\xae-\u017f\u2010-\u2015\u2018-\u201d\u2022\u2026\u20ac]$/u

export async function embedTextFont(doc: PDFDocument) {
  doc.registerFontkit(fontkit)
  return doc.embedFont(Uint8Array.from(atob(OVERLAY_FONT_BASE64), ch => ch.charCodeAt(0)), {
    subset: false, features: { liga: false, clig: false, dlig: false, kern: false },
  })
}

export function unsupportedGlyph(text: string, coverage: ReadonlySet<number>): string | undefined {
  for (const char of text) {
    if (char === '\n') continue
    const cp = char.codePointAt(0)!
    if (!simpleLatin.test(char) || !coverage.has(cp)) return 'U+' + cp.toString(16).toUpperCase().padStart(4, '0')
  }
}

export function* wrapMeasuredLine(line: string, maxWidth: number, advance: (char: string) => number, tooWide: () => Error) {
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) throw tooWide()
  if (!line) { yield ''; return }
  // Prefer ASCII space boundaries; never discard a source character.
  for (let from = 0; from < line.length;) {
    let end = from, lastSpace = from, used = 0
    while (end < line.length) {
      const width = advance(line[end])
      if (!Number.isFinite(width) || width < 0) throw tooWide()
      const next = used + width
      if (!Number.isFinite(next)) throw tooWide()
      if (next > maxWidth) break
      used = next
      end++
      if (line[end - 1] === ' ') lastSpace = end
    }
    if (end === from) throw tooWide()
    if (end < line.length && lastSpace > from) end = lastSpace
    yield line.slice(from, end)
    from = end
  }
}
