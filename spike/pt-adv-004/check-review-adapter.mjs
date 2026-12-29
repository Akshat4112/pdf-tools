/** Run only when #561's proofread helper is present on the same research tree.
 * Two injected fixture words: actual review producer, not actual OCR.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorkspaceReadiness } from './workspace-readiness.ts'

const { freezeProofreadingPlan,prepareReviewedExport } = await import('../pt-adv-002/ocr-proofread.mjs').catch(() => {
  throw new Error('Review adapter integration requires the dedicated #408/#561 helper on this tree')
})
const sha=value=>createHash('sha256').update(value).digest('hex')
const syntheticRgba=Buffer.alloc(100*100*4,255); syntheticRgba[0]=0
const pages=[{page:1,width:100,height:100,lines:[[
  {text:'Grüße',box:{x0:10,y0:10,x1:40,y1:30},confidence:95},
  {text:'Strase',box:{x0:45,y0:10,x1:95,y1:30},confidence:61},
]]}]
const sourceSha256=sha(syntheticRgba),ocrRunSha256=sha(JSON.stringify(pages))
const plan=freezeProofreadingPlan({sourceSha256,ocrRunSha256,pages,regions:[{page:1,box:{x0:0,y0:0,x1:100,y1:100}}]})
const checked=prepareReviewedExport(plan,[
  {id:plan.selectedIds[0],original:'Grüße',decision:'keep'},
  {id:plan.selectedIds[1],original:'Strase',decision:'replace',replacement:'Straße'},
],{confirmed:true,sourceSha256,ocrRunSha256,planSha256:plan.planSha256})
const state=createWorkspaceReadiness()
state.configure({fixtureOnly:true,kind:'image',sourceSha256,sourcePageCount:1,
  pages:[{page:1,width:100,height:100}],language:'deu',preprocessing:'none'})
const id=state.start()
state.recordProgress(id,1)
state.finish(id,{sourceSha256,ocrRunSha256,pages:[{page:1,state:'low-confidence',confidence:61,tokens:2}]})
state.beginReview(id,{sourceSha256,ocrRunSha256,planSha256:plan.planSha256})
state.recordReview(id,checked.receipt)
const dir=await mkdtemp(join(tmpdir(),'workspace-contract-'))
try{
  const path=join(dir,'reviewed.txt')
  await writeFile(path,new Uint8Array(await checked.blob.arrayBuffer()),{flag:'wx',mode:0o600})
  const reopened=await readFile(path)
  assert.equal(reopened.toString('utf8'),'Grüße Straße')
  state.recordArtifact(id,{kind:'text',sourceSha256,ocrRunSha256,correctedPagesSha256:checked.receipt.correctedPagesSha256,
    reviewReceiptSha256:checked.receipt.receiptSha256,outputSha256:sha(reopened),pages:[1],confirmedFixtureOnly:true,independentlyReopenedUtf8:true})
  const observed=state.snapshot()
  assert.equal(observed.textCandidateMetadataReady,true)
  assert.equal(observed.downloadsEnabled,false);assert.equal(observed.releaseReady,false)
  console.log(JSON.stringify({selectedTokens:checked.receipt.selectedTokens,changedTokens:checked.receipt.changedTokens,
    unreviewedTokens:checked.receipt.unreviewedTokens,reopenedUtf8Bytes:reopened.length,acceptedMetadata:true,noDownload:true,
    releaseReady:false,recognition:'injected synthetic tokens, not actual OCR'}))
}finally{await rm(dir,{recursive:true,force:true})}
