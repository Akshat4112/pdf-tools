import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PDFDocument, PDFName, PDFRawStream, StandardFonts } from 'pdf-lib'
import { probeEmbeddedJpegs } from '../engines/embeddedJpeg'
import { readImageMetadata } from '../engines/imageMetadata'
import { png } from './imageFixtures'

const rgb = new Uint8Array(readFileSync('e2e/images-engine/corners.jpg'))
const gray = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAACAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==', 'base64'))
// Synthetic 2 × 2 single-color CMYK JPEG. Generated from a solid swatch, not a real file.
const cmyk = Uint8Array.from(Buffer.from('/9j/7gAOQWRvYmUAZAAAAAAC/9sAQwADAgICAgIDAgICAwMDAwQGBAQEBAQIBgYFBgkICgoJCAkJCgwPDAoLDgsJCQ0RDQ4PEBAREAoMEhMSEBMPEBAQ/9sAQwEDAwMEAwQIBAQIEAsJCxAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ/8AAFAgAAgACBAERAAIRAQMRAQQRAP/EABUAAQEAAAAAAAAAAAAAAAAAAAcJ/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/EABQBAQAAAAAAAAAAAAAAAAAAAAj/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADgQBAAIRAxEEAAA/AD84w6VTf//Z', 'base64'))

describe('PT-ADV-016 original embedded JPEG feasibility', () => {
  it('extracts the original byte stream once despite repeated draws, cross-page use and a form', async () => {
    const pdf = await PDFDocument.create()
    const pageA = pdf.addPage([420, 600])
    const pageB = pdf.addPage([300, 400])
    const img = await pdf.embedJpg(rgb)
    const font = await pdf.embedFont(StandardFonts.Helvetica)
    pageA.drawText('Synthetic text outside embedded image', { font, x: 10, y: 24 })
    pageA.drawImage(img, { x: 5, y: 40, width: 41, height: 41 })
    pageA.drawImage(img, { x: 20, y: 48, width: 8, height: 8 })
    pageB.drawImage(img, { x: 30, y: 20, width: 70, height: 70 })
    const embeddedPage = await pdf.embedPage(pageA)
    pdf.addPage([480, 490]).drawPage(embeddedPage, { x: 10, y: 12 })
    const bytes = await pdf.save(), baseline = Uint8Array.from(bytes)
    const result = await probeEmbeddedJpegs({ displayName: 'Résumé.報告.pdf', bytes })
    expect(result.skipped).toEqual({})
    expect(result.imageObjects).toBe(1)
    expect(result.images).toHaveLength(1)
    expect(result.images[0]).toMatchObject({
      name: 'Résumé.報告-001.jpg', mimeType: 'image/jpeg', width: 80, height: 40, firstResourcePage: 1,
    })
    expect(result.images[0].bytes).toEqual(rgb)
    expect(readImageMetadata(result.images[0].bytes)).toMatchObject({ kind: 'jpeg', width: 80, height: 40 })
    expect(bytes).toEqual(baseline)
    expect(result.images[0].bytes.buffer).not.toBe(bytes.buffer)
  })

  it('preserves a grayscale JPEG unmodified', async () => {
    const pdf = await PDFDocument.create()
    pdf.addPage().drawImage(await pdf.embedJpg(gray))
    const result = await probeEmbeddedJpegs({ displayName: 'gray.pdf', bytes: await pdf.save() })
    expect(result.skipped).toEqual({})
    expect(result.images).toHaveLength(1)
    expect(result.images[0]).toMatchObject({ width: 2, height: 2 })
    expect(result.images[0].bytes).toEqual(gray)
  })

  it('does not collapse distinct PDF objects that happen to contain the same bytes', async () => {
    const pdf = await PDFDocument.create()
    const page = pdf.addPage()
    page.drawImage(await pdf.embedJpg(rgb))
    page.drawImage(await pdf.embedJpg(rgb))
    const result = await probeEmbeddedJpegs({ displayName: 'source.pdf', bytes: await pdf.save() })
    expect(result.imageObjects).toBe(2)
    expect(result.images.map(x => x.name)).toEqual(['source-001.jpg', 'source-002.jpg'])
    for (const image of result.images) expect(image.bytes).toEqual(rgb)
  })

  it('reports masked, CMYK and losslessly filtered image objects; does not return substitutes', async () => {
    const pdf = await PDFDocument.create()
    const page = pdf.addPage()
    page.drawImage(await pdf.embedJpg(rgb))
    page.drawImage(await pdf.embedPng(png(16, 16, undefined, true)))
    page.drawImage(await pdf.embedJpg(cmyk))
    page.drawImage(await pdf.embedPng(png(16, 16)))
    const bytes = await pdf.save()
    const result = await probeEmbeddedJpegs({ displayName: 'formats.pdf', bytes })
    expect(result.imageObjects).toBe(4)
    expect(result.skipped).toEqual({ masked: 1, colorspace: 1, filter: 1 })
    expect(result.images.map(i => i.name)).toEqual(['formats-001.jpg'])
  })

  it('finds a nested form image even when no other direct page references it', async () => {
    const pdf = await PDFDocument.create()
    const jpeg = await pdf.embedJpg(rgb)
    const form = pdf.context.flateStream('/Photo Do', {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 80, 40], Resources: { XObject: { Photo: jpeg.ref } },
    })
    const page = pdf.addPage()
    page.node.setXObject(PDFName.of('EmbeddedForm'), pdf.context.register(form))
    const result = await probeEmbeddedJpegs({ displayName: 'form.pdf', bytes: await pdf.save() })
    expect(result.images).toHaveLength(1)
    expect(result.images[0].bytes).toEqual(rgb)
  })

  it('omits a direct JPEG when its PDF-level decode overrides the original RGB mapping', async () => {
    const pdf = await PDFDocument.create()
    const jpeg = await pdf.embedJpg(rgb)
    pdf.addPage().drawImage(jpeg)
    await pdf.flush()
    const stream = pdf.context.lookup(jpeg.ref)
    if (!(stream instanceof PDFRawStream)) throw new Error('Synthetic JPEG resource was not embedded')
    stream.dict.set(PDFName.of('Decode'), pdf.context.obj([1, 0, 1, 0, 1, 0]))
    const result = await probeEmbeddedJpegs({ displayName: 'decode.pdf', bytes: await pdf.save() })
    expect(result.images).toEqual([])
    expect(result.skipped).toEqual({ 'decode-override': 1 })
  })

  it('reports no extractable images for a page with only vector content', async () => {
    const pdf = await PDFDocument.create()
    pdf.addPage().drawRectangle({ x: 0, y: 0, width: 20, height: 20 })
    expect(await probeEmbeddedJpegs({ displayName: 'vector.pdf', bytes: await pdf.save() })).toEqual({ images: [], skipped: {}, imageObjects: 0 })
  })

  it('refuses an over-limit inventory instead of returning partial originals', async () => {
    const pdf = await PDFDocument.create()
    const page = pdf.addPage()
    for (let i = 0; i < 301; i++) page.drawImage(await pdf.embedJpg(gray), { x: 0, y: 0 })
    await expect(probeEmbeddedJpegs({ displayName: 'many.pdf', bytes: await pdf.save() })).rejects.toMatchObject({ code: 'E-PROC-02' })
  })

  it('respects cancellation before reading', async () => {
    await expect(probeEmbeddedJpegs({ displayName: 'vector.pdf', bytes: new Uint8Array() }, AbortSignal.abort())).rejects.toMatchObject({ name: 'CancelledError' })
  })
})
