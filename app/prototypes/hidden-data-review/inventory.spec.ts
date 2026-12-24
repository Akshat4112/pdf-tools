import {expect,test} from 'vitest'
import {writeFileSync} from 'node:fs'
import {hiddenFixture,fixedMetadata,fixedAttachment} from './fixture'
import {inspectHidden,makeReviewPlan,unassessed} from './inventory'
test('fixed metadata and attachment declaration, explicit selected/kept plan only, preserve sources',async()=>{
 for(const role of ['metadata','attachment'] as const){
  const source=hiddenFixture(role),before=source.slice()
  const report=await inspectHidden(role,source)
  expect(report.pageCount).toBe(1)
  expect(report.findings.map(f=>f.value).slice(0,3)).toEqual([fixedMetadata.title[role],fixedMetadata.author,fixedMetadata.subject])
  expect(report.findings.length).toBe(role==='attachment'?4:3)
  expect(report.attachmentDeclaration).toBe(role==='attachment'?'declared':'not-declared-in-fixed-catalog')
  if(role==='attachment')expect(report.findings[3].value).toBe(fixedAttachment.name+' · 23 declared bytes · text/plain')
  const ids=role==='attachment'?['info-title','attachment-declaration']:['info-title']
  const plan=makeReviewPlan(report,ids,true)
  expect(plan.selected.map(f=>f.id)).toEqual(ids)
  expect(plan.kept.map(f=>f.id)).toEqual(['info-author','info-subject'])
  expect(plan.unassessed).toEqual(unassessed)
  expect(plan.action).toBe('review-only-no-removal')
  expect(source).toEqual(before)
  if(process.env.HIDDEN_RECEIPT_DIR){
   writeFileSync(process.env.HIDDEN_RECEIPT_DIR+'/'+role+'.pdf',source)
   writeFileSync(process.env.HIDDEN_RECEIPT_DIR+'/'+role+'.json',JSON.stringify({report,plan}))
  }
 }
})
test('unapproved role and same-length nonfixture input refused before parser',async()=>{
 await expect(inspectHidden('metadata',hiddenFixture('attachment'))).rejects.toMatchObject({code:'E-CONFIG-01'})
 await expect(inspectHidden('metadata',new Uint8Array(hiddenFixture('metadata').length))).rejects.toMatchObject({code:'E-CONFIG-01'})
})
test('reject unconfirmed, unassessed or duplicate selections; explicit keep-all plan',async()=>{
 const report=await inspectHidden('attachment',hiddenFixture('attachment'))
 for(const ids of [['unknown'],['info-title','info-title']])expect(()=>makeReviewPlan(report,ids,true)).toThrow()
 expect(()=>makeReviewPlan(report,['info-title'],false)).toThrow()
 const keepAll=makeReviewPlan(report,[],true)
 expect(keepAll.selected).toHaveLength(0)
 expect(keepAll.kept).toHaveLength(4)
})
test('cancel without result and clean retry',async()=>{
 const source=hiddenFixture('metadata'),controller=new AbortController()
 const pending=inspectHidden('metadata',source,controller.signal);controller.abort()
 await expect(pending).rejects.toMatchObject({name:'AbortError'})
 expect((await inspectHidden('metadata',source)).findings).toHaveLength(3)
})
