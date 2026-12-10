import { writeFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { decodeEmbeddedFlatePng, FLATE_PNG_LIMITS } from '../engines/embeddedFlatePng'

const sample = [244, 4, 33, 5, 230, 41, 12, 52, 251, 243, 206, 11]
async function fixture(values: number[], options: Record<string, unknown> = {}, roundTrip = false) {
  const doc = await PDFDocument.create()
  const stream = doc.context.flateStream(Uint8Array.from(values), {
    Type: 'XObject', Subtype: 'Image', ColorSpace: 'DeviceRGB', Width: 2, Height: 2,
    BitsPerComponent: 8, ...options,
  })
  if ('Filter' in options) stream.dict.set(PDFName.of('Filter'), doc.context.obj(['FlateDecode']))
  if (!roundTrip) return stream
  doc.addPage([180, 90]).node.newXObject('Sample', doc.context.register(stream))
  const parsed = await PDFDocument.load(await doc.save())
  const objects = parsed.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict)
  const decoded = objects.lookup(objects.keys()[0])
  if (!(decoded instanceof PDFRawStream)) throw new Error('Expected a raw image stream in the reloaded fixture')
  return decoded
}

describe('isolated embedded Flate to PNG feasibility', () => {
  it.each([
    { color: 'DeviceRGB', type: 2, values: sample, stride: 6 },
    { color: 'DeviceGray', type: 0, values: [0, 47, 143, 251], stride: 2 },
  ])('preserves $color samples in PNG row order', async ({ color, type, values, stride }) => {
    const result = await decodeEmbeddedFlatePng(await fixture(values, { ColorSpace: color }, true))
    expect(result.kind).toBe('png')
    if (result.kind !== 'png') return
    const { bytes } = result
    const view = new DataView(bytes.buffer)
    expect([...bytes.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    expect([view.getUint32(16), view.getUint32(20), bytes[24], bytes[25]]).toEqual([2, 2, 8, type])
    expect(Buffer.from(bytes.slice(37, 41)).toString()).toBe('IDAT')
    expect([...inflateSync(bytes.slice(41, 41 + view.getUint32(33)))]).toEqual(
      [0, ...values.slice(0, stride), 0, ...values.slice(stride)])
    if (process.env.PDF_FLATE_RECEIPT_DIR) writeFileSync(`${process.env.PDF_FLATE_RECEIPT_DIR}/${color}.png`, bytes)
  })
  it.each([
    { SMask: 'None' }, { Mask: [0, 1] }, { ImageMask: true }, { Decode: [1, 0] },
    { DecodeParms: { Predictor: 12 } }, { ColorSpace: 'DeviceCMYK' }, { ColorSpace: ['Indexed'] },
    { Filter: ['FlateDecode'] }, { BitsPerComponent: 4 }, { F: 'external' },
  ])('does not silently reinterpret %o', async options => {
    expect(await decodeEmbeddedFlatePng(await fixture(sample, options))).toEqual({ kind: 'unsupported' })
  })
  it.each([[sample.slice(1)], [[...sample, 0]]])('rejects mismatched sample lengths', async (values) => {
    expect(await decodeEmbeddedFlatePng(await fixture(values))).toEqual({ kind: 'invalid' })
  })
  it('rejects an oversized declared image before decoding', async () => {
    expect(await decodeEmbeddedFlatePng(await fixture(sample, { Width: FLATE_PNG_LIMITS.pixels + 1, Height: 1 })))
      .toEqual({ kind: 'over-limit' })
  })
  it('honors an already aborted job', async () => {
    await expect(decodeEmbeddedFlatePng(await fixture(sample), AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
  })
})
