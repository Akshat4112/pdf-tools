import { readFile } from 'node:fs/promises'
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, degrees, rgb } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { openDocument } from '../engines/pdfjs'
import { startDocumentInfo } from '../tools/documentInfoFlow'
import { explicitSignatureFixture,indirectStreamLengthFixture } from './rewriteSafetyFixtures'
import { canEditViewerPreferences, OPENING_ZOOM, PAGE_LAYOUTS, PAGE_MODES, startDocumentViewerPreferences, type ViewerPreferencesInput } from '../tools/documentViewerPreferencesFlow'

const N = PDFName.of
async function fixture() {
  const pdf = await PDFDocument.create()
  const first = pdf.addPage([320,480]), second = pdf.addPage([480,320])
  first.drawText('First page – retained',{x:20,y:200,size:13}); second.drawText('Second page – retained',{x:20,y:150,size:13})
  first.drawRectangle({x:10,y:15,width:40,height:60,color:rgb(0.9,0.2,0.1)})
  first.setCropBox(2, 4, 310, 460); second.setRotation(degrees(90))
  pdf.setTitle('Unchanged metadata')
  pdf.setModificationDate(new Date('2024-02-03T10:20:30Z'))
  const text = pdf.getForm().createTextField('retainedField'); text.setText('Keep value'); text.addToPage(second,{x:20,y:20,width:90,height:15})
  await pdf.attach(new TextEncoder().encode('retained file'), 'fixture.txt', { mimeType:'text/plain' })
  pdf.catalog.set(N('Metadata'), pdf.context.register(pdf.context.stream('<xmp>retained metadata</xmp>',{Type:'Metadata',Subtype:'XML'})))
  pdf.catalog.set(N('PageLayout'), N('OneColumn')); pdf.catalog.set(N('PageMode'), N('UseOutlines'))
  pdf.catalog.set(N('OpenAction'), pdf.context.obj([first.ref,N('Fit')]))
  return pdf.save()
}
async function edit(bytes: Uint8Array, options: Omit<ViewerPreferencesInput, 'file'>) {
  const job = startDocumentViewerPreferences({ file: { displayName:'Synthetic.Report.pdf', bytes }, ...options }); await job.completion; return job
}
async function parsed(bytes: Uint8Array) { return PDFDocument.load(bytes, {updateMetadata:false}) }
async function textPages(bytes: Uint8Array) {
  const doc = await openDocument(bytes, {strict:true,quiet:true})
  try { const values = []; for (let i=1;i<=doc.numPages;i++) { const p=await doc.getPage(i); try { values.push((await p.getTextContent()).items.map(item => item.str)) } finally { p.cleanup() } } return values }
  finally { await doc.destroy() }
}

describe('Document viewer preferences', () => {
  it('saves explicit opening settings in a separately named copy and leaves original bytes/content, form, attachment and metadata intact', async () => {
    const source = await fixture(), original = source.slice()
    const job = await edit(source, { opening:{page:2,zoom:'125'},layout:'TwoPageRight',pane:'UseThumbs' })
    expect(job.error).toBeUndefined()
    expect(job.result).toMatchObject({name:'Synthetic.Report-viewer-preferences.pdf',verified:true,expectedPages:2})
    expect(source).toEqual(original)
    const old = await parsed(source), out = await parsed(job.result!.bytes)
    const dest = out.catalog.lookup(N('OpenAction'),PDFArray)
    expect(dest.get(0)?.toString()).toBe(out.getPage(1).ref.toString())
    expect(dest.get(1)).toBe(N('XYZ')); expect(dest.get(4)).toBeInstanceOf(PDFNumber)
    expect((dest.get(4) as PDFNumber).asNumber()).toBe(1.25)
    expect(out.catalog.get(N('PageLayout'))).toBe(N('TwoPageRight')); expect(out.catalog.get(N('PageMode'))).toBe(N('UseThumbs'))
    const sourceText = await textPages(source)
    expect(sourceText[0].join(' ')).toContain('First page – retained')
    expect(sourceText[1].join(' ')).toContain('Second page – retained')
    expect(await textPages(job.result!.bytes)).toEqual(sourceText)
    expect(out.getPages().map(p=>p.getCropBox())).toEqual(old.getPages().map(p=>p.getCropBox()))
    expect(out.getPages().map(p=>p.getRotation())).toEqual(old.getPages().map(p=>p.getRotation()))
    expect(out.getTitle()).toBe(old.getTitle()); expect(out.getModificationDate()).toEqual(old.getModificationDate())
    expect(out.getForm().getTextField('retainedField').getText()).toBe('Keep value')
    const meta = out.catalog.lookup(N('Metadata')) as PDFRawStream
    expect(meta.getContents()).toEqual((old.catalog.lookup(N('Metadata')) as PDFRawStream).getContents())
    expect(out.catalog.lookup(N('Names'),PDFDict).toString()).toBe(old.catalog.lookup(N('Names'),PDFDict).toString())
  })
  it('supports every enumerated layout, pane and zoom without changing unrelated hints', async () => {
    const input = await fixture()
    for (const [i, [zoom]] of OPENING_ZOOM.entries()) {
      const layout = PAGE_LAYOUTS[i][0], pane = PAGE_MODES[i % PAGE_MODES.length][0]
      const job = await edit(input, {opening:{page:2,zoom},layout,pane})
      expect(job.error, `failed ${zoom}/${layout}/${pane}`).toBeUndefined(); expect(job.result?.verified).toBe(true)
    }
    const job = await edit(input, {pane:'UseNone'})
    expect(job.result?.verified).toBe(true)
    const old = await parsed(input), output = await parsed(job.result!.bytes)
    expect(output.catalog.get(N('OpenAction'))?.toString()).toBe(old.catalog.get(N('OpenAction'))?.toString())
    expect(output.catalog.get(N('PageLayout'))).toBe(N('OneColumn'))
    expect(output.catalog.get(N('PageMode'))).toBe(N('UseNone'))
  })
  it('adds settings to a PDF with no opening preferences', async () => {
    const source = await PDFDocument.create(); source.addPage()
    const job = await edit(await source.save({useObjectStreams:false}), {opening:{page:1,zoom:'FitH'}})
    expect(job.error).toBeUndefined(); expect(job.result?.verified).toBe(true)
    const output = await parsed(job.result!.bytes)
    expect(output.catalog.has(N('PageLayout'))).toBe(false); expect(output.catalog.has(N('PageMode'))).toBe(false)
  })
  it('rejects invalid pages, zoom, layout, pane and no-op request without output', async () => {
    const input = await fixture()
    for (const options of [{}, {opening:{page:0,zoom:'Fit'}}, {opening:{page:3,zoom:'Fit'}}, {opening:{page:1.5,zoom:'Fit'}}, {opening:{page:1,zoom:'Invalid'}}, {layout:'Unknown'}, {pane:'FullScreen'}]) {
      const result = await edit(input, options as Omit<ViewerPreferencesInput,'file'>)
      expect(result.error?.code).toBe('E-CONFIG-01'); expect(result.result).toBeUndefined()
    }
  })
  it('refuses to overwrite an action dictionary or invalid explicit destination', async () => {
    const source = await parsed(await fixture())
    for (const value of [source.context.obj({S:'JavaScript',JS:'(synthetic)'}),N('NamedDestination'),source.context.obj([source.getPage(0).ref,N('Unrecognized')])]) {
      source.catalog.set(N('OpenAction'),value)
      const result = await edit(await source.save(), {opening:{page:2,zoom:'Fit'}})
      expect(result.error?.code).toBe('E-CONFIG-01'); expect(result.result).toBeUndefined()
    }
  })
  it('refuses document permission/signature indicators and preserves no partial result on cancellation', async () => {
    const source = await parsed(await fixture()); source.catalog.set(N('Perms'),source.context.obj({}))
    const blocked = await edit(await source.save(), {layout:'SinglePage'})
    expect(blocked.error?.code).toBe('E-CONFIG-01'); expect(blocked.result).toBeUndefined()
    const job = startDocumentViewerPreferences({file:{displayName:'test.pdf',bytes:await fixture()},pane:'UseNone'}); job.cancel(); await job.completion
    expect(job.state).toBe('cancelled'); expect(job.result).toBeUndefined()
  })
  it('works on representative text, rotated, annotation and outline corpus fixtures', async () => {
    for (const name of ['F-001-plain-text-3p.pdf','F-004-rotated-pages.pdf','F-006-annotations.pdf','F-009-signed-marker.pdf','F-014-outline.pdf']) {
      const input = new Uint8Array(await readFile(`../fixtures/pdf/${name}`))
      const result = await edit(input,{opening:{page:1,zoom:'Fit'},layout:'OneColumn',pane:'UseOutlines'})
      expect(result.error, name).toBeUndefined(); expect(result.result?.verified, name).toBe(true)
    }
  })
  it('refuses locked and truncated corpus files and actual signature indicators (not visual stamps)', async () => {
    const source = await parsed(await fixture()), page=source.getPage(0)
    const value=source.context.register(source.context.obj({Type:'Sig',Filter:'Adobe.PPKLite',SubFilter:'adbe.pkcs7.detached',ByteRange:[0,10,20,10],Contents:PDFHexString.of('010203')}))
    const field=source.context.register(source.context.obj({Type:'Annot',Subtype:'Widget',FT:'Sig',T:PDFHexString.fromText('SyntheticSignature'),Rect:[0,0,0,0],V:value,P:page.ref}))
    page.node.set(N('Annots'),source.context.obj([field]))
    source.catalog.set(N('AcroForm'),source.context.obj({SigFlags:3,Fields:[field]}))
    const signed=await edit(await source.save({updateFieldAppearances:false}),{layout:'SinglePage'})
    expect(signed.error?.message).toContain('digital signature indicator'); expect(signed.result).toBeUndefined()
    for (const name of ['F-010-encrypted-aes256.pdf','F-011-malformed-truncated.pdf']) {
      const result = await edit(new Uint8Array(await readFile(`../fixtures/pdf/${name}`)),{layout:'SinglePage'})
      expect(result.state, name).toBe('failed'); expect(result.result, name).toBeUndefined()
    }
  })
  it('refuses explicit parsed signature dictionaries/widgets even when PDF.js does not report a cryptographic signature',async()=>{
    for(const input of [await explicitSignatureFixture(undefined,true),await explicitSignatureFixture(),await explicitSignatureFixture(0),await explicitSignatureFixture(3)]){const result=await edit(input,{layout:'SinglePage'});expect(result.result).toBeUndefined();expect(result.error?.message).toContain('digital signature indicator')}
  })
  it('refuses a valid indirect stream Length whose PDF-lib fallback truncates at an endstream comment',async()=>{
    const source=indirectStreamLengthFixture(),text=await textPages(source);expect(text[0].join(' ')).toContain('First');expect(text[0].join(' ')).toContain('Second')
    const result=await edit(source,{layout:'SinglePage'});expect(result.result).toBeUndefined();expect(result.error?.message).toContain('cannot be safely rewritten')
  })
  it('gates the editor using the inspection report and unknown signature/encryption state', async () => {
    const job = startDocumentInfo({file:{displayName:'test.pdf',bytes:await fixture()}}); await job.completion
    expect(job.result).toBeTruthy(); const info=job.result!
    expect(canEditViewerPreferences(info)).toBe(true)
    expect(canEditViewerPreferences({...info,signatureEntries:1})).toBe(false)
    expect(canEditViewerPreferences({...info,signatureFlag:undefined})).toBe(false)
    expect(canEditViewerPreferences({...info,encryption:'encrypted'})).toBe(false)
    expect(canEditViewerPreferences({...info,locked:true})).toBe(false)
  })
})
