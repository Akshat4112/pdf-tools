import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertOcrRasterSize, isOpaqueWhiteRaster } from './opaque-white.mjs'

const white = (n = 1) => new Uint8ClampedArray(n * 4).fill(255)

test('skips a fully opaque exact-white page, including the pixel budget edge', () => {
  assert.equal(isOpaqueWhiteRaster(1, 1, white()), true)
  assert.equal(isOpaqueWhiteRaster(1250, 1000, white(1_250_000)), true)
})
test('keeps faint content in any channel and at either end of the image', () => {
  for (const i of [0, 1, 2, 20, 21, 22]) {
    const data = white(6)
    data[i] = 254
    assert.equal(isOpaqueWhiteRaster(3, 2, data), false)
  }
})
test('keeps off-white backgrounds and transparent or translucent pixels', () => {
  for (const data of [[254, 254, 254, 255], [255, 255, 255, 0], [255, 255, 255, 254], [0, 0, 0, 0]]) {
    assert.equal(isOpaqueWhiteRaster(1, 1, Uint8ClampedArray.from(data)), false)
  }
})
test('rejects invalid dimensions or budget before checking pixel data', () => {
  for (const shape of [[0, 1], [1, -1], [2.5, 1], [NaN, 1], [1, Infinity],
    ['2', 1], [1601, 1], [1, 1601], [1250, 1001]]) {
    assert.throws(() => isOpaqueWhiteRaster(...shape, null), RangeError)
  }
  assert.doesNotThrow(() => assertOcrRasterSize(1, 1600))
  assert.doesNotThrow(() => assertOcrRasterSize(1600, 1))
})
test('rejects missing, unsupported and incorrectly sized pixel data', () => {
  for (const value of [undefined, [], new Uint8Array(4), new Float32Array(4)]) {
    assert.throws(() => isOpaqueWhiteRaster(1, 1, value), TypeError)
  }
  for (const data of [white(0), white(2), new Uint8ClampedArray(3)]) {
    assert.throws(() => isOpaqueWhiteRaster(1, 1, data), RangeError)
  }
})
test('reads only the selected typed-array view and leaves the data unchanged', () => {
  const parent = white(3)
  parent[0] = 7
  parent[11] = 8
  const view = parent.subarray(4, 8)
  const before = parent.slice()
  assert.equal(isOpaqueWhiteRaster(1, 1, view), true)
  assert.deepEqual(parent, before)
})
