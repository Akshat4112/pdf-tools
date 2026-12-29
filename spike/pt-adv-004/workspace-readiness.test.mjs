import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createWorkspaceReadiness } from './workspace-readiness.ts'

const hex=c=>c.repeat(64)
const plan={fixtureOnly:true,kind:'pdf',sourceSha256:hex('a'),sourcePageCount:4,pages:[{page:4,width:900,height:300},{page:1,width:900,height:300}],language:'deu',preprocessing:'none'}
const receipt={sourceSha256:hex('a'),ocrRunSha256:hex('b'),pages:[
  {page:4,state:'low-confidence',confidence:73,tokens:2},{page:1,state:'unscored',confidence:null,tokens:3},
]}
const review={schema:'ocr-reviewed-text-v1',sourceSha256:hex('a'),ocrRunSha256:hex('b'),planSha256:hex('c'),selectedTokens:5,changedTokens:1,
  unreviewedTokens:0,correctedPagesSha256:hex('d'),receiptSha256:hex('e'),evidence:'explicit token review; no OCR accuracy, PDF writing, or visual verification'}
const artifact={kind:'text',sourceSha256:hex('a'),ocrRunSha256:hex('b'),correctedPagesSha256:hex('d'),reviewReceiptSha256:hex('e'),outputSha256:hex('f'),
  pages:[4,1],confirmedFixtureOnly:true,independentlyReopenedUtf8:true}
function ready(input=plan,output=receipt){
  const w=createWorkspaceReadiness();w.configure(input);const id=w.start()
  w.recordProgress(id,input.pages.length);w.finish(id,output)
  if(w.snapshot().phase==='review')w.beginReview(id,{sourceSha256:output.sourceSha256,ocrRunSha256:output.ocrRunSha256,planSha256:review.planSha256})
  return [w,id]
}
test('only synthetic fixture metadata; release/public/download gate remains closed even for reviewed candidates',()=>{
  const [w,id]=ready()
  w.recordReview(id,review);w.recordArtifact(id,artifact)
  w.recordArtifact(id,{...artifact,kind:'searchable-pdf',exactReaderPixels:true,geometryUnchanged:true,maxAlignmentDeltaPt:1.96,
    coveredPages:[4],skippedExistingText:[1],blankPages:[]})
  const s=w.snapshot()
  assert.equal(s.textCandidateMetadataReady,true);assert.equal(s.searchableCandidateMetadataReady,true)
  assert.deepEqual(s.searchableCoverage,{covered:1,skippedExistingText:1,blank:0})
  assert.equal(s.lowConfidence,1);assert.equal(s.unscored,1)
  assert.deepEqual([s.publicRouteEnabled,s.releaseReady,s.downloadsEnabled],[false,false,false])
  assert(!JSON.stringify(s).includes(hex('a')))
})
test('conservative intersection with two selected pages/total pixel budget and exact one image page',()=>{
  for(const input of [{...plan,fixtureOnly:false},{...plan,language:'mixed'},{...plan,preprocessing:'automatic-deskew'},
    {...plan,pages:[...plan.pages,plan.pages[0]]},{...plan,kind:'image'},
    {...plan,pages:[{page:4,width:1000,height:1000},{page:1,width:1000,height:1000}]}]){
    const w=createWorkspaceReadiness();assert.throws(()=>w.configure(input),RangeError)
    assert.equal(w.snapshot().phase,'error');assert.equal(w.snapshot().selected,0)
  }
})
test('ordered complete progress and outcomes; incomplete or reordered cannot advance',()=>{
  const w=createWorkspaceReadiness();w.configure(plan);const id=w.start()
  w.recordProgress(id,1);assert.throws(()=>w.finish(id,receipt),RangeError)
  w.recordProgress(id,2);assert.throws(()=>w.finish(id,{...receipt,pages:[...receipt.pages].reverse()}),RangeError)
  assert(w.finish(id,receipt));assert.equal(w.snapshot().phase,'review')
  assert.equal(w.finish(id,receipt),false)
})
test('cancel, failure, retry and changed settings reject old result/review/artifact receipts',()=>{
  const [w,id]=ready();w.recordReview(id,review);w.recordArtifact(id,artifact)
  w.cancel();assert.equal(w.snapshot().textCandidateMetadataReady,false)
  assert.equal(w.recordArtifact(id,artifact),false)
  const retry=w.start();assert.notEqual(retry,id);assert.equal(w.recordProgress(id,2),false)
  w.fail(retry);assert.equal(w.finish(retry,receipt),false)
  w.configure({...plan,language:'eng',pages:[plan.pages[1]]})
  assert.equal(w.snapshot().phase,'ready');assert.equal(w.snapshot().selected,1)
})
test('review receipt must bind source/run and all recognized tokens; partial review is not export-ready',()=>{
  const [w,id]=ready()
  assert.throws(()=>w.recordReview(id,{...review,ocrRunSha256:hex('f')}),RangeError)
  assert.throws(()=>w.recordReview(id,{...review,planSha256:hex('f')}),RangeError)
  assert(w.recordReview(id,{...review,selectedTokens:2,changedTokens:0,unreviewedTokens:3}))
  assert.throws(()=>w.recordArtifact(id,artifact),RangeError)
  assert.equal(w.snapshot().textCandidateMetadataReady,false)
  w.recordReview(id,review)
  assert.throws(()=>w.recordArtifact(id,{...artifact,correctedPagesSha256:hex('a')}),RangeError)
  assert.equal(w.snapshot().textCandidateMetadataReady,false)
})
test('new token decisions invalidate both prior artifact attestations',()=>{
  const [w,id]=ready();w.recordReview(id,review);w.recordArtifact(id,artifact)
  w.recordArtifact(id,{...artifact,kind:'searchable-pdf',exactReaderPixels:true,geometryUnchanged:true,maxAlignmentDeltaPt:2,
    coveredPages:[4,1],skippedExistingText:[],blankPages:[]})
  w.beginReview(id,{sourceSha256:receipt.sourceSha256,ocrRunSha256:receipt.ocrRunSha256,planSha256:hex('3')})
  assert.throws(()=>w.recordReview(id,review),RangeError)
  w.recordReview(id,{...review,planSha256:hex('3'),receiptSha256:hex('1'),correctedPagesSha256:hex('2')})
  assert.equal(w.snapshot().textCandidateMetadataReady,false);assert.equal(w.snapshot().searchableCandidateMetadataReady,false)
  assert.throws(()=>w.recordArtifact(id,artifact),RangeError)
})
test('invalid searchable coverage or visual verification cannot be attested',()=>{
  const [w,id]=ready();w.recordReview(id,review)
  const valid={...artifact,kind:'searchable-pdf',exactReaderPixels:true,geometryUnchanged:true,maxAlignmentDeltaPt:2,
    coveredPages:[4],skippedExistingText:[1],blankPages:[]}
  for(const change of [{geometryUnchanged:false},{exactReaderPixels:false},{maxAlignmentDeltaPt:3.1},
    {coveredPages:[4,1]},{coveredPages:[4],skippedExistingText:[],blankPages:[1]},{confirmedFixtureOnly:false}]){
    assert.throws(()=>w.recordArtifact(id,{...valid,...change}),RangeError)
    assert.equal(w.snapshot().searchableCandidateMetadataReady,false)
  }
})
test('image and blank-only workflows never imply searchable PDF or downloadable blank result',()=>{
  const input={...plan,kind:'image',sourcePageCount:1,pages:[{page:1,width:100,height:100}]}
  const [blank,blankId]=ready(input,{...receipt,pages:[{page:1,state:'empty',confidence:null,tokens:0}]})
  assert.equal(blank.snapshot().phase,'empty')
  assert.equal(blank.recordReview(blankId,review),false)
  assert.equal(blank.recordArtifact(blankId,artifact),false)
  const [w,id]=ready(input,{...receipt,pages:[{page:1,state:'recognized',confidence:90,tokens:5}]})
  w.recordReview(id,review)
  assert.throws(()=>w.recordArtifact(id,{...artifact,pages:[1],kind:'searchable-pdf',exactReaderPixels:true,
    geometryUnchanged:true,maxAlignmentDeltaPt:1,coveredPages:[1],skippedExistingText:[],blankPages:[]}),RangeError)
})
test('replacing a fixture with invalid selection withdraws previous candidate; metadata copied by value',()=>{
  const input=structuredClone(plan),output=structuredClone(receipt)
  const [w,id]=ready(input,output)
  input.pages.reverse();output.pages[0].tokens=99
  w.recordReview(id,review);w.recordArtifact(id,artifact)
  assert.equal(w.snapshot().textCandidateMetadataReady,true)
  assert.throws(()=>w.configure({...plan,sourceSha256:'not-a-digest'}),RangeError)
  assert.equal(w.snapshot().textCandidateMetadataReady,false);assert.equal(w.snapshot().phase,'error')
})
