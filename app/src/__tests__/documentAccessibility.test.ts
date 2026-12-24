import {it,expect,describe} from 'vitest'
import {PDFDocument,PDFName,PDFString,PDFDict,PDFArray,type PDFObject} from 'pdf-lib'
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises'
import {startDocumentAccessibility,ACCESS_LIMITS} from '../tools/documentAccessibilityFlow'
import {makeAccessibilityFixture,makeDeclaredOrderFixture} from './documentAccessibilityFixtures'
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


describe('Independent read-only page-local order declaration comparison',()=>{
 it('compares both reader declarations in actual structure order, without treating agreement as a visual pass',async()=>{
  const bytes=await makeDeclaredOrderFixture('matching'),before=bytes.slice(),job=await run(bytes);expect(job.error).toBeUndefined();const {report,output}=job.result!;expect(report.automated.readingOrder).toEqual({status:'compared',pagesWithDeclaredReferences:1,matchingPages:1,differingPages:0,unavailablePages:0,pagesWithoutDeclaredReferences:1});expect(report.scope.join(' ')).toContain('not content streams, actual reading order');expect(report.manualChecks.join(' ')).toContain('assistive technology');expect(bytes).toEqual(before);const text=new TextDecoder().decode(output.bytes);expect(text).not.toContain('PRIVATE_');expect(text).not.toContain('en-US');expect(text).not.toMatch(/_mc\d/);expect(JSON.parse(text)).toEqual(report)
  const dir=process.env.PDF_ACCESSIBILITY_ORDER_RECEIPTS;if(dir){await mkdir(dir,{recursive:true});expect(await readdir(dir)).toEqual([]);await writeFile(`${dir}/matching.pdf`,bytes,{flag:'wx'});await writeFile(`${dir}/matching.json`,output.bytes,{flag:'wx'})}
 })
 it('reports an independently differing subset, rather than a passing structure declaration',async()=>{
  const bytes=await makeDeclaredOrderFixture('differing'),before=bytes.slice(),job=await run(bytes);expect(job.error).toBeUndefined();const {report,output}=job.result!;expect(report.automated.readingOrder).toEqual({status:'partial',pagesWithDeclaredReferences:2,matchingPages:1,differingPages:1,unavailablePages:0,pagesWithoutDeclaredReferences:1});expect(report.partial).toBe(true);expect(bytes).toEqual(before);expect(new TextDecoder().decode(output.bytes)).not.toContain('PRIVATE_');const dir=process.env.PDF_ACCESSIBILITY_ORDER_RECEIPTS;if(dir){await writeFile(`${dir}/differing.pdf`,bytes,{flag:'wx'});await writeFile(`${dir}/differing.json`,output.bytes,{flag:'wx'})}
 })
 it('reports unsupported or absent declarations honestly and does not claim zero references for unknown scope',async()=>{
  const bytes=await makeDeclaredOrderFixture('unsupported'),job=await run(bytes);expect(job.result?.report.automated.readingOrder).toEqual({status:'unsupported',pagesWithDeclaredReferences:null,matchingPages:0,differingPages:0,unavailablePages:2,pagesWithoutDeclaredReferences:null});expect(job.result?.report.partial).toBe(true)
  const plain=await PDFDocument.create();plain.addPage();expect((await run(await plain.save())).result?.report.automated.readingOrder).toEqual({status:'not-declared',pagesWithDeclaredReferences:0,matchingPages:0,differingPages:0,unavailablePages:0,pagesWithoutDeclaredReferences:1})
 })
 it('refuses complex attributes, annotations, invalid ownership/parent tree and work before independent order comparison',async()=>{
  const n=PDFName.of
  for(const kind of ['attribute','annotation','inherited-annotation','ownership','next-key','wide-parent-tree']){
   const pdf=await PDFDocument.load(await makeDeclaredOrderFixture(kind==='inherited-annotation'?'inherited-annotation':'matching'),{updateMetadata:false}),root=pdf.catalog.lookup(n('StructTreeRoot')) as PDFDict,kids=root.lookup(n('K')) as PDFArray,child=kids.lookup(0) as PDFDict
   if(kind==='attribute')child.set(n('A'),pdf.context.obj({O:'Table',Summary:PDFString.of('PRIVATE_ATTRIBUTE')}))
   if(kind==='annotation')pdf.getPage(0).node.set(n('Annots'),pdf.context.obj([{Type:'Annot',Subtype:'Text',Rect:[0,0,10,10]}]))
   if(kind==='ownership')child.set(n('P'),pdf.getPage(0).ref)
   if(kind==='next-key')root.set(n('ParentTreeNextKey'),PDFString.of('PRIVATE_INVALID_KEY'))
   if(kind==='wide-parent-tree')(root.lookup(n('ParentTree')) as PDFDict).set(n('Nums'),pdf.context.obj(Array(12002).fill(0)))
   const job=await run(await pdf.save({updateFieldAppearances:false,useObjectStreams:false}));expect(job.error).toBeUndefined();expect(job.result?.report.automated.readingOrder).toEqual({status:'unsupported',pagesWithDeclaredReferences:null,matchingPages:0,differingPages:0,unavailablePages:2,pagesWithoutDeclaredReferences:null});expect(new TextDecoder().decode(job.result!.output.bytes)).not.toContain('PRIVATE_')
  }
 })
 it('bounds actual independent page work, marks uninspected declared order unknown and retains only observed findings',async()=>{
  const bytes=await makeDeclaredOrderFixture('limit'),before=bytes.slice(),job=await run(bytes);expect(job.error).toBeUndefined();expect(job.result?.report.automated.readingOrder).toEqual({status:'partial',pagesWithDeclaredReferences:33,matchingPages:32,differingPages:0,unavailablePages:1,pagesWithoutDeclaredReferences:0});expect(job.result?.report.partial).toBe(true);expect(bytes).toEqual(before)
 })
})
