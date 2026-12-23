import assert from 'node:assert/strict'
import test from 'node:test'
import { unzipSync } from 'fflate'
import { packPptxParts, planPptxPackage } from './pptx-package.mjs'

const bytes = (...values) => Uint8Array.from(values)
const parts = () => new Map([
  ['[Content_Types].xml', bytes(1, 2)],
  ['_rels/.rels', bytes(3)],
  ['ppt/presentation.xml', bytes(4)],
  ['ppt/media/image1.png', bytes(5, 6, 7)],
])

test('counts both ZIP headers, name copies and end record, not just payload', () => {
  const p = parts()
  const plan = planPptxPackage(p)
  assert.deepEqual(plan, { byteLength: 22 + 4 * 76 + 2 * (19 + 11 + 20 + 20) + 7, payloadBytes: 7, partCount: 4 })
  assert.equal(packPptxParts(p).byteLength, plan.byteLength)
})

test('accepts an exact cap and rejects one byte less before the packer', () => {
  const p = parts()
  const cap = planPptxPackage(p).byteLength
  assert.equal(packPptxParts(p, cap).length, cap)
  assert.throws(() => planPptxPackage(p, cap - 1), /output budget/)
  assert.throws(() => packPptxParts(p, cap - 1), /output budget/)
})

test('readback preserves flat generated part names and bytes without compression', () => {
  const p = parts()
  const out = packPptxParts(p)
  assert.deepEqual(Object.entries(unzipSync(out)), Array.from(p))
  assert.equal(new DataView(out.buffer, out.byteOffset, out.byteLength).getUint16(8, true), 0)
  assert.deepEqual(packPptxParts(p), out)
})

test('accepts variable sets of generated slide/image parts', () => {
  for (const count of [1, 5]) {
    const p = parts()
    p.delete('ppt/media/image1.png')
    for (let i = 1; i <= count; i++) {
      p.set('ppt/slides/slide'+i+'.xml', bytes(i))
      p.set('ppt/slides/_rels/slide'+i+'.xml.rels', bytes(i+20))
      p.set('ppt/media/image'+i+'.png', bytes(i+40, i+80))
    }
    assert.deepEqual(Object.entries(unzipSync(packPptxParts(p))), Array.from(p))
  }
})

test('rejects missing parts, invalid limits and a part-count excess', () => {
  assert.throws(() => planPptxPackage(new Map()), /part count/)
  assert.throws(() => planPptxPackage(new Map([['ppt/presentation.xml',bytes(1)]])), /Missing required/)
  for (const cap of [0, NaN, 1.5, 50 * 1024 * 1024 + 1]) {
    assert.throws(() => planPptxPackage(parts(), cap), /Invalid PPTX package budget/)
  }
  const p = parts()
  for (let i = 0; i < 2045; i++) p.set('ppt/media/p'+i+'.png', bytes(1))
  assert.throws(() => planPptxPackage(p), /part count/)
})

test('rejects inputs outside the flat generated part profile', () => {
  for (const name of ['', '/slide.xml', 'ppt//slide.xml', 'ppt/../slide.xml', 'ppt/slide .xml', 'ppt/schön.xml', 'ppt/file.']) {
    assert.throws(() => planPptxPackage(parts().set(name, bytes(1))), /part name/)
  }
  assert.throws(() => planPptxPackage(parts().set('ppt/file.xml', new Uint8Array())), /part bytes/)
  assert.throws(() => planPptxPackage(parts().set('ppt/file.xml', 'text')), /part bytes/)
})
