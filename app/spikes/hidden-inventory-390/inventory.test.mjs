import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {HASHES,inspectDeclarations,createReviewSession} from './inventory.mjs'
const folder=process.env.HIDDEN_RESEARCH_FIXTURES
if(!folder)throw Error('Generate synthetic fixtures and set HIDDEN_RESEARCH_FIXTURES')
const read=async role=>new Uint8Array(await readFile(path.join(folder,role+'.pdf')))
test('exact roles, declarations, revision marker and no payload exposure',async()=>{
 const reports={}
 for(const role of Object.keys(HASHES)){
  const bytes=await read(role),before=createHash('sha256').update(bytes).digest('hex')
  assert.equal(before,HASHES[role])
  const report=await inspectDeclarations(bytes);reports[role]=report
  assert.equal(report.role,role);assert.equal(report.pageCount,1);assert.equal(report.action,'read-only-no-removal')
  assert.equal(report.declarations.infoTitle,1)
  for(const field of ['catalogMetadata','pageMetadata','comments','registeredLayers','embeddedNames','associatedFiles'])assert.equal(report.declarations[field],role==='ordinary'?0:1)
  assert.equal(report.declarations.scriptEntries,0)
  assert.equal(report.declarations.scriptNameTree,role==='ordinary'?'not-declared-in-fixture':'declared-empty-in-fixture')
  assert.equal(report.declarations.earlierRevision,role==='revised'?'declared-in-fixture':'not-declared-in-fixture')
  assert.ok(!JSON.stringify(report).includes('SYNTHETIC_'));assert.equal(createHash('sha256').update(bytes).digest('hex'),before)
 }
 await writeFile(path.join(folder,'browser-compatible-reports.json'),JSON.stringify(reports,null,2))
})
test('unapproved bytes, abort, and scope-invalid selections refuse',async()=>{
 const source=await read('revised'),session=createReviewSession(),report=await session.inspect(source)
 const plan=session.plan(report,['comments','earlierRevision'],true)
 assert.deepEqual(plan.selected,['comments','earlierRevision']);assert.ok(plan.kept.includes('pageMetadata'));assert.equal(plan.action,'review-only-no-removal')
 for(const selected of [['comments','comments'],['scriptEntries'],['earlier revision content']])assert.throws(()=>session.plan(report,selected,true))
 assert.throws(()=>session.plan(report,['comments'],false))
 await session.inspect(await read('ordinary'));assert.throws(()=>session.plan(report,['comments'],true))
 session.reset();assert.throws(()=>session.plan(report,[],true))
 source[0]^=1;await assert.rejects(inspectDeclarations(source))
 const controller=new AbortController();controller.abort()
 await assert.rejects(inspectDeclarations(await read('ordinary'),controller.signal))
})
