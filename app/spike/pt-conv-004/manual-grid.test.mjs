import test from 'node:test'
import assert from 'node:assert/strict'
import { groupManualGrid } from './manual-grid.mjs'

const grid = {x:[10,50,100],y:[20,50,80],pageWidth:120,pageHeight:100}
const span = (text,x,y,width=5,other={}) => ({text,x,y,width,horizontal:true,direction:'ltr',...other})
const run = (spans,options={}) => groupManualGrid({...grid,...options,spans})
const review = (result,reason) => assert.deepEqual(result,{status:'review',reason})

test('preserves empty cells, wrapped lines, and strings in reading order', () => {
  const result = run([span('line 2',11,44),span('12,50',85,30),span('line 1',11,30),
    span('00123',50,50),span('title',11,12),span('margin',105,35)])
  assert.deepEqual(result,{status:'candidate', rows:[['line 1\nline 2','12,50'],['','00123']],assigned:4,outside:2})
})
test('keeps contiguous fragments and inserts spaces only at a visible or explicit gap', () => {
  assert.deepEqual(run([span(' CD',20,29),span('B',15,29),span('A',10,29)]).rows[0],['AB CD',''])
})
test('uses half-open baseline intervals and permits a span ending exactly at a cut', () => {
  assert.deepEqual(run([span('left',45,20),span('right',50,50),span('below',10,80)]).rows,[['left',''],['','right']])
})
test('crossing internal or outside boundaries requires review with no partial rows', () => {
  for (const left of [8,48,98]) review(run([span('crossing',left,30),span('valid',20,33)]),'crossing-column')
})
test('rejects overlaps, rotated and non-LTR text inside the selection', () => {
  review(run([span('abc',12,28,10),span('bcc',15,28,10)]),'overlapping-text')
  review(run([span('rotated',15,28,5,{horizontal:false})]),'unsupported-text')
  review(run([span('rtl',15,28,5,{direction:'rtl'})]),'unsupported-text')
})
test('off-grid and whitespace-only text cannot create a candidate', () => {
  review(run([span('outside',105,30),span(' ',20,20)]),'no-selectable-cell-text')
})
test('rejects sparse, unsorted, repeated, too narrow, oversized or nonfinite grid coordinates', () => {
  for (const x of [[10,,100],[10,9],[10,10],[10,11],[10,Infinity],[10,121],Array.from({length:130},(_,i)=>i*2)]) {
    review(run([],{x}),'invalid-grid')
  }
})
test('caps input and rejects malformed geometry', () => {
  review(run(Array(20001)),'span-limit')
  review(run([span('x'.repeat(1_000_001),10,25)]),'text-limit')
  for (const width of [NaN,Infinity,-1,0]) review(run([span('x',10,25,width)]),'invalid-span')
})
