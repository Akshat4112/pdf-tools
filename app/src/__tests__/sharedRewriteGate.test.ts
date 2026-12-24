import { describe, expect, it } from 'vitest'
import { PDFDocument, PDFHexString } from 'pdf-lib'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument } from '../engines/pdfjs'
import { startDocumentMetadataEdit } from '../tools/documentMetadataFlow'
import { startEditorExport } from '../tools/editorFlow'
import { startExtract } from '../tools/extractFlow'
import { startSplit } from '../tools/splitFlow'
import { startOrganize } from '../tools/organizeFlow'
import { repackPdf, assertCompressionSource } from '../engines/pdfCompression'
import { fillAcroForm } from '../engines/acroform'
import { loadWritable } from '../engines/pdflib'
import { rewriteSafetyFixture as fixture } from './sharedRewriteGateFixtures'

async function inspect(bytes:Uint8Array) {
  const doc = await openDocument(bytes, {strict:true,quiet:true})
  const proxy = doc as unknown as PDFDocumentProxy
  try {
    const page = await proxy.getPage(1) as PDFPageProxy
    return {
      signature: (await proxy.getMetadata()).info as Record<string,unknown>,
      entries: await proxy.getSignatures(),
      text: (await page.getTextContent()).items.map(item => 'str' in item ? item.str : '').join(' '),
      operators: (await page.getOperatorList({annotationMode:0})).fnArray,
    }
  } finally { await doc.destroy() }
}
function writerJobs(bytes:Uint8Array) {
  const file={bytes,displayName:'synthetic-review.pdf'}
  return [
    startDocumentMetadataEdit({file,title:'Changed'}),
    startEditorExport({file,objects:[{id:'one',kind:'rectangle',pageNumber:1,opacity:1,strokeWidth:1,color:'#000000',fillColor:'#ffffff',rect:{x:200,y:40,width:30,height:30}}],assets:[]}),
    startExtract({file,pagesExpr:'1'}),
    startOrganize({file,plan:[{sourcePage:1,rotation:0}]}),
    startSplit({file,mode:'single'}),
  ]
}
async function assertNoCopies(bytes:Uint8Array, message:RegExp) {
  const before=bytes.slice()
  for (const job of writerJobs(bytes)) {
    await job.completion
    expect(job.state).toBe('failed')
    expect(job.error?.code).toBe('E-CONFIG-01')
    expect(job.error?.message).toMatch(message)
    expect(job.result).toBeUndefined()
  }
  await expect(repackPdf(bytes,1)).rejects.toMatchObject({code:'E-CONFIG-01'})
  await expect(assertCompressionSource(bytes,1)).rejects.toMatchObject({code:'E-CONFIG-01'})
  expect(bytes).toEqual(before)
}
describe('central pre-mutation safety for public PDF writers',()=>{
  it('refuses a valid forward indirect length with a literal endstream comment before changing source content',async()=>{
    const bytes=fixture('text')
    expect((await inspect(bytes)).text).toBe('FIRST SECOND')
    await assertNoCopies(bytes,/cannot be safely rewritten/)
  })
  it('also refuses visual-only loss that leaves text and geometry identical',async()=>{
    const bytes=fixture('visual'), read=await inspect(bytes)
    expect(read.text).toBe('FIRST')
    // A filled rectangle is present in the independent source operator list.
    const { OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    expect(read.operators).toContain(OPS.constructPath)
    await assertNoCopies(bytes,/cannot be safely rewritten/)
  })
  it('refuses indirect stream loss in a standard editable form before touching its body or fields',async()=>{
    const bytes=fixture('form'), before=bytes.slice()
    expect((await inspect(bytes)).text).toBe('FIRST SECOND')
    await expect(fillAcroForm({bytes,displayName:'synthetic-form.pdf'},[{name:'name',kind:'text',value:'Changed'}])).rejects.toMatchObject({code:'E-CONFIG-01',message:expect.stringContaining('cannot be safely rewritten')})
    expect(bytes).toEqual(before)
  })
  for (const kind of ['sig','sigref'] as const) {
    it('refuses a signature field without SigFlags, including indirect FT: '+kind,async()=>{
      const bytes=fixture(kind), read=await inspect(bytes)
      expect(read.signature.IsSignaturesPresent).toBe(false)
      expect(read.entries).toBeNull()
      await assertNoCopies(bytes,/digital signature indicator/)
      await expect(fillAcroForm({bytes,displayName:'synthetic-sig.pdf'},[{name:'name',kind:'text',value:'Changed'}])).rejects.toMatchObject({code:'E-CONFIG-01'})
    })
  }
  it('refuses ambiguous chains of indirect reference objects',async()=>{
    const bytes=fixture('sigchain'), before=bytes.slice()
    await expect(loadWritable(bytes)).rejects.toMatchObject({code:'E-CONFIG-01',message:expect.stringContaining('cannot be safely rewritten')})
    await expect(repackPdf(bytes,1)).rejects.toMatchObject({code:'E-CONFIG-01'})
    await expect(assertCompressionSource(bytes,1)).rejects.toMatchObject({code:'E-CONFIG-01'})
    expect(bytes).toEqual(before)
  })
  it('refuses an orphan parsed signature dictionary even without an AcroForm or PDF.js indicator',async()=>{
    const pdf=await PDFDocument.create()
    pdf.addPage([300,220])
    pdf.context.register(pdf.context.obj({Type:'Sig',ByteRange:[0,1,2,3],Contents:PDFHexString.of('3000')}))
    const bytes=await pdf.save({useObjectStreams:false,updateFieldAppearances:false})
    const read=await inspect(bytes)
    expect(read.signature.IsSignaturesPresent).toBe(false)
    expect(read.entries).toBeNull()
    await assertNoCopies(bytes,/digital signature indicator/)
  })
  for (const kind of ['valid-direct','valid-indirect'] as const) {
    it('keeps safe '+kind+' lengths usable and independently preserves text',async()=>{
      const bytes=fixture(kind), before=bytes.slice()
      expect((await inspect(bytes)).text).toBe('FIRST SECOND')
      const job=startExtract({file:{bytes,displayName:'safe.pdf'},pagesExpr:'1'})
      await job.completion
      expect(job.state).toBe('done')
      expect(job.result?.verified).toBe(true)
      expect((await inspect(job.result!.bytes)).text).toBe('FIRST SECOND')
      expect(bytes).toEqual(before)
    })
  }
})
