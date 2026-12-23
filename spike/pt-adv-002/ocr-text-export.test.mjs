import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildOcrTextExport } from './ocr-text-export.mjs'

test('single-page download preserves UTF-8 bytes and line ends', async () => {
  const text = 'Grüße aus Köln\r\nStraße 14\n'
  const { blob } = buildOcrTextExport([1], [{ page: 1, text, confidence: 92 }])
  assert.equal(blob.type, 'text/plain;charset=utf-8')
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), new TextEncoder().encode(text))
})

test('multipage output respects selection order, including empty pages', async () => {
  const { blob, pages } = buildOcrTextExport([4, 2, 1], [
    { page: 2, text: ' \n', confidence: 12 },
    { page: 1, text: 'last', confidence: 95 },
    { page: 4, text: 'first', confidence: 98 },
  ])
  assert.equal(await blob.text(), 'Page 4\nfirst\n\nPage 2\n\n\nPage 1\nlast')
  assert.deepEqual(pages.map(p => [p.page, p.state]), [[4, 'recognized'], [2, 'empty'], [1, 'recognized']])
})

test('all-empty selection has no downloadable blob', () => {
  const result = buildOcrTextExport([1, 2], [{ page: 1, text: '' }, { page: 2, text: ' \t' }])
  assert.equal(result.blob, null)
  assert.deepEqual(result.pages.map(p => p.confidence), [null, null])
})

test('review thresholds are opt-in and never rewrite text', async () => {
  const results = [{ page: 1, text: 'BIZ', confidence: 81 }, { page: 2, text: 'B12', confidence: 85 }]
  const baseline = buildOcrTextExport([1, 2], results)
  const scored = buildOcrTextExport([1, 2], results, { reviewBelow: 85 })
  assert.deepEqual(baseline.pages.map(p => p.state), ['recognized', 'recognized'])
  assert.deepEqual(scored.pages.map(p => p.state), ['low-confidence', 'recognized'])
  assert.equal(await scored.blob.text(), await baseline.blob.text())
})

test('absent and invalid scores are unscored rather than reliable', () => {
  for (const confidence of [undefined, null, NaN, Infinity, -1, 101, '95']) {
    const { pages } = buildOcrTextExport([1], [{ page: 1, text: 'some text', confidence }], { reviewBelow: 90 })
    assert.deepEqual([pages[0].state, pages[0].confidence], ['unscored', null])
  }
})

test('rejects duplicate, invalid and empty selections', () => {
  for (const selected of [[], [1, 1], [0], [1.5], [NaN]]) {
    assert.throws(() => buildOcrTextExport(selected, []), /distinct positive/)
  }
})

test('does not package incomplete, duplicate, or unrelated results', () => {
  const p = { page: 1, text: 'first' }
  assert.throws(() => buildOcrTextExport([1, 2], [p]), /Incomplete/)
  assert.throws(() => buildOcrTextExport([1], [p, p]), /duplicate/)
  assert.throws(() => buildOcrTextExport([1], [{ page: 2, text: 'unrelated' }]), /Unexpected/)
})

test('rejects invalid text and invalid configuration', () => {
  assert.throws(() => buildOcrTextExport([1], [{ page: 1, text: null }]), /Expected OCR text/)
  for (const reviewBelow of [null, 101, Infinity]) {
    assert.throws(() => buildOcrTextExport([1], [], { reviewBelow }), /Invalid review threshold/)
  }
})
