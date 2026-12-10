import { writeFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { decodeEmbeddedFlatePng, FLATE_PNG_BATCH_LIMITS, FLATE_PNG_LIMITS, probeEmbeddedFlateBatch } from '../engines/embeddedFlatePng'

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


describe('isolated Flate PNG batch limits', () => {
  it('deduplicates identity, not bytes, and keeps stable candidate positions', async () => {
    const first = await fixture(sample)
    const unsupported = await fixture(sample, { Decode: [1, 0] })
    const last = await fixture(sample)
    const result = await probeEmbeddedFlateBatch([first, unsupported, first, last])
    expect(result.kind).toBe('complete')
    if (result.kind !== 'complete') return
    expect(result.images.map(image => image.candidateIndex)).toEqual([1, 4])
    expect(result.images[0].bytes).toEqual(result.images[1].bytes)
    expect(result.skipped).toEqual({ unsupported: 1 })
  })
  it('refuses too many candidates before any decoding', async () => {
    const valid = await fixture(sample)
    expect(await probeEmbeddedFlateBatch(Array(FLATE_PNG_BATCH_LIMITS.candidates + 1).fill(valid)))
      .toEqual({ kind: 'over-limit' })
  })
  it('charges attempted rows before decoding, and returns no partial results over budget', async () => {
    const valid = await fixture(sample)
    // Each synthetic stub is deliberately incomplete, so no large output is read.
    const short = await Promise.all(Array.from({ length: 3 }, () =>
      fixture([0, 0, 0], { Width: 2000, Height: 1000 })))
    expect(await probeEmbeddedFlateBatch([valid, ...short.slice(0, 2)]))
      .toMatchObject({ kind: 'complete', skipped: { invalid: 2 } })
    expect(await probeEmbeddedFlateBatch([valid, ...short])).toEqual({ kind: 'over-limit' })
  })
  it('propagates cancellation and never returns a partial batch', async () => {
    const valid = await fixture(sample)
    const controller = new AbortController()
    const active = probeEmbeddedFlateBatch([valid], controller.signal)
    controller.abort()
    await expect(active).rejects.toMatchObject({ name: 'AbortError' })
  })
})
