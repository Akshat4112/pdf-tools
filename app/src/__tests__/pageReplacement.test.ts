import {expect,test} from 'vitest'
import {startPageReplacement} from '../tools/pageReplacementFlow'
import {targetFixture,donorFixture} from './pageReplacementFixtures'
import {PDFDocument} from 'pdf-lib'
import {execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
const args=async()=>({target:{displayName:'fixed-target.pdf',bytes:await targetFixture()},donor:{displayName:'fixed-donor.pdf',bytes:await donorFixture()},mapping:'4:1\n2:2'})
test('reviews exact shuffled direct-Fit slot mapping and saves verified replacement',async()=>{
 const input=await args(),target=input.target.bytes.slice(),donor=input.donor.bytes.slice(),review=startPageReplacement(input);await review.completion
 expect(review.error).toBeUndefined();expect(review.result?.plan.rows.map(r=>[r.slot,r.donor,r.label,r.replacement.rotation])).toEqual([[2,2,'ii',270],[4,1,'Appendix-8',90]])
 expect(review.result?.output).toBeUndefined();const run=startPageReplacement({...input,reviewedPlan:review.result!.plan});await run.completion
 expect(run.error).toBeUndefined();expect(run.result?.output?.verified).toBe(true);expect((await PDFDocument.load(run.result!.output!.bytes)).getPages().map(p=>p.getRotation().angle)).toEqual([0,270,0,90]);expect(input.target.bytes).toEqual(target);expect(input.donor.bytes).toEqual(donor)
 if(process.env.PDF_REPLACEMENT405_INDEPENDENT==='1'){const result=JSON.parse(execFileSync('python3',[resolve('research/page-replacement/verify.py')],{input:JSON.stringify({target:Buffer.from(target).toString('base64'),donor:Buffer.from(donor).toString('base64'),result:Buffer.from(run.result!.output!.bytes).toString('base64')}),encoding:'utf8'}));expect(result.exactPixels).toBe(4);expect(result.outlineEntries).toBe(3);expect(result.internalLinks).toBe(2)}
})
test('refuses changed mapping, unsupported coordinate destination, replaced-slot link, donor link, duplicate donor',async()=>{
 const input=await args(),review=startPageReplacement(input);await review.completion;expect(review.result).toBeDefined()
 const cases=[{...input,mapping:'2:1',reviewedPlan:review.result!.plan},{...input,target:{...input.target,bytes:await targetFixture('coordinate')}},{...input,target:{...input.target,bytes:await targetFixture('replaced-link')}},{...input,donor:{...input.donor,bytes:await donorFixture(true)}},{...input,mapping:'2:1\n4:1'}]
 for(const c of cases){const run=startPageReplacement(c);await run.completion;expect(run.error).toBeDefined();expect(run.result?.output).toBeUndefined()}
})

test('requires coherent outline Parent, Prev, Last, First/Last and Count before reviewing slots',async()=>{
 const input=await args()
 for(const kind of ['outline-parent','outline-prev','outline-first-prev','outline-last','outline-unpaired-child','outline-root-count','outline-child-count'] as const){
  const run=startPageReplacement({...input,target:{...input.target,bytes:await targetFixture(kind)}});await run.completion
  expect(run.error?.code,kind).toBe('E-CONFIG-01');expect(run.result,kind).toBeUndefined()
 }
})
test('coherent collapsed outline count and existing destinations remain supported',async()=>{
 const input=await args();input.target.bytes=await targetFixture('outline-collapsed');const review=startPageReplacement(input);await review.completion
 expect(review.error).toBeUndefined();expect(review.result?.plan.bookmarks).toBe(3)
 const run=startPageReplacement({...input,reviewedPlan:review.result!.plan});await run.completion
 expect(run.error).toBeUndefined();expect(run.result?.output?.verified).toBe(true)
})
