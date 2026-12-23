import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inspectOcrPageText } from './page-disposition.mjs'

const page = (chunks, onCancel) => ({
  streamTextContent(options) {
    assert.deepEqual(options, { includeMarkedContent: false })
    let index = 0
    return new ReadableStream({
      pull(controller) {
        if (index >= chunks.length) return controller.close()
        const chunk = chunks[index++]
        if (chunk instanceof Error) return controller.error(chunk)
        controller.enqueue(chunk)
      },
      cancel: onCancel,
    }, { highWaterMark: 0 })
  },
})

test('only clean EOF without detected text makes a page eligible', async () => {
  assert.equal(await inspectOcrPageText(page([])), 'eligible-no-detected-text')
  assert.equal(await inspectOcrPageText(page([{ items: [] }, { items: [{ str: '' }] }])), 'eligible-no-detected-text')
})
test('native, OCR, whitespace and zero-width strings all prevent whole-page OCR', async () => {
  for (const str of ['Native header', 'Prior OCR', '  ', '\u200b']) {
    let count = 0
    const input = page([{ items: [{ str }] }], () => { count++ })
    assert.equal(await inspectOcrPageText(input), 'skip-existing-text')
    assert.equal(count, 0)
  }
})
test('empty first chunk does not allow OCR before a later native header', async () => {
  const input = page([{ items: [] }, { items: [{ str: 'Header' }] }])
  assert.equal(await inspectOcrPageText(input), 'skip-existing-text')
})
test('stream failure after a partial empty result fails closed', async () => {
  assert.equal(await inspectOcrPageText(page([{ items: [] }, new Error('partial result')])), 'skip-text-inspection-failed')
})
test('failed setup and malformed chunks are not empty pages', async () => {
  assert.equal(await inspectOcrPageText({ streamTextContent() { throw new Error('unreadable') } }), 'skip-text-inspection-failed')
  for (const value of [null, {}, { items: null }, { items: [null] }, { items: [{}] }]) {
    assert.equal(await inspectOcrPageText(page([value])), 'skip-text-inspection-failed')
  }
})
test('streams that keep returning unexpected empty chunks hit the bound', async () => {
  let reads = 0
  let cancels = 0
  let releases = 0
  const p = { streamTextContent: () => ({ getReader: () => ({
    async read() { reads++; return { done: false, value: { items: [] } } },
    cancel() { cancels++ }, releaseLock() { releases++ },
  }) }) }
  assert.equal(await inspectOcrPageText(p), 'skip-text-inspection-failed')
  assert.deepEqual([reads, cancels,releases], [10000, 0, 1])
})

test('positive chunk followed by a failed read is still not a successful inspection', async () => {
  assert.equal(await inspectOcrPageText(page([{ items: [{ str: 'Native' }] }, new Error('partial result')])), 'skip-text-inspection-failed')
})
