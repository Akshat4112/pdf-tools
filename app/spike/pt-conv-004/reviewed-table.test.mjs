import test from 'node:test'
import assert from 'node:assert/strict'
import {createReviewedTable} from './reviewed-table.mjs'

const seed = () => ({status:'candidate', rows:[['Code','Value'],['00123',''],['Long ID','012345678901234567890']]})
const verify = view => ({comparedWithSource: !!view})

test('requires explicit source comparison and preserves literal text and blank cells', () => {
  const g=createReviewedTable(), raw=seed(), view=g.complete(g.begin(),raw)
  assert.equal(g.exportRows(view),null)
  assert.equal(g.approve(view),false)
  assert.equal(g.approve(view,verify(view)),true)
  assert.deepEqual(g.exportRows(view),raw.rows)
})
test('input, view and export cannot mutate the approved cells', () => {
  const g=createReviewedTable(), raw=seed(), view=g.complete(g.begin(),raw)
  raw.rows[1][0]='mutated'
  g.approve(view,verify(view))
  assert.throws(()=>{view.rows[1][0]='changed'},TypeError)
  assert.equal(g.exportRows(view)[1][0],'00123')
})
test('successful edit invalidates approval and stale view cannot approve or export', () => {
  const g=createReviewedTable(), view=g.complete(g.begin(),seed())
  g.approve(view,verify(view))
  const edit=g.edit(view,2,1,'2026-12-15')
  assert.equal(g.approve(view,verify(view)),false)
  assert.equal(g.exportRows(view),null)
  assert.equal(g.exportRows(edit),null)
  g.approve(edit,verify(edit))
  assert.deepEqual(g.exportRows(edit),[['Code','Value'],['00123',''],['Long ID','2026-12-15']])
})
test('selection change invalidates prior snapshot even if subsequent text is identical', () => {
  const g=createReviewedTable(), first=g.complete(g.begin(),seed())
  g.approve(first,verify(first))
  const next=g.begin()
  assert.equal(g.exportRows(first),null)
  const second=g.complete(next,seed())
  assert.equal(g.exportRows(second),null)
  assert.equal(g.approve(first,verify(first)),false)
})
test('late, duplicate, or foreign extracts cannot replace the current review', () => {
  const g=createReviewedTable(), old=g.begin(), next=g.begin()
  assert.equal(g.complete(old,seed()),null)
  assert.equal(g.complete(createReviewedTable().begin(),seed()),null)
  const view=g.complete(next,seed())
  g.approve(view,verify(view))
  assert.equal(g.complete(next,seed()),null)
  assert.ok(g.exportRows(view))
})
test('failed or ambiguous extraction leaves no export, even if rows are attached', () => {
  const g=createReviewedTable(), token=g.begin()
  assert.equal(g.complete(token,{...seed(),status:'review'}),null)
  assert.equal(g.complete(token,seed()),null)
  assert.equal(g.exportRows(null),null)
})
test('rejects invalid grid shapes and over-budget snapshots', () => {
  const g=createReviewedTable()
  for (const rows of [[[]],[['a'],['b','c']],[[1]],[[,]],Array.from({length:129},()=>['']),[['x'.repeat(32768)]],Array.from({length:32},()=>['x'.repeat(32767)])]){
    assert.equal(g.complete(g.begin(),{status:'candidate',rows}),null)
  }
})
test('invalid edit never replaces an existing approved snapshot', () => {
  const g=createReviewedTable(), view=g.complete(g.begin(),seed())
  g.approve(view,verify(view))
  for (const [r,c,v] of [[-1,0,''],[0,2,''],[0.5,0,''],[0,0,9],[0,0,'x'.repeat(32768)]])
    assert.equal(g.edit(view,r,c,v),null)
  assert.equal(g.exportRows(view)[1][1],'')
})
