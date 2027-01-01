import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planSlideImage } from './slide-image-plan.mjs'

const budget = { maxSide: 1600, maxPixels: 1250000 }
const make = (widthPt, heightPt, dpi = 144, options = {}) =>
  planSlideImage({ widthPt, heightPt, dpi, ...budget, ...options })

test('fits four measured desktop viewport shapes without distortion', () => {
  for (const [w, h, expected] of [
    [650, 410, { x: 659780, y: 0, width: 10872439, height: 6858000 }],
    [300, 600, { x: 4381500, y: 0, width: 3429000, height: 6858000 }],
    [400, 400, { x: 2667000, y: 0, width: 6858000, height: 6858000 }],
    [600, 300, { x: 0, y: 381000, width: 12192000, height: 6096000 }],
  ]) {
    const plan = make(w, h)
    assert.equal(plan.scale, 2)
    assert.deepEqual([plan.pixelWidth, plan.pixelHeight], [w * 2, h * 2])
    assert.deepEqual(plan.picture, expected)
  }
})

test('applies the requested DPI exactly and rounds raster edges up', () => {
  const plan = make(420.25, 300.75, 96)
  assert.equal(plan.scale, 4 / 3)
  assert.deepEqual([plan.pixelWidth, plan.pixelHeight], [561, 401])
})

test('accepts exact side and pixel caps and refuses one pixel over', () => {
  const limits = { maxSide: 1000, maxPixels: 1000000 }
  assert.equal(make(500, 500, 144, limits).pixelWidth, 1000)
  assert.throws(() => make(500.1, 500, 144, limits), /raster budget/)
  assert.throws(() => make(500, 500, 144, { ...limits, maxPixels: 999999 }), /raster budget/)
})

test('does not silently reduce resolution to fit', () => {
  assert.throws(() => make(612, 792, 300), /raster budget/)
  assert.equal(make(612, 792, 96).pixelHeight, 1056)
})

test('rejects invalid numbers and unrepresentable fits', () => {
  for (const bad of [0, -1, NaN, Infinity, '72']) {
    assert.throws(() => make(400, 300, bad), /Invalid/)
  }
  assert.throws(() => make(800, 1, 72, { slide: { width: 1, height: 1 } }), /slide precision/)
})

test('custom slide has centered bounds even with odd offsets', () => {
  const { picture } = make(3, 5, 72, { slide: { width: 11, height: 9 } })
  assert.deepEqual(picture, { x: 3, y: 0, width: 5, height: 9 })
})

test('integral raster sizes at 150 DPI do not gain a floating-point pixel', () => {
  const limits = { maxSide: 900, maxPixels: 540000 }
  const exact = make(288, 432, 150, limits)
  assert.deepEqual([exact.pixelWidth, exact.pixelHeight], [600, 900])
  assert.throws(() => make(288, 432.000001, 150, limits), /raster budget/)
  const fractional = make(288, 432.000001, 150)
  assert.deepEqual([fractional.pixelWidth, fractional.pixelHeight], [600, 901])
  for (const [dpi, expected] of [[96, [384, 576]], [150, [600, 900]]]) {
    const plan = make(288, 432, dpi)
    assert.deepEqual([plan.pixelWidth, plan.pixelHeight], expected)
  }
})
