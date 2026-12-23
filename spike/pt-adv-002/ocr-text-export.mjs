const mediaType = 'text/plain;charset=utf-8'

function isPageNumber(value) {
  return Number.isSafeInteger(value) && value >= 1
}

function isScore(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
}

/**
 * Package only a completed OCR selection. selectedPages is in output order;
 * results can arrive in any order. Supply no threshold until it is validated
 * for the configured OCR engine and corpus. Scores are not probabilities.
 */
export function buildOcrTextExport(selectedPages, results, { reviewBelow } = {}) {
  const selection = new Set(selectedPages)
  if (!selection.size || selection.size !== selectedPages.length ||
      !selectedPages.every(isPageNumber)) {
    throw new RangeError('Select distinct positive page numbers')
  }
  if (reviewBelow !== undefined && !isScore(reviewBelow)) {
    throw new RangeError('Invalid review threshold')
  }

  const byPage = new Map()
  for (const { page, text, confidence } of results) {
    if (!selection.has(page) || byPage.has(page)) {
      throw new RangeError('Unexpected or duplicate OCR result')
    }
    if (typeof text !== 'string') throw new TypeError('Expected OCR text')
    const hasText = text.trim().length > 0
    const score = hasText && isScore(confidence) ? confidence : null
    byPage.set(page, {
      page,
      text,
      confidence: score,
      state: !hasText ? 'empty'
        : score === null ? 'unscored'
        : reviewBelow !== undefined && score < reviewBelow ? 'low-confidence'
        : 'recognized',
    })
  }
  if (byPage.size !== selection.size) throw new RangeError('Incomplete OCR selection')

  const pages = selectedPages.map(page => byPage.get(page))
  if (pages.every(page => page.state === 'empty')) return { pages, blob: null }

  // Never silently omit a selected page. Keep labels outside the OCR payload
  // and do not manufacture text for a page the engine did not recognize.
  const text = pages.length === 1 ? pages[0].text
    : pages.map(page => `Page ${page.page}\n${page.state === 'empty' ? '' : page.text}`).join('\n\n')
  return { pages, blob: new Blob([text], { type: mediaType }) }
}
