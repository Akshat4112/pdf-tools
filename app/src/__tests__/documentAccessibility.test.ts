import {it,expect,describe} from 'vitest'
import {PDFDocument,PDFName,PDFString,type PDFObject} from 'pdf-lib'
import {readFile} from 'node:fs/promises'
import {startDocumentAccessibility,ACCESS_LIMITS} from '../tools/documentAccessibilityFlow'
import {makeAccessibilityFixture} from './documentAccessibilityFixtures'
async function run(bytes:Uint8Array){const job=startDocumentAccessibility({file:{displayName:'PRIVATE_FILENAME.pdf',bytes}});await job.completion;return job}
describe('Read-only accessibility indicators',()=>{
 it('reports role mapping, language syntax, duplicate refs, alternate names and alt presence without private text',async()=>{const bytes=await makeAccessibilityFixture(),before=bytes.slice(),job=await run(bytes);expect(job.error).toBeUndefined();const {report,output}=job.result!;expect(report.automated).toMatchObject({language:'plausible',marked:'true',suspects:'false',structureRoot:'declared',parentTree:'declared',structureElements:3,pagesWithStructParents:1,contentReferences:3,duplicatePageContentReferences:1,figureOrFormulaAlt:{nonempty:1,missing:1,empty:1,unknown:0},terminalFormFieldNames:{nonempty:1,missing:1,empty:1,unknown:0}});expect(report.partial).toBe(true);expect(output.name).toBe('pdf-accessibility-diagnostics.txt');const text=new TextDecoder().decode(output.bytes);expect(JSON.parse(text)).toEqual(report);expect(text).not.toContain('PRIVATE_');expect(text).not.toContain('en-US');expect(bytes).toEqual(before);expect(report.manualChecks.join(' ')).toContain('independent PDF/UA validator')})
 it('distinguishes untagged absence, invalid language, cycles, and XFA unknown',async()=>{const pdf=await PDFDocument.create();pdf.addPage();expect((await run(await pdf.save())).result?.report.automated).toMatchObject({language:'missing',structureRoot:'not-declared',formScope:'no-acroform'});expect((await run(await makeAccessibilityFixture('invalid-lang'))).result?.report.automated.language).toBe('invalid');expect((await run(await makeAccessibilityFixture('cycle'))).result?.report.partial).toBe(true);expect((await run(await makeAccessibilityFixture('xfa'))).result?.report.automated).toMatchObject({xfa:'declared',formScope:'unknown'})})
 it('bounds structure and preserves signed-indicator input without using the writer gate',async()=>{const pdf=await PDFDocument.create();pdf.addPage();const root=pdf.context.obj({Type:'StructTreeRoot',K:Array.from({length:ACCESS_LIMITS.nodes+2},()=>pdf.context.obj({Type:'StructElem',S:'P'}))});pdf.catalog.set(PDFName.of('StructTreeRoot'),root);const r=await run(await pdf.save());expect(r.result?.report.partial).toBe(true);expect(r.result?.report.automated.structureElements).toBeLessThanOrEqual(ACCESS_LIMITS.nodes);const bytes=await makeAccessibilityFixture('unflagged-signature'),before=bytes.slice();expect((await run(bytes)).state).toBe('done');expect(bytes).toEqual(before)})
 it('charges rejected deep structure children to the global visit budget before inspecting later siblings',async()=>{
  const pdf=await PDFDocument.create();pdf.addPage();const ctx=pdf.context
  let nested:PDFObject=ctx.obj(Array(ACCESS_LIMITS.visits+10).fill(0))
  // The wide array is at depth 24, so all its children are depth-rejected.
  for(let i=1;i<ACCESS_LIMITS.depth;i++)nested=ctx.obj([nested])
  pdf.catalog.set(PDFName.of('StructTreeRoot'),ctx.obj({Type:'StructTreeRoot',K:[nested,{Type:'StructElem',S:'Figure',Alt:PDFString.of('PRIVATE_AFTER_LIMIT')}]}))
  const r=await run(await pdf.save());expect(r.error).toBeUndefined();expect(r.result?.report.partial).toBe(true);expect(r.result?.report.warnings.join(' ')).toContain('Inspection limit reached');expect(r.result?.report.automated.structureElements).toBe(0);expect(r.result?.report.automated.contentReferences).toBe(0);expect(r.result?.report.automated.figureOrFormulaAlt.nonempty).toBe(0)
 })
 it('does not classify a form parent as terminal when its children exceed the depth limit',async()=>{
  const pdf=await PDFDocument.create();pdf.addPage();const ctx=pdf.context
  let field:PDFObject=ctx.obj({FT:'Tx',TU:PDFString.of('PRIVATE_INCOMPLETE_PARENT'),Kids:[{Type:'Annot',Subtype:'Widget'}]})
  for(let i=0;i<ACCESS_LIMITS.depth;i++)field=ctx.obj({FT:'Tx',Kids:[field]})
  pdf.catalog.set(PDFName.of('AcroForm'),ctx.obj({Fields:[field,{FT:'Tx',T:PDFString.of('PRIVATE_CONFIRMED_FIELD')}]}))
  const bytes=await pdf.save({updateFieldAppearances:false}),r=await run(bytes);expect(r.error).toBeUndefined();expect(r.result?.report.partial).toBe(true);expect(r.result?.report.warnings.join(' ')).toContain('Inspection limit reached');expect(r.result?.report.automated.terminalFormFieldNames).toEqual({nonempty:0,missing:1,empty:0,unknown:0})
 })
 it('rejects locked inputs and never exposes a cancelled report',async()=>{const locked=await run(await readFile('../fixtures/pdf/F-010-encrypted-aes256.pdf'));expect(locked.result).toBeUndefined();const bytes=await makeAccessibilityFixture(),j=startDocumentAccessibility({file:{displayName:'x.pdf',bytes}});j.cancel();await j.completion;expect(j.state).toBe('cancelled');expect(j.result).toBeUndefined()})
})
