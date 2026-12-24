import { describe, it, expect } from 'vitest'
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, degrees } from 'pdf-lib'
import { normalizePageLabelSections, previewPageLabels, STARTING_LABEL_SECTION } from '../tools/pageLabelPlan'
import { inspectPageLabels, startPageLabels } from '../tools/pageLabelFlow'

const signal = () => new AbortController().signal
const input = (bytes:Uint8Array) => ({ displayName:'chapters.pdf', bytes })
async function fixture() {
  const doc = await PDFDocument.create()
  for (let i=0;i<5;i++) {
    const page = doc.addPage([180+i,260+i])
    page.drawText(`mark ${i+1}`,{x:30,y:81,size:20})
    if(i===2){ page.setCropBox(22,12,100,200);page.setRotation(degrees(90)) }
  }
  return doc
}

describe('PDF page labels',()=>{
  it('previews physical page sections, roman numbering, repeated letters and a fixed prefix',()=>{
    expect(previewPageLabels([
      {page:1,style:'r',start:1,prefix:''},
      {page:4,style:'D',start:1,prefix:'Kapitel '},
      {page:6,style:'A',start:26,prefix:''},
      {page:10,style:'prefix',start:1,prefix:'End'},
    ],11)).toEqual(['i','ii','iii','Kapitel 1','Kapitel 2','Z','AA','BB','CC','End','End'])
  })
  it('rejects duplicate/out-of-range sections and unbounded values, prefixes, and styles',()=>{
    const first = STARTING_LABEL_SECTION
    for(const bad of [
      [{...first,page:2}], [first,{...first,page:6}], [first,first],
      [{...first,start:3999,style:'R' as const}], [{...first,start:1.5}],
      [{...first,start:999999}], [{...first,prefix:'bad\nname'}],
      [{...first,style:'prefix' as const}], [{...first,prefix:'x'.repeat(33)}],
    ]) expect(()=>normalizePageLabelSections(bad,5)).toThrow()
  })
  it('reads nested existing page-label sections, writes a verified copy, and retains the actual source geometry and content',async()=>{
    const doc = await fixture(), key=PDFName.of
    const a=doc.context.register(doc.context.obj({Limits:[0,0],Nums:[0,{S:key('r')}]}))
    const b=doc.context.register(doc.context.obj({Limits:[3,3],Nums:[3,{S:key('D'),P:PDFHexString.fromText('Kapitel ')}]}))
    doc.catalog.set(key('PageLabels'),doc.context.obj({Kids:[a,b]}))
    const bytes=await doc.save(), before=bytes.slice(), file=input(bytes)
    const inspected=await inspectPageLabels(file,signal())
    expect(inspected.sections).toEqual([{page:1,style:'r',start:1,prefix:''},{page:4,style:'D',start:1,prefix:'Kapitel '}])
    const job=startPageLabels({file,sections:[{page:1,style:'r',start:1,prefix:''},{page:4,style:'D',start:6,prefix:'Ä '}]})
    await job.completion
    expect(job.error).toBeUndefined()
    expect(job.result?.name).toBe('chapters-labeled.pdf')
    expect(job.result?.verified).toBe(true)
    const saved=job.result!.bytes
    expect((await inspectPageLabels(input(saved),signal())).sections[1]).toEqual({page:4,style:'D',start:6,prefix:'Ä '})
    const after=await PDFDocument.load(saved)
    const labelDict=after.catalog.lookup(key('PageLabels'),PDFDict)
    expect(labelDict.lookup(key('Nums'),PDFArray).size()).toBe(4)
    for (const [i,page] of after.getPages().entries()) {
      expect(page.getCropBox()).toEqual(doc.getPage(i).getCropBox())
      expect(page.getRotation()).toEqual(doc.getPage(i).getRotation())
      expect(String(page.node.Contents())).toEqual(String(doc.getPage(i).node.Contents()))
    }
    expect(bytes).toEqual(before)
  })
  it('refuses signatures and unreadable existing trees',async()=>{
    const doc=await fixture(), key=PDFName.of
    doc.catalog.set(key('PageLabels'),doc.context.obj({Nums:[0,{S:key('r')},0,{S:key('D')}]}))
    await expect(inspectPageLabels(input(await doc.save()),signal())).rejects.toThrow('will not be overwritten')
    doc.catalog.delete(key('PageLabels'))
    doc.catalog.set(key('AcroForm'),doc.context.obj({Fields:[],SigFlags:1}))
    await expect(inspectPageLabels(input(await doc.save()),signal())).rejects.toThrow('digital signature indicator')
  })
})
