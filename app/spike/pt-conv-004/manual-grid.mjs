// Inputs are selectable text spans in unrotated crop-relative page points.
// y is a text baseline, not a bounding box. This groups a supplied grid;
// it neither infers table geometry nor certifies the candidate for export.
const MAX_AXIS = 129
const MAX_SPANS = 20000
const MAX_TEXT = 1_000_000

function validAxis(axis, bound) {
  return Array.isArray(axis) && axis.length >= 2 && axis.length <= MAX_AXIS &&
    Array.from(axis).every((v, i) => Number.isFinite(v) && v >= 0 &&
      v <= bound && (i === 0 || v - axis[i - 1] >= 2))
}

function slot(axis, value) {
  return axis.findIndex((start, i) => start <= value && value < axis[i + 1])
}

function cellText(spans) {
  const lines = []
  for (const span of spans.sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (!lines.length || span.y - lines.at(-1).y > 1) lines.push({ y: span.y, spans: [] })
    lines.at(-1).spans.push(span)
  }
  return lines.map(line => {
    const ordered = line.spans.sort((a, b) => a.x - b.x)
    let result = '', prior
    for (const span of ordered) {
      if (prior && span.x < prior.x + prior.width - 0.25) return null
      if (prior && (span.x - (prior.x + prior.width) > 0.5 ||
          /\s$/u.test(prior.text) || /^\s/u.test(span.text))) result += ' '
      result += span.text.trim()
      prior = span
    }
    return result
  })
}

export function groupManualGrid({ x, y, pageWidth, pageHeight, spans } = {}) {
  const review = reason => ({ status: 'review', reason })
  if (!Number.isFinite(pageWidth) || !Number.isFinite(pageHeight) ||
      !validAxis(x, pageWidth) || !validAxis(y, pageHeight)) return review('invalid-grid')
  if (!Array.isArray(spans) || spans.length > MAX_SPANS) return review('span-limit')
  const cells = y.slice(1).map(() => x.slice(1).map(() => []))
  let assigned = 0, outside = 0, textLength = 0
  for (const span of spans) {
    if (typeof span?.text !== 'string') return review('invalid-span')
    textLength += span.text.length
    if (textLength > MAX_TEXT) return review('text-limit')
    if (!span.text.trim()) continue
    const { x: left, y: baseline, width } = span
    const right = left + width
    if (![left, baseline, width, right].every(Number.isFinite) || width <= 0 ||
        right <= left) return review('invalid-span')
    const row = slot(y, baseline)
    if (row < 0 || right <= x[0] || left >= x.at(-1)) {
      outside++
      continue
    }
    if (span.horizontal !== true || span.direction !== 'ltr' ||
        /[\r\n]/u.test(span.text)) return review('unsupported-text')
    const col = slot(x, left)
    if (col < 0 || right > x[col + 1]) return review('crossing-column')
    cells[row][col].push(span)
    assigned++
  }
  if (!assigned) return review('no-selectable-cell-text')
  const rows = []
  for (const row of cells) {
    const values = []
    for (const cell of row) {
      const lines = cellText(cell)
      if (lines.includes(null)) return review('overlapping-text')
      values.push(lines.join('\n'))
    }
    rows.push(values)
  }
  return { status: 'candidate', rows, assigned, outside }
}
