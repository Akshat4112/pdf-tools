import { collectDeletePageEvidence } from '../tools/deleteFlow'
import type { PdfjsPage } from '../engines/pdfjs'
import { describe, expect, it, vi } from 'vitest'
import * as lib from 'pdf-lib'
import { splitPdf, extractPages, organizePdf, deletePages } from '../engines/pdflib'
import { assertPageCopyGraph, PAGE_COPY_GUARD_MESSAGE } from '../engines/pageCopyGuard'

async function linkedFixture(internal = true) {
  const doc = await lib.PDFDocument.create()
  const first = doc.addPage([180, 220]); const second = doc.addPage([190, 230]); const third = doc.addPage([200, 240])
  first.drawText('SYNTHETIC_1'); second.drawText('SYNTHETIC_2'); third.drawText('SYNTHETIC_3')
  first.node.set(lib.PDFName.of('Annots'), doc.context.obj([doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 100, 100], ...(internal ? {Dest: [second.ref, lib.PDFName.of('Fit')]} : {A: {S:'URI', URI:lib.PDFString.of('https://example.invalid/')}}) }))]))
  return {doc, first, second, third}
}

describe('page-copy membership guard', () => {
  it('refuses copied page structures that cross requested part membership', async () => {
    const {doc} = await linkedFixture()
    const bytes = await doc.save(); const original = bytes.slice()
    await expect(splitPdf(bytes, [[1], [2], [3]])).rejects.toMatchObject({code: 'E-INPUT-03', message: PAGE_COPY_GUARD_MESSAGE})
    // Refuse the entire job even if the invalid group is last.
    await expect(splitPdf(bytes, [[3], [1], [2]])).rejects.toMatchObject({code: 'E-INPUT-03'})
    expect(bytes).toEqual(original)
    // Internal navigation is not safely remapped even if both endpoints are retained.
    await expect(splitPdf(bytes,[[1,2],[3]])).rejects.toMatchObject({code:'E-INPUT-03'})
    const safeBytes=await (await linkedFixture(false)).doc.save()
    const outputs = await splitPdf(safeBytes, [[1,2], [3]])
    expect((await lib.PDFDocument.load(outputs[0])).getPages().map(p => p.getSize())).toEqual([{width:180,height:220}, {width:190,height:230}])
    expect((await lib.PDFDocument.load(outputs[1])).getPageCount()).toBe(1)
    expect(bytes).toEqual(original)
  })
  it('refuses annotation ownership backlinks and duplicated annotated pages', async () => {
    const {doc,first}=await linkedFixture(false)
    const annots=first.node.Annots()!; const annotation=doc.context.lookup(annots.get(0),lib.PDFDict)
    annotation.set(lib.PDFName.of('P'),first.ref)
    await expect(extractPages(await doc.save(),[1])).rejects.toMatchObject({code:'E-INPUT-03'})
    annotation.delete(lib.PDFName.of('P'))
    await expect(organizePdf(await doc.save(),[{sourcePage:1},{sourcePage:1}])).rejects.toMatchObject({code:'E-INPUT-03'})
  })
  it('refuses annotation relations and shared ownership across source pages', async () => {
    const {doc,first,second}=await linkedFixture(false)
    const annot=first.node.Annots()!.get(0)
    // A reference to another page's annotation is unsupported even without /P.
    const hidden=doc.context.register(doc.context.obj({Type:'Annot',Subtype:'Text',Rect:[0,0,20,20],Contents:lib.PDFString.of('SYNTHETIC_2')}))
    second.node.set(lib.PDFName.of('Annots'),doc.context.obj([hidden]))
    const linked=doc.context.lookup(annot,lib.PDFDict)
    linked.set(lib.PDFName.of('IRT'),hidden)
    await expect(extractPages(await doc.save(),[1])).rejects.toMatchObject({code:'E-INPUT-03'})
    linked.delete(lib.PDFName.of('IRT'))
    second.node.set(lib.PDFName.of('Annots'),doc.context.obj([annot]))
    await expect(splitPdf(await doc.save(),[[1],[2,3]])).rejects.toMatchObject({code:'E-INPUT-03'})
  })
  it('uses the same guard for page extraction and organization', async () => {
    const {doc} = await linkedFixture()
    const bytes=await doc.save(); const original=bytes.slice()
    await expect(extractPages(bytes,[1])).rejects.toMatchObject({code:'E-INPUT-03',message:PAGE_COPY_GUARD_MESSAGE})
    await expect(organizePdf(bytes,[{sourcePage:1}])).rejects.toMatchObject({code:'E-INPUT-03',message:PAGE_COPY_GUARD_MESSAGE})
    const safeBytes=await (await linkedFixture(false)).doc.save()
    const extracted=await extractPages(safeBytes,[2,1]); const organized=await organizePdf(safeBytes,[{sourcePage:2,rotation:90},{sourcePage:1}])
    expect((await lib.PDFDocument.load(extracted)).getPages().map(p=>p.getWidth())).toEqual([190,180])
    expect((await lib.PDFDocument.load(organized)).getPages().map(p=>[p.getWidth(),p.getRotation().angle])).toEqual([[190,90],[180,0]])
    expect(bytes).toEqual(original)
  })
  it('checks nested and inherited references, including unsupported tree structures', async () => {
    const {doc, first, third} = await linkedFixture()
    first.node.delete(lib.PDFName.of('Annots'))
    first.node.set(lib.PDFName.of('Example'), doc.context.obj({Nested: [doc.context.obj({Page: third.ref})]}))
    expect(() => assertPageCopyGraph(doc,[0,1],lib)).toThrow()
    first.node.delete(lib.PDFName.of('Example'))
    const parent=first.node.Parent()!
    first.node.delete(lib.PDFName.of('Resources'))
    parent.set(lib.PDFName.of('Resources'),doc.context.obj({Nested:third.ref}))
    expect(() => assertPageCopyGraph(doc,[0,1],lib)).toThrow()
    parent.delete(lib.PDFName.of('Resources'))
    first.node.set(lib.PDFName.of('Example'),first.node.get(lib.PDFName.of('Parent'))!)
    expect(() => assertPageCopyGraph(doc,[0,1,2],lib)).toThrow()
  })
  it('uses a fresh graph for deletion and rejects unsupported document structures', async () => {
    const {doc}=await linkedFixture(false); const before=await doc.save(); const source=before.slice()
    const removed=await deletePages(before,[3]); const parsed=await lib.PDFDocument.load(removed)
    expect(parsed.getPages().map(p=>p.getWidth())).toEqual([180,190])
    const hex=Buffer.from('SYNTHETIC_3').toString('hex').toUpperCase()
    for (const [,obj] of parsed.context.enumerateIndirectObjects()) if (obj instanceof lib.PDFRawStream) {
      const decoded=lib.decodePDFRawStream(obj).decode()
      expect(Buffer.from(decoded).toString()).not.toContain(hex)
    }
    expect(before).toEqual(source)
    for (const key of ['AcroForm','Outlines','OCProperties','Perms','Names']) {
      doc.catalog.set(lib.PDFName.of(key),doc.context.obj({}))
      await expect(deletePages(await doc.save(),[3])).rejects.toMatchObject(key === 'Perms' ? {code:'E-CONFIG-01',message:expect.stringContaining('digital signature indicator')} : {code:'E-INPUT-03'})
      doc.catalog.delete(lib.PDFName.of(key))
    }
    doc.context.register(doc.context.obj({Type:'Sig',ByteRange:[0,1,2,3]}))
    await expect(deletePages(await doc.save(),[3])).rejects.toMatchObject({code:'E-CONFIG-01',message:expect.stringContaining('digital signature indicator')})
    const internal=await (await linkedFixture()).doc.save()
    await expect(deletePages(internal,[3])).rejects.toMatchObject({code:'E-INPUT-03'})
  })
  it('preserves ordinary page output and source bytes', async () => {
    const doc=await lib.PDFDocument.create()
    const a=doc.addPage([100,200]); const b=doc.addPage([120,240]); b.setRotation(lib.degrees(90)); a.drawText('A'); b.drawText('B')
    const bytes=await doc.save(); const original=bytes.slice()
    const out=await splitPdf(bytes, [[2],[1]])
    const first=(await lib.PDFDocument.load(out[0])).getPage(0)
    expect(first.getSize()).toEqual({width:120,height:240}); expect(first.getRotation().angle).toBe(90)
    expect((await lib.PDFDocument.load(out[1])).getPage(0).getSize()).toEqual({width:100,height:200})
    expect(bytes).toEqual(original)
  })
})


describe('bounded deletion readback', () => {
  const page = (text: string, codes: number[]) => ({
    rotate: 0,
    getViewport: () => ({width:100,height:100}),
    streamTextContent: () => new ReadableStream({start(controller) {controller.enqueue({items:[{str:text,transform:[1,0,0,1,1,1],width:1,height:1,dir:'ltr',hasEOL:false}]});controller.close()}}),
    getOperatorList: async () => ({fnArray:codes}),
    cleanup: vi.fn(),
  }) as unknown as PdfjsPage
  it('refuses per-page and per-document oversized evidence and still cleans up', async () => {
    const huge=page('X'.repeat(1_000_001),[])
    await expect(collectDeletePageEvidence(huge,{characters:0},()=>false)).rejects.toMatchObject({code:'E-CONFIG-01'})
    expect(huge.cleanup).toHaveBeenCalled()
    const ops=page('',Array(200_001).fill(1))
    await expect(collectDeletePageEvidence(ops,{characters:0},()=>false)).rejects.toMatchObject({code:'E-CONFIG-01'})
    expect(ops.cleanup).toHaveBeenCalled()
    await expect(collectDeletePageEvidence(page('small',[]),{characters:4_000_000},()=>false)).rejects.toMatchObject({code:'E-PROC-02'})
    const evidence = await collectDeletePageEvidence(page('',[1,2]),{characters:0},()=>false)
    expect(JSON.parse(evidence.content)[1]).toEqual([1,2])
  })
})
