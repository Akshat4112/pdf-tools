import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const source = await readFile(new URL('./browser-cancel-worker.js', import.meta.url), 'utf8')

// The real classic worker script is evaluated with a fake engine solely to
// check score edge cases that cannot be forced through the real OCR engine.
async function capture(data) {
  const messages = []
  let terminated = 0
  const self = {
    location: { href: 'http://127.0.0.1/pdf-tools/ocr-proof/browser-cancel-worker.js' },
    Tesseract: {
      PSM: { SINGLE_LINE: '7' },
      async createWorker() {
        return {
          async setParameters() {},
          async recognize() { return { data } },
          async terminate() { terminated++ },
        }
      },
    },
    postMessage(value) { messages.push(structuredClone(value)) },
  }
  runInNewContext(source, { self, URL, importScripts() {} })
  await self.onmessage({ data: { lang: 'eng', image: new ArrayBuffer(1) } })
  assert.equal(terminated, 1)
  assert.equal(messages.length, 1)
  return messages[0]
}

test('retains the full finite score including endpoints without rounding', async () => {
  for (const confidence of [0, 72.5, 100]) {
    assert.deepEqual(await capture({ text: ' A ', confidence }), { text: 'A', confidence })
  }
})
test('uses null rather than converting or clipping invalid scores', async () => {
  for (const confidence of [undefined, null, NaN, Infinity, -1, 101, '80']) {
    assert.deepEqual(await capture({ text: 'A', confidence }), { text: 'A', confidence: null })
  }
})
test('a whitespace-only page never carries a score', async () => {
  assert.deepEqual(await capture({ text: '\n\t ', confidence: 99 }), { text: '', confidence: null })
})
