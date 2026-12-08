/** PT-CONV-002 testable local prototype. Not registered or imported by the application. */
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb } from 'pdf-lib'
import { OVERLAY_FONT_BASE64 } from '../src/assets/overlayFont'

export const CSV_PDF_LIMITS = { bytes: 256 * 1024, chars: 100_000, records: 1000, columns: 12, cellChars: 4000, pages: 120 } as const
export type CsvDelimiter = ',' | ';' | '\t'
export class CsvPdfError extends Error {
  constructor(public readonly code: 'input' | 'quote' | 'columns' | 'limit' | 'glyph' | 'layout', message: string) {
    super(message)
    this.name = 'CsvPdfError'
  }
}

export function parseBoundedCsv(bytes: Uint8Array, delimiter: CsvDelimiter = ','): string[][] {
  if (delimiter !== ',' && delimiter !== ';' && delimiter !== '\t') throw new CsvPdfError('input', 'Choose comma, semicolon or tab as the delimiter.')
  if (bytes.length > CSV_PDF_LIMITS.bytes) throw new CsvPdfError('limit', 'Use a CSV of at most 256 KiB.')
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n') }
  catch { throw new CsvPdfError('input', 'This file is not valid UTF-8.') }
  if (!text.trim()) throw new CsvPdfError('input', 'Choose a CSV with a header and data.')
  if (text.length > CSV_PDF_LIMITS.chars) throw new CsvPdfError('limit', 'Use a CSV with at most 100,000 normalized text units.')
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(text)) throw new CsvPdfError('input', 'This file contains unsupported control characters.')

  const result: string[][] = []
  let row: string[] = [], cell = ''
  let state: 'start' | 'unquoted' | 'quoted' | 'closed' = 'start'
  const quoteError = () => new CsvPdfError('quote', `Malformed quoting in record ${result.length + 1}.`)
  const append = (char: string) => {
    if (cell.length >= CSV_PDF_LIMITS.cellChars) throw new CsvPdfError('limit', 'A cell exceeds 4,000 text units.')
    cell += char
  }
  const endCell = () => {
    if (row.length >= CSV_PDF_LIMITS.columns) throw new CsvPdfError('limit', 'Use at most 12 columns.')
    row.push(cell)
    cell = ''
  }
  const endRow = () => {
    endCell()
    if (result.length >= CSV_PDF_LIMITS.records) throw new CsvPdfError('limit', 'Use at most 1,000 records, including the header.')
    if (result.length && row.length !== result[0].length) {
      throw new CsvPdfError('columns', `Record ${result.length + 1} does not match the header column count.`)
    }
    result.push(row)
    row = []
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (state === 'quoted') {
      if (char === '"' && text[i + 1] === '"') { append('"'); i++; continue }
      if (char === '"') state = 'closed'
      else append(char)
      continue
    }
    if (char === '\n') { endRow(); state = 'start'; continue }
    if (char === delimiter) { endCell(); state = 'start'; continue }
    if (state === 'closed') throw quoteError()
    if (char === '"') {
      if (state !== 'start') throw quoteError()
      state = 'quoted'
    } else {
      append(char)
      state = 'unquoted'
    }
  }
  if (state === 'quoted') throw quoteError()
  // No phantom record for a terminal line separator; preserve a trailing empty cell.
  if (state !== 'start' || row.length) endRow()
  if (result.length < 2 || result[0].every(value => !value.trim())) {
    throw new CsvPdfError('input', 'Include a non-empty header row and at least one data record.')
  }
  return result
}

const top = 36, left = 36, padding = 6, size = 10, step = 14
const simpleLatin = /^[\x20-\x7e\xa0-\xac\xae-\u017f\u2010-\u2015\u2018-\u201d\u2022\u2026\u20ac]$/u

export async function makeCsvPdf(bytes: Uint8Array, options: { delimiter?: CsvDelimiter; orientation?: 'portrait' | 'landscape' } = {}) {
  const rows = parseBoundedCsv(bytes, options.delimiter)
  const orientation = options.orientation ?? 'portrait'
  if (orientation !== 'portrait' && orientation !== 'landscape') throw new CsvPdfError('input', 'Choose portrait or landscape.')
  const [width, height] = orientation === 'portrait' ? [595.28, 841.89] : [841.89, 595.28]
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const font = await doc.embedFont(Uint8Array.from(atob(OVERLAY_FONT_BASE64), ch => ch.charCodeAt(0)), {
    subset: false, features: { liga: false, clig: false, dlig: false, kern: false },
  })
  const coverage = new Set(font.getCharacterSet())
  const advances = new Map<string, number>()
  let renderUnits = 0
  for (const [i, row] of rows.entries()) {
    for (const [col, raw] of row.entries()) {
      // Preserve delimiters until parsing is complete. Only rendering expands tabs.
      const display = raw.replace(/\t/g, '    ')
      renderUnits += display.length
      if (renderUnits > CSV_PDF_LIMITS.chars) throw new CsvPdfError('limit', 'Expanded table text exceeds 100,000 text units.')
      for (const char of display) {
        if (char === '\n') continue
        const cp = char.codePointAt(0)!
        if (!simpleLatin.test(char) || !coverage.has(cp)) {
          throw new CsvPdfError('glyph', `Record ${i + 1}, column ${col + 1}: cannot preserve U+${cp.toString(16).toUpperCase().padStart(4, '0')}.`)
        }
        if (!advances.has(char)) advances.set(char, font.widthOfTextAtSize(char, size))
      }
      row[col] = display
    }
  }

  const count = rows[0].length
  const usable = width - 2 * left
  const min = 34
  const weights = rows[0].map((_, col) =>
    Math.sqrt(Math.min(32, Math.max(5, ...rows.map(row => Math.min(row[col].length, 32))))),
  )
  const sumWeights = weights.reduce((sum, w) => sum + w, 0)
  const widths = weights.map(weight => min + (usable - count * min) * weight / sumWeights)
  const at = widths.map((_, col) => left + widths.slice(0, col).reduce((sum, w) => sum + w, 0))
  function wrap(value: string, col: number) {
    const max = widths[col] - 2 * padding - 1
    const lines: string[] = []
    for (const physical of value.split('\n')) {
      if (!physical) { lines.push(''); continue }
      for (let from = 0; from < physical.length;) {
        let end = from, lastSpace = from, used = 0
        while (end < physical.length && used + advances.get(physical[end])! <= max) {
          used += advances.get(physical[end])!
          end++
          if (physical[end - 1] === ' ') lastSpace = end
        }
        if (end === from) throw new CsvPdfError('layout', 'A cell character does not fit its column.')
        if (end < physical.length && lastSpace > from) end = lastSpace
        const line = physical.slice(from, end)
        if (font.widthOfTextAtSize(line, size) > max + 0.0001) throw new CsvPdfError('layout', 'A measured line does not fit its column.')
        lines.push(line)
        from = end
      }
    }
    return lines
  }
  const head = rows[0].map(wrap)
  const headLines = Math.max(...head.map(cell => cell.length))
  const headHeight = headLines * step + 2 * padding
  const fullBody = height - 2 * top - headHeight
  if (fullBody < step + 2 * padding) throw new CsvPdfError('layout', 'The repeated header leaves no space for data.')

  let page = doc.addPage([width, height]), y = height - top, pages = 1
  function section(cells: string[][], offset: number, lines: number, header: boolean) {
    const h = lines * step + 2 * padding
    for (const [col, cell] of cells.entries()) {
      page.drawRectangle({
        x: at[col], y: y - h, width: widths[col], height: h,
        color: header ? rgb(0.9, 0.94, 1) : rgb(1, 1, 1),
        borderColor: rgb(0.67, 0.71, 0.76), borderWidth: 0.5,
      })
      for (let line = 0; line < lines; line++) {
        const text = cell[offset + line]
        if (text) page.drawText(text, { x: at[col] + padding, y: y - padding - size - step * line, size, font, lineHeight: step })
      }
    }
    y -= h
  }
  section(head, 0, headLines, true)
  const next = () => {
    if (pages >= CSV_PDF_LIMITS.pages) throw new CsvPdfError('limit', 'This table exceeds 120 PDF pages.')
    pages++
    page = doc.addPage([width, height])
    y = height - top
    section(head, 0, headLines, true)
  }
  for (const raw of rows.slice(1)) {
    const cells = raw.map(wrap)
    const total = Math.max(...cells.map(cell => cell.length))
    const rowHeight = total * step + 2 * padding
    if (rowHeight <= fullBody && rowHeight > y - top) next()
    for (let offset = 0; offset < total;) {
      const room = Math.floor((y - top - 2 * padding) / step)
      if (room < 1) { next(); continue }
      const lines = Math.min(room, total - offset)
      section(cells, offset, lines, false)
      offset += lines
    }
  }
  return { bytes: await doc.save({ addDefaultPage: false }), pageCount: pages }
}
