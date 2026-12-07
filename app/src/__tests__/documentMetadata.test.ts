import { readFile } from 'node:fs/promises'
import { PDFDict, PDFDocument, PDFHexString, PDFName, degrees } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { startDocumentInfo } from '../tools/documentInfoFlow'
import { canEditDocumentMetadata, startDocumentMetadataEdit } from '../tools/documentMetadataFlow'

async function fixture(xmp?: string) {
  const pdf = await PDFDocument.create()
  pdf.addPage([320,480]); pdf.addPage([480,320])
  pdf.setTitle('Original title'); pdf.setAuthor('Original author'); pdf.setSubject('Synthetic subject')
  pdf.setModificationDate(new Date('2024-02-03T10:20:30Z'))
  if (xmp !== undefined) pdf.catalog.set(PDFName.of('Metadata'), pdf.context.register(pdf.context.stream(xmp, { Type:'Metadata', Subtype:'XML' })))
  return pdf.save()
}
const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">Separate XMP title</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta>'
async function edit(bytes: Uint8Array, title?: string, author?: string, removals: { removeTitle?: boolean; removeAuthor?: boolean } = {}) {
  const job = startDocumentMetadataEdit({ file: { bytes, displayName:'Report.2026.pdf' }, title, author, ...removals })
  await job.completion
  return job
}
describe('Document information title/author copy', () => {
  it('edits Unicode Info values and preserves original bytes and other visible metadata', async () => {
    const input = await fixture(), before = input.slice()
    const job = await edit(input, ' Re\u0301sumé – 報告 ', 'नई लेखिका')
    expect(job.error).toBeUndefined()
    expect(job.result).toMatchObject({name:'Report.2026-metadata.pdf', verified:true, expectedPages:2})
    expect(input).toEqual(before)
    const pdf = await PDFDocument.load(job.result!.bytes, { updateMetadata:false })
    expect(pdf.getTitle()).toBe('Résumé – 報告')
    expect(pdf.getAuthor()).toBe('नई लेखिका')
    expect(pdf.getSubject()).toBe('Synthetic subject')
    expect(pdf.getModificationDate()?.toISOString()).toBe('2024-02-03T10:20:30.000Z')
    expect(pdf.getPages().map(p => p.getSize())).toEqual([{width:320,height:480},{width:480,height:320}])
  })
  it('keeps a blank field unchanged and refuses to produce a copy if both fields are blank', async () => {
    const bytes = await fixture(), noop = await edit(bytes, '  ', '')
    expect(noop.error?.code).toBe('E-CONFIG-01'); expect(noop.result).toBeUndefined()
    const setAuthor = await edit(bytes, '', 'New author')
    expect(setAuthor.result?.verified).toBe(true)
    const pdf = await PDFDocument.load(setAuthor.result!.bytes, { updateMetadata:false })
    expect(pdf.getTitle()).toBe('Original title'); expect(pdf.getAuthor()).toBe('New author')
  })
  it('removes direct and indirect Unicode Info values and preserves unselected keys, dimensions and source bytes', async () => {
    const source = await PDFDocument.load(await fixture(), { updateMetadata: false })
    const info = source.context.lookup(source.context.trailerInfo.Info, PDFDict)
    const authorRef = source.context.register(PDFHexString.fromText('Unique indirect autoría 漢字'))
    info.set(PDFName.of('Title'), PDFHexString.fromText('Unique direct résumé 報告'))
    info.set(PDFName.of('Author'), authorRef)
    info.set(PDFName.of('InternalSynthetic'), PDFHexString.fromText('Unchanged custom Info field'))
    source.getPage(0).setCropBox(4, 8, 200, 320)
    source.getPage(0).setRotation(degrees(90))
    const bytes = await source.save(), before = bytes.slice()
    const result = await edit(bytes, undefined, undefined, { removeTitle:true, removeAuthor:true })
    expect(result.error).toBeUndefined()
    expect(result.result?.verified).toBe(true)
    const output = await PDFDocument.load(result.result!.bytes, { updateMetadata: false })
    const newInfo = output.context.lookup(output.context.trailerInfo.Info, PDFDict)
    expect(newInfo.get(PDFName.of('Title'), true)).toBeUndefined()
    expect(newInfo.get(PDFName.of('Author'), true)).toBeUndefined()
    expect(output.context.lookup(authorRef)).toBeUndefined()
    expect(newInfo.lookup(PDFName.of('InternalSynthetic'), PDFHexString).decodeText()).toBe('Unchanged custom Info field')
    expect(output.getSubject()).toBe('Synthetic subject')
    expect(output.getPage(0).getCropBox()).toEqual(source.getPage(0).getCropBox())
    expect(output.getPage(0).getRotation()).toEqual(source.getPage(0).getRotation())
    expect(bytes).toEqual(before)
  })
  it('keeps unselected values, can combine Remove and Set, and rejects conflicting requests', async () => {
    const bytes = await fixture()
    expect((await edit(bytes, 'New title', undefined, { removeTitle:true })).error?.code).toBe('E-CONFIG-01')
    for (const [title, expected] of [['', 'Original title'], ['Changed title', 'Changed title']]) {
      const job = await edit(bytes, title, ' ', { removeAuthor:true })
      expect(job.error).toBeUndefined()
      const output = await PDFDocument.load(job.result!.bytes, { updateMetadata: false })
      expect(output.getTitle()).toBe(expected)
      expect(output.getAuthor()).toBeUndefined()
    }
  })
  it('refuses a shared Info dictionary or retained reference, but removes a value shared only by selected fields', async () => {
    const source = await PDFDocument.load(await fixture(), { updateMetadata: false })
    const info = source.context.lookup(source.context.trailerInfo.Info, PDFDict)
    const ref = source.context.register(PDFHexString.fromText('Shared title and author'))
    info.set(PDFName.of('Title'), ref)
    info.set(PDFName.of('Author'), ref)
    let job = await edit(await source.save(), undefined, undefined, { removeTitle:true })
    expect(job.error?.message).toContain('shared or unsupported')
    expect(job.result).toBeUndefined()
    job = await edit(await source.save(), undefined, undefined, { removeTitle:true, removeAuthor:true })
    expect(job.result?.verified).toBe(true)
    const shared = PDFName.of('SyntheticAlias')
    for (const target of [ref, source.context.trailerInfo.Info!]) {
      const dict = source.context.obj({ Synthetic: [target] })
      source.catalog.set(shared, source.context.register(source.context.stream('other stream data', { Nested:dict })))
      // Put the shared value in a nested container in an otherwise unrelated stream dictionary.
      job = await edit(await source.save(), undefined, undefined, { removeTitle:true, removeAuthor:true })
      expect(job.error?.message).toContain('shared or unsupported')
      expect(job.result).toBeUndefined()
      source.context.delete(source.catalog.get(shared) as import('pdf-lib').PDFRef)
      source.catalog.delete(shared)
    }
  })
  it('refuses unreadable catalog XMP as well as readable XMP and locked PDF', async () => {
    for (const bytes of [await fixture(xmp), await fixture('not a metadata packet'), new Uint8Array(await readFile('../fixtures/pdf/F-010-encrypted-aes256.pdf'))]) {
      const job = await edit(bytes, 'New title')
      expect(job.state).toBe('failed'); expect(job.result).toBeUndefined()
    }
    const inspection = startDocumentInfo({file:{bytes:await fixture(xmp),displayName:'with-xmp.pdf'}})
    await inspection.completion
    expect(inspection.result).toBeDefined()
    expect(canEditDocumentMetadata(inspection.result!)).toBe(false)
  })
})
