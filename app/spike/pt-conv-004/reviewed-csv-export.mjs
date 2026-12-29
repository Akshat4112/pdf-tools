import { serializeReviewedCsv } from './reviewed-csv.mjs'

// Evaluation-only: returns bytes only while the same immutable snapshot
// remains approved. A future asynchronous UI must call readBytes immediately
// before publication; this is not a browser download or production route.
export function prepareReviewedCsv(review, view) {
  const rows = review.exportRows(view)
  if (rows === null) throw new TypeError('Current source comparison and review are required')
  const csv = serializeReviewedCsv(rows)
  return Object.freeze({
    readBytes() {
      if (review.exportRows(view) !== rows) throw new TypeError('Current source comparison and review are required')
      return new TextEncoder().encode(csv)
    },
  })
}
