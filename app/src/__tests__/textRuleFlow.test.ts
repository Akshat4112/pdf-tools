import {describe,it,expect,vi} from 'vitest'
import {PDFDocument} from 'pdf-lib'
import {unzipSync} from 'fflate'
import {matchTextRulePage,planTextRule,textRuleDefaults,validateTextRule} from '../tools/textRulePlan'
import {startTextRule} from '../tools/textRuleFlow'
import * as copyGuard from '../engines/pageCopyGuard'
import {toolError} from '../registry'
import {makeTextRuleFixture,textRuleSplitLines} from './textRuleFixtures'
import {explicitSignatureFixture,indirectStreamLengthFixture} from './rewriteSafetyFixtures'

const opts=(patch={})=>({...textRuleDefaults(),...patch})
describe('bounded local text rule planning and copies',()=>{
  it('uses literal same-line markers, repeated identical matches, invalid/ambiguous/empty status and bounded options',()=>{
    expect(matchTextRulePage(1,['Ref[.] A-01','Ref[.] A-01'],'Ref[.]')).toEqual({page:1,status:'match',matches:['A-01']})
    expect(matchTextRulePage(2,['Invoice: A','Invoice: B'],'Invoice:').status).toBe('ambiguous')
    expect(matchTextRulePage(3,['Invoice: A/B'],'Invoice:').status).toBe('invalid')
    expect(matchTextRulePage(4,['Invoice:','ABC'],'Invoice:').status).toBe('invalid')
    expect(matchTextRulePage(4,['Invoice:\u2028ABC'],'Invoice:').status).toBe('invalid')
    expect(matchTextRulePage(5,['other searchable text'],'Invoice:').status).toBe('missing')
    expect(matchTextRulePage(6,['   '],'Invoice:').status).toBe('ocr-needed')
    expect(()=>validateTextRule(opts({marker:'\n'}))).toThrow()
    expect(()=>matchTextRulePage(1,['Invoice: X '.repeat(101)],'Invoice:')).toThrow()
  })
  it('previews explicit continuation, contiguous run boundaries, collisions and reviewed ordinal names',()=>{
    const source=textRuleSplitLines.map((lines,i)=>matchTextRulePage(i+1,lines,'Invoice:'))
    expect(planTextRule(source,opts()).ready).toBe(false)
    const collision=planTextRule(source,opts({continuation:true}))
    expect(collision.ready).toBe(false);expect(collision.pages[1].assignment).toBe('alpha')
    expect(collision.parts.map(p=>[p.start,p.end,p.name,p.collision])).toEqual([[1,2,'alpha.pdf',true],[3,3,'beta.pdf',false],[4,4,'Alpha.pdf',true]])
    const plan=planTextRule(source,opts({continuation:true,ordinalNames:true}))
    expect(plan.ready).toBe(true);expect(plan.parts.map(p=>p.name)).toEqual(['01-alpha.pdf','02-beta.pdf','03-Alpha.pdf'])
    expect(planTextRule(source,opts({mode:'rename'})).ready).toBe(false)
    const reserved=['CON','_CON'].map((value,i)=>matchTextRulePage(i+1,['Invoice: '+value],'Invoice:'))
    expect(planTextRule(reserved,opts()).parts.map(p=>[p.name,p.collision])).toEqual([['_CON.pdf',true],['_CON.pdf',true]])
    expect(planTextRule(reserved,opts({ordinalNames:true})).ready).toBe(true)
    const tooMany=Array.from({length:41},(_,i)=>matchTextRulePage(i+1,['Invoice: PART-'+i],'Invoice:'))
    expect(planTextRule(tooMany,opts()).ready).toBe(false)
    expect(planTextRule([{page:1,status:'missing' as const,matches:[]},source[0],source[2]].map((p,i)=>({...p,page:i+1})),opts({continuation:true,ordinalNames:true})).ready).toBe(false)
  })
  it('requires the current reviewed plan and independently verifies ZIP copies with unchanged source geometry/bytes',async()=>{
    const bytes=await makeTextRuleFixture(textRuleSplitLines),before=bytes.slice(),input={file:{displayName:'source.pdf',bytes},options:opts({continuation:true,ordinalNames:true})}
    const review=startTextRule({...input,reviewOnly:true});await review.completion;expect(review.error).toBeUndefined();expect(review.result?.plan.ready).toBe(true);expect(review.result?.output).toBeUndefined()
    const unreviewed=startTextRule(input);await unreviewed.completion;expect(unreviewed.state).toBe('failed');expect(unreviewed.result).toBeUndefined()
    const stale=startTextRule({...input,options:opts({continuation:true,ordinalNames:true,marker:'Reference:'}),reviewedPlan:review.result!.plan});await stale.completion;expect(stale.state).toBe('failed')
    const applied=startTextRule({...input,reviewedPlan:review.result!.plan});await applied.completion;expect(applied.error).toBeUndefined();expect(applied.result?.output?.name).toBe('text-rule-split.zip')
    const zip=unzipSync(applied.result!.output!.bytes),source=await PDFDocument.load(bytes)
    expect(Object.keys(zip)).toEqual(['01-alpha.pdf','02-beta.pdf','03-Alpha.pdf'])
    let index=0
    for(const part of Object.values(zip)){const output=await PDFDocument.load(part);for(const page of output.getPages()){const old=source.getPage(index++);expect([page.getSize(),page.getCropBox(),page.getRotation().angle]).toEqual([old.getSize(),old.getCropBox(),old.getRotation().angle])}}
    expect(index).toBe(4);expect(bytes).toEqual(before)
  })
  it('calls the selected-page copy graph guard before creating split outputs; refused scope produces no result',async()=>{
    const bytes=await makeTextRuleFixture(textRuleSplitLines),input={file:{displayName:'source.pdf',bytes},options:opts({continuation:true,ordinalNames:true})}
    const preview=startTextRule({...input,reviewOnly:true});await preview.completion;expect(preview.result?.plan.ready).toBe(true)
    const guard=vi.spyOn(copyGuard,'assertPageCopyGraph').mockImplementationOnce(()=>{throw toolError('E-INPUT-03',copyGuard.PAGE_COPY_GUARD_MESSAGE,'retry-file')})
    try{const apply=startTextRule({...input,reviewedPlan:preview.result!.plan});await apply.completion
      expect(guard).toHaveBeenCalledTimes(1);expect(guard.mock.calls[0][1]).toEqual([0,1]);expect(apply.state).toBe('failed');expect(apply.result).toBeUndefined()
    }finally{guard.mockRestore()}
  })
  it('renames one unique matched PDF by byte-exact copy and refuses missing/ambiguous/OCR/signed and unsafe structures',async()=>{
    const bytes=await makeTextRuleFixture([['Invoice: R-100'],['Selectable continuation'],['Invoice: R-100']]),options=opts({mode:'rename'})
    const review=startTextRule({file:{displayName:'source.pdf',bytes},options,reviewOnly:true});await review.completion;expect(review.result?.plan.ready).toBe(true)
    const renamed=startTextRule({file:{displayName:'source.pdf',bytes},options,reviewedPlan:review.result!.plan});await renamed.completion;expect(renamed.result?.output?.name).toBe('R-100-renamed.pdf');expect(renamed.result?.output?.bytes).toEqual(bytes)
    for(const lines of [[['No identifier']],[['Invoice: A','Invoice: B']],[['Invoice: A'],[]],[['Invoice: A/B']]]){
      const job=startTextRule({file:{displayName:'source.pdf',bytes:await makeTextRuleFixture(lines)},options,reviewOnly:true});await job.completion;expect(job.result?.plan.ready).toBe(false);expect(job.result?.output).toBeUndefined()
    }
    for(const guard of [await explicitSignatureFixture(undefined,true),indirectStreamLengthFixture()]){
      const job=startTextRule({file:{displayName:'source.pdf',bytes:guard},options,reviewOnly:true});await job.completion;expect(job.state).toBe('failed');expect(job.result).toBeUndefined()
    }
    const cancelled=startTextRule({file:{displayName:'source.pdf',bytes},options,reviewOnly:true});cancelled.cancel();await cancelled.completion;expect(cancelled.state).toBe('cancelled');expect(cancelled.result).toBeUndefined()
  })
})
