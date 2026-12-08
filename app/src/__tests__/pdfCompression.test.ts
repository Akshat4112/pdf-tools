import { describe, expect, it } from 'vitest'
import { PDFDocument, PDFName, PDFNumber, PDFRawStream, StandardFonts } from 'pdf-lib'
import { unzlibSync } from 'fflate'
import { repackPdf } from '../engines/pdfCompression'
import { startCompression } from '../tools/compressFlow'

async function source() {
  const d = await PDFDocument.create()
  const p = d.addPage([180, 230])
  d.setTitle('Synthetic test title')
  p.drawText('Keep this content', { font: await d.embedFont(StandardFonts.Helvetica), x: 16, y: 120, size: 15 })
  const stream = new TextEncoder().encode('q Q\n'.repeat(10000))
  const ref = d.context.register(PDFRawStream.of(d.context.obj({ Length: stream.length }), stream))
  p.node.addContentStream(ref)
  const field = d.getForm().createTextField('test-field')
  field.addToPage(p, { x: 12, y: 30, width: 120, height: 24 })
  field.setText('Keep this value')
  return { bytes: await d.save({ useObjectStreams: false }), ref, stream }
}

describe('bounded PDF optimization', () => {
  it('retains the input, metadata and editable field; compresses the exact original content bytes', async () => {
    const { bytes, ref, stream } = await source()
    const original = bytes.slice()
    const result = await repackPdf(bytes, 1)
    expect(bytes).toEqual(original)
    expect(result.bytes?.length ?? Infinity).toBeLessThan(bytes.length / 2)
    expect(result.attemptedBytes).toBe(result.bytes?.length)
    const readback = await PDFDocument.load(result.bytes!)
    const object = readback.context.lookup(ref)
    expect(object).toBeInstanceOf(PDFRawStream)
    if (!(object instanceof PDFRawStream)) throw Error('missing content stream')
    expect(object.dict.get(PDFName.of('Filter'))?.toString()).toBe('/FlateDecode')
    expect(object.dict.get(PDFName.of('Length'))).toBeInstanceOf(PDFNumber)
    expect(unzlibSync(object.getContents())).toEqual(stream)
    expect(readback.getTitle()).toBe('Synthetic test title')
    expect(readback.getForm().getTextField('test-field').getText()).toBe('Keep this value')
    const second = await repackPdf(result.bytes!, 1)
    expect(second.bytes).toBeNull()
    expect(second.attemptedBytes).toBeGreaterThanOrEqual(result.bytes!.length)
  })

  it('refuses another revision instead of silently rewriting it', async () => {
    const { bytes } = await source(), marker = new TextEncoder().encode('\n%%EOF\n')
    await expect(repackPdf(Uint8Array.from([...bytes, ...marker]), 1)).rejects.toMatchObject({ code: 'E-CONFIG-01' })
  })

  it('refuses signature indicators even without a complete certificate', async () => {
    const { bytes } = await source()
    const d = await PDFDocument.load(bytes)
    const signature = d.context.register(d.context.obj({ Type: 'Sig', ByteRange: [0, 100, 200, 300] }))
    d.catalog.set(PDFName.of('Perms'), d.context.obj({ DocMDP: signature }))
    await expect(repackPdf(await d.save(), 1)).rejects.toMatchObject({ code: 'E-CONFIG-01' })
  })

  it('requires explicit consent before rendering image-only output', async () => {
    const { bytes } = await source()
    const job = startCompression({ file: { displayName: 'source.pdf', bytes }, options: { mode: 'raster', dpi: 96, quality: 0.65, acceptLoss: false } })
    await job.completion
    expect(job.state).toBe('failed')
    expect(job.error?.message).toContain('Confirm')
    expect(job.result).toBeUndefined()
  })
})
