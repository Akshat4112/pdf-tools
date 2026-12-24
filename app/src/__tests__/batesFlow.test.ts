import {describe,it,expect} from 'vitest'
import {PDFDocument,PDFName,PDFString,StandardFonts,degrees} from 'pdf-lib'
import {unzipSync} from 'fflate'
import {startBates} from '../tools/batesFlow'
import {batesDefaults,planBates,assertNoBatesCollision} from '../tools/batesPlan'
import {openDocument} from '../engines/pdfjs'
import {explicitSignatureFixture,indirectStreamLengthFixture} from './rewriteSafetyFixtures'

async function document(label:string,rotations:number[]){
  const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica)
  for(const [i,rotation] of rotations.entries()){
    const page=doc.addPage([300,200]);page.setCropBox(15,10,270,180);page.setRotation(degrees(rotation));page.drawText(label+' '+(i+1),{x:45,y:100,size:11,font})
  }
  doc.catalog.set(PDFName.of('PageLabels'),doc.context.obj({Nums:[0,{P:PDFString.of('Original-'),S:'D'}]}))
  return doc.save()
}
const input=(bytes:Uint8Array[])=>bytes.map(bytes=>({displayName:'case.pdf',bytes}))
async function execute(files:Uint8Array[],overrides={},reviewOnly=false){const job=startBates({files:input(files),options:{...batesDefaults(),...overrides},reviewOnly});await job.completion;return job}
describe('bounded batch Bates numbering',()=>{
  it('plans continuous unique fixed-width labels in explicit file order and distinct output names',()=>{
    const options={...batesDefaults(),prefix:'CASE-',suffix:'-A',start:98,padding:3}
    const planned=planBates([{name:'same.pdf',pages:2},{name:'SAME.pdf',pages:3}],options)
    expect(planned.map(e=>e.labels)).toEqual([['CASE-098-A','CASE-099-A'],['CASE-100-A','CASE-101-A','CASE-102-A']])
    expect(planned.map(e=>e.outputName)).toEqual(['01-same-bates.pdf','02-SAME-bates.pdf'])
    expect(()=>planBates([{name:'a.pdf',pages:2},{name:'b.pdf',pages:3}],{...options,padding:2})).toThrow()
    expect(()=>assertNoBatesCollision(planned,['Some case-100-a text'])).toThrow()
  })
  it('reviews then verifies separate searchable numbered copies and retains original page labels, geometry and bytes',async()=>{
    const a=await document('ALPHA',[0,90]),b=await document('BETA',[180,270]),originals=[a.slice(),b.slice()]
    const options={prefix:'CASE-',suffix:'-A',padding:3,start:98}
    const review=await execute([a,b],options,true)
    expect(review.error).toBeUndefined();expect(review.result?.plan.flatMap(x=>x.labels)).toEqual(['CASE-098-A','CASE-099-A','CASE-100-A','CASE-101-A']);expect(review.result?.output).toBeUndefined()
    const result=await execute([a,b],options)
    expect(result.error).toBeUndefined();expect(result.result?.output?.name).toBe('batch-bates-numbered.zip')
    const zip=unzipSync(result.result!.output!.bytes)
    expect(Object.keys(zip)).toEqual(['01-case-bates.pdf','02-case-bates.pdf'])
    for(const [index,bytes] of Object.values(zip).entries()){
      const raw=await PDFDocument.load(bytes),original=await PDFDocument.load(originals[index]);expect(raw.catalog.lookup(PDFName.of('PageLabels'))!.toString()).toEqual(original.catalog.lookup(PDFName.of('PageLabels'))!.toString())
      expect(raw.getPages().map(p=>[p.getRotation().angle,p.getCropBox()])).toEqual(original.getPages().map(p=>[p.getRotation().angle,p.getCropBox()]))
      const doc=await openDocument(bytes)
      try{for(let i=1;i<=doc.numPages;i++){const page=await doc.getPage(i);const text=(await page.getTextContent()).items.map(x=>x.str).join(' ');expect(text).toContain(result.result!.plan[index].labels[i-1]);expect(text).toContain(index?'BETA':'ALPHA');page.cleanup()}}finally{await doc.destroy()}
    }
    expect(a).toEqual(originals[0]);expect(b).toEqual(originals[1])
  })
  it('refuses overflow, collision anywhere in the batch, signatures and ambiguous streams without partial download',async()=>{
    const a=await document('ALPHA',[0]),b=await document('CASE-002',[90])
    for(const [files,options] of [[ [a,b],{prefix:'CASE-',padding:3}],[[a,b],{start:9,padding:1}],[[a,await explicitSignatureFixture(undefined,true)],{}],[[a,indirectStreamLengthFixture()],{}]] as const){
      const job=await execute([...files],options,true);expect(job.state).toBe('failed');expect(job.result).toBeUndefined()
    }
    const job=await execute([a,b],{prefix:'CASE-',padding:3});expect(job.state).toBe('failed');expect(job.result).toBeUndefined()
  })
  it('cancels without returning partial output',async()=>{const a=await document('A',[0]),job=startBates({files:input([a,a]),options:batesDefaults()});job.cancel();await job.completion;expect(job.state).toBe('cancelled');expect(job.result).toBeUndefined()})
})
