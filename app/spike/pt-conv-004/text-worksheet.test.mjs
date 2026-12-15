import test from 'node:test'
import assert from 'node:assert/strict'
import {serializeTextWorksheet as sheet} from './text-worksheet.mjs'

test('writes identifiers, dates and formula-like labels as inline strings', () => {
  const x = sheet([['00123','012345678901234567890','2026-12-15','=Label']])
  assert.equal((x.match(/t="inlineStr"/g) ?? []).length,4)
  assert.match(x,/preserve">=Label<\/t>/)
  assert.doesNotMatch(x,/<f(?:[ >]|\/)|<hyperlink|<v>/)
})
test('keeps blank positions and preserves linefeeds, tabs and edge spaces', () => {
  const x = sheet([[' a\n\tb ','','é😀']])
  assert.match(x,/preserve"> a\n\tb <\/t>/)
  assert.match(x,/r="B1" t="inlineStr"><is><t xml:space="preserve"><\/t>/)
  assert.match(x,/é😀/)
})
test('escaped markup remains cell text', () => {
  const x = sheet([['<&><f>label</f>']])
  assert.match(x,/&lt;&amp;&gt;&lt;f&gt;label&lt;\/f&gt;/)
  assert.doesNotMatch(x,/<f>/)
})
test('produces correct cell addresses after Z and at the supported boundary', () => {
  const x = sheet([Array.from({length:128},()=>''),Array.from({length:128},()=>'')])
  for (const cell of ['Z1','AA1','DX2']) assert.ok(x.includes('r="'+cell+'"'))
})
test('rejects malformed or out-of-range dimensions and non-string cells', () => {
  for (const input of [[],[[]],[['x'],['y','z']],[[0]],[[,]],Array.from({length:129},()=>['']),[Array.from({length:129},()=>'')]]) {
    assert.throws(()=>sheet(input))
  }
})
test('rejects prohibited and ambiguous text rather than rewriting it', () => {
  for (const value of ['\u0000','x\r\ny','\uD800','\ufffe','_x003D_','_X0041_']) {
    assert.throws(()=>sheet([[value]]),/Unsupported worksheet text/)
  }
})
test('checks cell and total text limits without clipping values', () => {
  assert.doesNotThrow(()=>sheet([['a'.repeat(32767)]]))
  assert.throws(()=>sheet([['a'.repeat(32768)]]),RangeError)
  assert.throws(()=>sheet(Array.from({length:32},()=>['a'.repeat(32767)])),RangeError)
})
