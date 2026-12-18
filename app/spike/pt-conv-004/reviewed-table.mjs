const MAX_AXIS = 128
const MAX_CELL = 32767
const MAX_TEXT = 1_000_000

function freezeRows(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_AXIS) return null
  const columns = rows[0]?.length
  if (!Number.isInteger(columns) || columns < 1 || columns > MAX_AXIS) return null
  const copy = []
  let length = 0
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== columns) return null
    const values = []
    for (const value of row) {
      if (typeof value !== 'string' || value.length > MAX_CELL) return null
      length += value.length
      if (length > MAX_TEXT) return null
      values.push(value)
    }
    copy.push(Object.freeze(values))
  }
  return Object.freeze(copy)
}

// Call begin synchronously on every source or grid change, before extraction.
// Keeps only a local, immutable review snapshot; no exporter or UI is mounted.
export function createReviewedTable() {
  let request = null
  let snapshot = null
  let approved = null

  function replace(rows) {
    approved = null
    snapshot = Object.freeze({ rows })
    return snapshot
  }

  return Object.freeze({
    begin() {
      approved = snapshot = null
      request = Object.freeze({})
      return request
    },
    complete(token, extraction) {
      if (request === null || token !== request) return null
      request = null // one response per extraction, including a failure
      if (extraction?.status !== 'candidate') return null
      const rows = freezeRows(extraction.rows)
      return rows ? replace(rows) : null
    },
    edit(view, row, column, value) {
      if (snapshot === null || view !== snapshot || !Number.isInteger(row) ||
          !Number.isInteger(column) || row < 0 || column < 0 ||
          row >= snapshot.rows.length || column >= snapshot.rows[0].length) return null
      const draft = snapshot.rows.map((r, i) => i === row ? r.map((v, j) => j === column ? value : v) : r)
      const rows = freezeRows(draft)
      return rows ? replace(rows) : null
    },
    approve(view, { comparedWithSource = false } = {}) {
      if (snapshot === null || view !== snapshot || comparedWithSource !== true) return false
      approved = view
      return true
    },
    // The consumer must recheck this immediately before publishing an async result.
    exportRows(view) {
      return approved !== null && view === approved ? approved.rows : null
    },
  })
}
