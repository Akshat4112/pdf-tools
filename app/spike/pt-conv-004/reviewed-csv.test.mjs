import test from 'node:test'
import assert from 'node:assert/strict'
import {serializeReviewedCsv as csv} from './reviewed-csv.mjs'

test('quotes separators, quotes, and embedded line endings without changing values', () => {
  assert.equal(csv([['00123','12,50','Tea "large"'],['Ground\ncoffee','é\r\nÖ','']]),
    '"00123","12,50","Tea ""large"""\r\n"Ground\ncoffee","é\r\nÖ",""\r\n')
})
test('keeps negative decimals, blanks, Unicode text and literal identifiers', () => {
  assert.equal(csv([['-8.25',' -8,25','  ','Änderung','012345678901234567890','2026-12-15']]),
    '"-8.25"," -8,25","  ","Änderung","012345678901234567890","2026-12-15"\r\n')
})
test('refuses formula-like or punctuation-leading labels and points to the cell without echoing contents', () => {
  for (const value of ['=Label',' +Label','-Label','@Label','＝Label','"Label',' note\n=Label']) {
    assert.throws(()=>csv([['ok','valid'],['ok',value]]),{message:'CSV value outside the literal subset at row 2, column 2'})
  }
})
test('rejects unsupported control, nonprinting format, or lone surrogate values', () => {
  for (const value of ['a\0','a\rb','\tText','a\u200B','\uD800','Description\u2028=Label','Description\u2029+Label','Description\u2028word']) {
    assert.throws(()=>csv([[value]]),/outside the literal subset/)
  }
})
test('rejects invalid grid shapes and types', () => {
  for (const value of [[],[[]],[['a'],['b','c']],[[9]],[[,]],Array.from({length:129},()=>['']),[Array.from({length:129},()=>'')]]) {
    assert.throws(()=>csv(value))
  }
})
test('does not silently clip a cell or entire table', () => {
  assert.doesNotThrow(()=>csv([['a'.repeat(32767)]]))
  assert.throws(()=>csv([['a'.repeat(32768)]]),RangeError)
  assert.throws(()=>csv(Array.from({length:32},()=>['a'.repeat(32767)])),RangeError)
})
