import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { unzipSync,strFromU8 } from 'fflate'
import { createReviewedTable } from '../../spike/pt-conv-004/reviewed-table.mjs'
import { packageReviewedWorkbook,packageSnapshots } from './packages.mjs'
import { makeGridFixture,makeMixedSlideFixture,EXPECTED_ROWS } from './fixtures.mjs'

test('synthetic fixtures remain hash-frozen',async()=>{
  for(const [bytes,hash] of [
    [await makeGridFixture(),'1eb9b30f328cf2f31c90b11e982180d5d979812e29954d031fd4d01c492901f2'],
    [await makeGridFixture(true),'7f2862f64bce2fa62b355baa774bedc33c9cb56e9850f117782279195325ae8d'],
    [await makeMixedSlideFixture(),'c87160beb83f6523ffd4fb5fd5a73f73a0bb9d6af29e392fc3a1eee89b3f81a6'],
  ]) assert.equal(createHash('sha256').update(bytes).digest('hex'),hash)
})
test('fixed workbook shell contains approved inline strings and no formula or external link part',()=>{
  const review=createReviewedTable(),view=review.complete(review.begin(),{status:'candidate',rows:EXPECTED_ROWS})
  assert.throws(()=>packageReviewedWorkbook(review,view),/reviewed table/)
  assert(review.approve(view,{comparedWithSource:true}))
  const bytes=packageReviewedWorkbook(review,view),entries=unzipSync(bytes)
  assert.deepEqual(Object.keys(entries).sort(),['[Content_Types].xml','_rels/.rels','xl/_rels/workbook.xml.rels','xl/workbook.xml','xl/worksheets/sheet1.xml'])
  const sheet=strFromU8(entries['xl/worksheets/sheet1.xml'])
  assert.match(sheet,/<c r="C2" t="inlineStr"><is><t xml:space="preserve">=SUM\(1,2\)<\/t>/)
  assert.match(sheet,/>00123<\/t>/)
  assert.doesNotMatch(sheet,/<f\b/)
  const edited=review.edit(view,1,1,'00123')
  assert.throws(()=>packageReviewedWorkbook(review,view),/reviewed table/)
  assert(review.approve(edited,{comparedWithSource:true}))
  assert.deepEqual(packageReviewedWorkbook(review,edited),bytes)
  review.begin()
  assert.throws(()=>packageReviewedWorkbook(review,edited),/reviewed table/)
})
test('trusted blank deck shell and generated picture graph combine without text shapes',()=>{
  // Signature-only stub proves graph packaging only; valid image readback is browser test.
  const png=Uint8Array.of(137,80,78,71,13,10,26,10,1)
  const deck=unzipSync(packageSnapshots([{png,picture:{x:10,y:15,width:100,height:200}}]))
  assert(deck['ppt/presentation.xml'])
  assert(deck['ppt/media/image1.png'])
  assert.match(strFromU8(deck['[Content_Types].xml']),/Extension="png" ContentType="image\/png"/)
  const slide=strFromU8(deck['ppt/slides/slide1.xml'])
  assert.match(slide,/<p:pic>/)
  assert.doesNotMatch(slide,/<a:t\b|<p:sp[ >]/)
})
