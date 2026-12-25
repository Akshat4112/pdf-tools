import { readFile } from 'node:fs/promises'
import { PDFDocument, PDFName, PDFRef, StandardFonts } from 'pdf-lib'
import { describe,expect,it } from 'vitest'
import { INVENTORY_LIMITS,startDocumentInventory } from '../tools/documentInventoryFlow'
import { makeInventoryFixture, PRIVATE_SENTINELS } from './documentInventoryFixtures'
const N=PDFName.of
async function run(bytes:Uint8Array){const job=startDocumentInventory({file:{displayName:'PRIVATE_SOURCE_FILENAME.pdf',bytes}});await job.completion;return job}

describe('Read-only PDF object inventory',()=>{
  it('finds embedded/unembedded fonts, shared references, nested forms, image dimensions/filters/masks, annotations and layer membership without exporting private data',async()=>{
    const bytes=await makeInventoryFixture(),original=bytes.slice(),job=await run(bytes)
    expect(job.error).toBeUndefined();expect(bytes).toEqual(original)
    const {report,output}=job.result!
    expect(report.pageCount).toBe(3);expect(report.version).toBe('1.7')
    expect(report.fonts.map(item=>[item.subtype,item.embedding,item.pages])).toEqual(expect.arrayContaining([
      ['Type1','no-font-stream-declared',[1,2,3]],['Type0','font-stream-declared',[1,3]],
    ]))
    expect(report.images.map(item=>[item.width,item.height,item.filters,item.masking,item.pages])).toEqual(expect.arrayContaining([
      [80,40,['DCTDecode'],'not-declared',[1,3]], [16,12,['FlateDecode'],'declared',[2]], [16,12,['FlateDecode'],'not-declared',[2]],
    ]))
    expect(report.annotations.map(item=>[item.subtype,item.pages])).toEqual([['Link',[1]],['Text',[2]]])
    expect(report.layers).toEqual([expect.objectContaining({registered:true,pages:[1,3]})])
    expect(report.pages[2].forms).toBe(1)
    expect(report.documentObjects).toContainEqual({kind:'embedded-files name-tree entry',presence:'declared'})
    expect(output).toMatchObject({name:'pdf-object-inventory.txt',mimeType:'text/plain',verified:true})
    const text=new TextDecoder().decode(output.bytes)
    expect(JSON.parse(text)).toEqual(report)
    for(const word of PRIVATE_SENTINELS)expect(text).not.toContain(word)
    expect(text).not.toContain('example.invalid');expect(text).not.toContain('%PDF-')
  })
  it('reports unresolved entries and bounds traversal rather than representing incomplete results as complete',async()=>{
    const doc=await PDFDocument.create(),p=doc.addPage(),font=await doc.embedFont(StandardFonts.Helvetica);p.drawText('Test',{font})
    const resources=p.node.Resources()!,fonts=doc.context.obj({Broken:PDFRef.of(9999)});resources.set(N('Font'),fonts)
    for(let i=0;i<INVENTORY_LIMITS.pageVisits+50;i++)fonts.set(N(`PrivateResource${i}`),font.ref)
    const result=await run(await doc.save());expect(result.error).toBeUndefined();expect(result.result?.report.partial).toBe(true)
    expect(result.result?.report.pages[0].status).toBe('partial');expect(result.result?.report.pages[0].warnings.join(' ')).toMatch(/unresolved.*limit/i)
    expect(result.result?.report.fonts.length).toBe(1)
    expect(new TextDecoder().decode(result.result!.output.bytes)).not.toContain('PrivateResource')
  })
  it('bounds distinct object count and marks later pages not inspected after global visit limit',async()=>{
    const doc=await PDFDocument.create()
    for(let page=0;page<2;page++){const p=doc.addPage(),fonts=doc.context.obj({});for(let i=0;i<800;i++)fonts.set(N(`Synthetic${i}`),doc.context.register(doc.context.obj({Type:'Font',Subtype:'Type1',BaseFont:'Helvetica'})));p.node.set(N('Resources'),doc.context.obj({Font:fonts}))}
    const capped=await run(await doc.save());expect(capped.error).toBeUndefined();expect(capped.result?.report.fonts.length).toBe(INVENTORY_LIMITS.objects);expect(capped.result?.report.pages[1].status).toBe('partial')
    const many=await PDFDocument.create(),font=many.context.register(many.context.obj({Type:'Font',Subtype:'Type1',BaseFont:'Helvetica'})),dict=many.context.obj({});for(let i=0;i<800;i++)dict.set(N(`Synthetic${i}`),font)
    const shared=many.context.register(many.context.obj({Font:dict}));for(let i=0;i<28;i++)many.addPage().node.set(N('Resources'),shared)
    const budgeted=await run(await many.save());expect(budgeted.error).toBeUndefined();expect(budgeted.result?.report.partial).toBe(true);expect(budgeted.result?.report.pages.at(-1)).toMatchObject({status:'not-inspected',fonts:[]});expect(budgeted.result?.report.fonts.length).toBe(1)
  })
  it('handles a cyclic nested Form resource graph with a partial warning',async()=>{
    const doc=await PDFDocument.create(),p=doc.addPage(),form=doc.context.flateStream('',{Type:'XObject',Subtype:'Form',BBox:[0,0,20,20]})
    const ref=doc.context.register(form);form.dict.set(N('Resources'),doc.context.obj({XObject:{Loop:ref}}));p.node.setXObject(N('Form'),ref)
    const result=await run(await doc.save());expect(result.error).toBeUndefined();expect(result.result?.report.pages[0]).toMatchObject({forms:1,status:'partial'});expect(result.result?.report.pages[0].warnings.join(' ')).toContain('cycle')
  })
  it('reads inherited resources and reports an unknown annotation subtype without copying arbitrary names',async()=>{
    const doc=await PDFDocument.create(),p=doc.addPage(),font=await doc.embedFont(StandardFonts.Helvetica);p.drawText('Text',{font})
    const initial=p.node.get(N('Resources'))!;p.node.delete(N('Resources'));p.node.Parent()!.set(N('Resources'),initial)
    p.node.addAnnot(doc.context.register(doc.context.obj({Type:'Annot',Subtype:'PRIVATE_UNKNOWN_TYPE',Rect:[0,0,10,10]})))
    const result=await run(await doc.save());expect(result.error).toBeUndefined();expect(result.result?.report.fonts).toHaveLength(1);expect(result.result?.report.annotations[0].subtype).toBe('unknown');expect(result.result?.report.partial).toBe(true)
    expect(new TextDecoder().decode(result.result!.output.bytes)).not.toContain('PRIVATE_UNKNOWN_TYPE')
  })
  it('refuses locked and malformed PDFs, and releases cancelled inventory without a result',async()=>{
    for(const name of ['F-010-encrypted-aes256.pdf','F-011-malformed-truncated.pdf']){const result=await run(await readFile(`../fixtures/pdf/${name}`));expect(result.state,name).toBe('failed');expect(result.result,name).toBeUndefined()}
    const job=startDocumentInventory({file:{displayName:'private.pdf',bytes:await makeInventoryFixture()}});job.cancel();await job.completion;expect(job.state).toBe('cancelled');expect(job.result).toBeUndefined()
  })
})
