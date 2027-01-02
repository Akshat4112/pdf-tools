const MAX_AXIS = 128
const MAX_CELL = 32767
const MAX_UNITS = 1_000_000

// Restrict this prototype to an explicit literal subset, without rewriting
// user data. Quoting preserves field boundaries, not spreadsheet cell types.
function isAllowed(value) {
  for (const line of value.split(/\r\n|\n/u)) {
    // Only LF and CRLF have explicit field-internal line semantics here.
    // Unicode line/paragraph separators are refused rather than assuming
    // different spreadsheet importers all treat their following text alike.
    if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(line)) return false
    const leading = line.normalize('NFKC').trimStart()
    const original = line.trimStart()
    if (leading === '') continue
    if (/^[\p{L}\p{Nd}]/u.test(leading) && /^[\p{L}\p{Nd}]/u.test(original)) continue
    if (/^-[0-9]+(?:[.,][0-9]+)?$/u.test(original)) continue
    return false
  }
  return true
}

// Takes a previously reviewed rectangular table. Throws before returning any
// output for a refused value. Consumers can offer explicitly typed XLSX instead.
export function serializeReviewedCsv(rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_AXIS) {
    throw new RangeError('CSV row count is outside the supported range')
  }
  const width = rows[0]?.length
  if (!Number.isInteger(width) || width < 1 || width > MAX_AXIS) {
    throw new RangeError('CSV column count is outside the supported range')
  }
  let units = 0
  const lines = []
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    if (!Array.isArray(row) || row.length !== width) throw new TypeError('Expected rectangular CSV rows')
    const fields = []
    for (let c = 0; c < width; c++) {
      const field = row[c]
      if (typeof field !== 'string') throw new TypeError('Expected CSV string values')
      if (field.length > MAX_CELL || (units += field.length) > MAX_UNITS) {
        throw new RangeError('CSV text exceeds the supported size')
      }
      if (!isAllowed(field)) throw new TypeError('CSV value outside the literal subset at row ' + (r + 1) + ', column ' + (c + 1))
      fields.push('"' + field.replaceAll('"', '""') + '"')
    }
    lines.push(fields.join(','))
  }
  return lines.join('\r\n') + '\r\n'
}
