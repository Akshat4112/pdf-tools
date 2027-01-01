import assert from 'node:assert/strict'
import {test} from 'node:test'
import {freezeProofreadingPlan,prepareReviewedExport} from './ocr-proofread.mjs'
const sourceSha256='a'.repeat(64),ocrRunSha256='b'.repeat(64)
const box=(x0,y0,x1,y1)=>({x0,y0,x1,y1})
const word=(text,b,confidence=91)=>({text,box:b,confidence})
const input=()=>({sourceSha256,ocrRunSha256,pages:[
 {page:3,width:300,height:200,lines:[[word('INVO1CE',box(10,20,90,35),65),word('125',box(100,20,130,35))],[word('Köln',box(10,50,45,65))]]},
 {page:1,width:300,height:200,lines:[]}
],regions:[{page:3,box:box(0,0,95,40)}]})
const confirmation=plan=>({confirmed:true,sourceSha256,ocrRunSha256,planSha256:plan.planSha256})
const correction=()=>[{id:'p3-l1-w1',original:'INVO1CE',decision:'replace',replacement:'INVOICE'}]

test('explicit correction retains selected boxes, line and page order and unreviewed tokens; does not mutate input',async()=>{
 const raw=input(),snapshot=structuredClone(raw)
 const plan=freezeProofreadingPlan(raw),before=structuredClone(plan)
 assert.deepEqual(plan.selectedIds,['p3-l1-w1'])
 const reviewed=prepareReviewedExport(plan,correction(),confirmation(plan))
 assert.deepEqual(raw,snapshot);assert.deepEqual(plan,before)
 assert.equal(await reviewed.blob.text(),'Page 3\nINVOICE 125\nKöln\n\nPage 1\n')
 assert.deepEqual(reviewed.correctedPages[0].lines[0][0],{id:'p3-l1-w1',text:'INVOICE',box:raw.pages[0].lines[0][0].box,confidence:null,reviewDecision:'replace'})
 assert.deepEqual(reviewed.correctedPages[0].lines[0][1],plan.pages[0].lines[0][1])
 assert.equal(reviewed.receipt.changedTokens,1);assert.equal(reviewed.receipt.unreviewedTokens,2)
 assert.equal(reviewed.receipt.selectedTokens,1);assert.match(reviewed.receipt.receiptSha256,/^[a-f0-9]{64}$/)
})
test('keeps only explicit selected token; requires all decisions and preserves original score',()=>{
 const raw=input();raw.regions[0].box=box(0,0,140,40)
 const plan=freezeProofreadingPlan(raw)
 assert.throws(()=>prepareReviewedExport(plan,correction(),confirmation(plan)),/Every selected/)
 const result=prepareReviewedExport(plan,[...correction(),{id:'p3-l1-w2',original:'125',decision:'keep'}],confirmation(plan))
 assert.equal(result.correctedPages[0].lines[0][1].confidence,91)
 assert.equal(result.correctedPages[0].lines[0][1].reviewDecision,'keep')
})
test('rejects partial, outside, overlapping, empty and unrelated regions',()=>{
 for(const bad of [
 [{page:3,box:box(0,0,30,40)}],
 [{page:3,box:box(0,0,310,40)}],
 [{page:3,box:box(0,0,95,40)},{page:3,box:box(0,10,95,40)}],
 [{page:3,box:box(200,100,250,130)}],
 [{page:7,box:box(0,0,95,40)}]
 ]) assert.throws(()=>freezeProofreadingPlan({...input(),regions:bad}),/region|Region|Box|word/)
})
test('rejects malformed, duplicate, stale and out-of-scope decisions and implicit mutation',()=>{
 const plan=freezeProofreadingPlan(input())
 for(const rows of [
 [{...correction()[0],id:'p3-l1-w2'}],
 [{...correction()[0],original:'wrong'}],
 [{...correction()[0],replacement:''}],
 [{...correction()[0],replacement:'IN VOICE'}],
 [{...correction()[0],replacement:'a\u202eb'}],
 [{...correction()[0],replacement:'INVO1CE'}],
 [{id:'p3-l1-w1',original:'INVO1CE',decision:'drop'}],
 [{...correction()[0],box:box(0,0,1,1)}],
 [...correction(),...correction()]
 ]) assert.throws(()=>prepareReviewedExport(plan,rows,confirmation(plan)))
 assert.throws(()=>prepareReviewedExport(plan,correction(),{...confirmation(plan),confirmed:false}),/Explicit review/)
 assert.throws(()=>prepareReviewedExport(plan,correction(),{...confirmation(plan),sourceSha256:'c'.repeat(64)}),/matching source/)
 const changed=structuredClone(plan);changed.pages[0].lines[0][0].box.x0+=1
 assert.throws(()=>prepareReviewedExport(changed,correction(),confirmation(plan)),/Frozen/)
})
test('bounded input and normalized confidence',()=>{
 const raw=input();raw.pages[0].lines[0][0].confidence=Infinity
 assert.equal(freezeProofreadingPlan(raw).pages[0].lines[0][0].confidence,null)
 const large=input();large.pages[0].width=100_000
 assert.throws(()=>freezeProofreadingPlan(large),/budget/)
 const duplicate=input();duplicate.pages[1].page=3
 assert.throws(()=>freezeProofreadingPlan(duplicate),/Distinct/)
 assert.throws(()=>freezeProofreadingPlan({...input(),sourceSha256:'not-a-digest'}),/digests/)
})
