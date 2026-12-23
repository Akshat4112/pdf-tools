const MAX_AXIS = 128
const MAX_CELL = 32767
const MAX_TEXT = 1_000_000
const XML = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const escaped = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }
// Refuse OOXML-escaped literals until compatible readers agree on their round-trip.
const RESERVED = /_x[\da-f]{4}_/iu
const UNSUPPORTED = /[^\u0009\u000A\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u

function columnName(index) {
  let n = index + 1
  let letters = ''
  while (n > 0) {
    n--
    letters = String.fromCharCode(65 + n % 26) + letters
    n = Math.floor(n / 26)
  }
  return letters
}

// Emits only worksheet XML, not an XLSX package. The caller must pass the
// approved snapshot and use a trusted workbook shell, not an uploaded template.
export function serializeTextWorksheet(rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_AXIS) {
    throw new RangeError('Worksheet row count is outside the supported range')
  }
  const cols = rows[0]?.length
  if (!Number.isInteger(cols) || cols < 1 || cols > MAX_AXIS) {
    throw new RangeError('Worksheet column count is outside the supported range')
  }
  let units = 0
  const parts = ['<?xml version="1.0" encoding="UTF-8"?>',
    '<worksheet xmlns="' + XML + '"><sheetData>']
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    if (!Array.isArray(row) || row.length !== cols) throw new TypeError('Expected rectangular worksheet rows')
    parts.push('<row r="' + (r + 1) + '">')
    for (let c = 0; c < cols; c++) {
      const value = row[c]
      if (typeof value !== 'string') throw new TypeError('Expected a string worksheet cell')
      if (value.length > MAX_CELL || (units += value.length) > MAX_TEXT) {
        throw new RangeError('Worksheet text exceeds the supported size')
      }
      if (UNSUPPORTED.test(value) || RESERVED.test(value)) throw new TypeError('Unsupported worksheet text')
      const address = columnName(c) + (r + 1)
      parts.push('<c r="' + address + '" t="inlineStr"><is><t xml:space="preserve">',
        value.replace(/[&<>]/gu, c => escaped[c]), '</t></is></c>')
    }
    parts.push('</row>')
  }
  parts.push('</sheetData></worksheet>')
  return parts.join('')
}
