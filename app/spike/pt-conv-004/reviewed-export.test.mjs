import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { groupManualGrid } from './manual-grid.mjs'
import { createReviewedTable } from './reviewed-table.mjs'
import { prepareReviewedCsv } from './reviewed-csv-export.mjs'
import { serializeTextWorksheet } from './text-worksheet.mjs'

const grid = () => groupManualGrid({
  x: [0, 100, 200, 300], y: [0, 40, 80, 120], pageWidth: 300, pageHeight: 120,
  spans: [
    ['Name', 4, 10], ['Identifier', 104, 10], ['Value', 204, 10],
    ['North', 4, 50], ['Zone', 4, 60], ['00123', 104, 50], ['12,50', 204, 50],
    ['Tea "large"', 4, 90], ['012345678901234567890', 104, 90],
  ].map(([text,x,y]) => ({ text, x, y, width: 90, horizontal: true, direction: 'ltr' })),
})
const expected = [['Name','Identifier','Value'],['North\nZone','00123','12,50'],['Tea "large"','012345678901234567890','']]
const comparison = { comparedWithSource: true }
const readCsv = bytes => JSON.parse(execFileSync('python3',['-c',
  'import csv, io, json, sys; text=sys.stdin.buffer.read().decode("utf-8"); print(json.dumps(list(csv.reader(io.StringIO(text,newline="")))))'
], { input: bytes, encoding: 'utf8' }))

function newView() {
  const extracted = grid()
  assert.equal(extracted.status,'candidate')
  assert.deepEqual(extracted.rows, expected)
  const review = createReviewedTable()
  const view = review.complete(review.begin(), extracted)
  assert.ok(view)
  return {review,view}
}

test('actual UTF-8 bytes from approved selected-grid cells match independent CSV parsing', () => {
  const {review,view} = newView()
  assert.throws(() => prepareReviewedCsv(review,view), /review/)
  assert.equal(review.approve(view,comparison), true)
  const prepared = prepareReviewedCsv(review,view)
  const bytes = prepared.readBytes()
  assert.deepEqual(readCsv(bytes), expected)
  assert.deepEqual(prepared.readBytes(), bytes)
  assert.ok(new TextDecoder().decode(bytes).endsWith('\r\n'))
})

test('editing or replacing a source revokes previously prepared bytes', () => {
  const {review,view} = newView()
  review.approve(view,comparison)
  const old = prepareReviewedCsv(review,view)
  const edited = review.edit(view,2,2,'2026-12-28')
  assert.throws(() => old.readBytes(), /review/)
  assert.throws(() => prepareReviewedCsv(review,edited), /review/)
  review.approve(edited,comparison)
  const fresh = prepareReviewedCsv(review,edited)
  const revised = expected.map(row => row.slice())
  revised[2][2]='2026-12-28'
  assert.deepEqual(readCsv(fresh.readBytes()), revised)
  const next = review.begin()
  assert.throws(() => fresh.readBytes(), /review/)
  const replacement = review.complete(next,grid())
  assert.throws(() => prepareReviewedCsv(review,replacement), /review/)
  assert.equal(review.approve(replacement,comparison),true)
  assert.deepEqual(readCsv(prepareReviewedCsv(review,replacement).readBytes()),expected)
})

test('formula-like labels are refused by CSV, but remain literal inline worksheet strings', () => {
  const {review,view}=newView()
  let edited=review.edit(view,1,2,'=Label')
  edited=review.edit(edited,2,2,'+Label')
  review.approve(edited,comparison)
  assert.throws(() => prepareReviewedCsv(review,edited), {
    message:'CSV value outside the literal subset at row 2, column 3',
  })
  const xml=serializeTextWorksheet(review.exportRows(edited))
  const parsed=JSON.parse(execFileSync('python3',['-c', `
import json, sys, xml.etree.ElementTree as ET
root=ET.fromstring(sys.stdin.buffer.read())
ns={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
assert not root.findall('.//s:f',ns)
rows=[]
for row in root.findall('.//s:row',ns):
    cells=[]
    for cell in row.findall('s:c',ns):
        assert cell.attrib['t']=='inlineStr'
        cells.append(cell.find('s:is/s:t',ns).text or '')
    rows.append(cells)
print(json.dumps(rows))
`],{input:xml,encoding:'utf8'}))
  const revised=expected.map(row=>row.slice())
  revised[1][2]='=Label'
  revised[2][2]='+Label'
  assert.deepEqual(parsed,revised)
  assert.equal(review.exportRows(edited)[1][2],'=Label')
})


test('ambiguous Unicode line separator is refused in CSV without rewriting the approved worksheet cell', () => {
  const {review,view}=newView()
  const value='Description\u2028=Label\u2029+Label'
  const edit=review.edit(view,1,2,value)
  assert.equal(review.approve(edit,comparison),true)
  assert.throws(()=>prepareReviewedCsv(review,edit),{
    message:'CSV value outside the literal subset at row 2, column 3',
  })
  const xml=serializeTextWorksheet(review.exportRows(edit))
  const parsed=JSON.parse(execFileSync('python3',['-c', `
import json, sys, xml.etree.ElementTree as ET
root=ET.fromstring(sys.stdin.buffer.read())
ns={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
assert not root.findall('.//s:f',ns)
cell=root.find('.//s:c[@r="C2"]',ns)
assert cell.attrib['t']=='inlineStr'
print(json.dumps(cell.find('s:is/s:t',ns).text))
`],{input:xml,encoding:'utf8'}))
  assert.equal(parsed,value)
  assert.equal(review.exportRows(edit)[1][2],value)
})
