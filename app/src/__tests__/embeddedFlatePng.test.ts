import { readFileSync, writeFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { describe, expect, it, vi } from 'vitest'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js'
import { probeEmbeddedJpegs } from '../engines/embeddedJpeg'
import { buildZip, verifyOutput, zipEntryName } from '../outputs/verify'
import { decodeEmbeddedFlatePng, FLATE_PNG_BATCH_LIMITS, FLATE_PNG_LIMITS, probeEmbeddedFlateBatch } from '../engines/embeddedFlatePng'

const sample = [244, 4, 33, 5, 230, 41, 12, 52, 251, 243, 206, 11]
async function fixture(values: number[], options: Record<string, unknown> = {}, roundTrip = false) {
  const doc = await PDFDocument.create()
  const stream = doc.context.flateStream(Uint8Array.from(values), {
    Type: 'XObject', Subtype: 'Image', ColorSpace: 'DeviceRGB', Width: 2, Height: 2,
    BitsPerComponent: 8, ...options,
  })
  stream.updateDict() // direct fixture streams need the same length declaration as serialized PDFs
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
    { Filter: ['FlateDecode'] }, { BitsPerComponent: 4 }, { F: 'external' }, { Type: 'Other' },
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
  it('refuses a declared length mismatch or missing length before decoding', async () => {
    const stream = await fixture(sample)
    stream.dict.delete(PDFName.of('Length'))
    expect(await decodeEmbeddedFlatePng(stream)).toEqual({ kind: 'invalid' })
    stream.dict.set(PDFName.of('Length'), stream.dict.context.obj(stream.getContentsSize() + 1))
    expect(await decodeEmbeddedFlatePng(stream)).toEqual({ kind: 'invalid' })
  })
  it('rejects a browser-unfriendly narrow but extremely tall image', async () => {
    expect(await decodeEmbeddedFlatePng(await fixture(sample, { Width: 1, Height: FLATE_PNG_LIMITS.dimension + 1 }))).toEqual({ kind: 'over-limit' })
  })
  it('reports an unavailable deflate codec without returning a partial PNG', async () => {
    const stream = await fixture(sample)
    vi.stubGlobal('DecompressionStream', class { constructor() { throw new Error('Unsupported codec') } })
    try { expect(await decodeEmbeddedFlatePng(stream)).toEqual({ kind: 'unavailable' }) }
    finally { vi.unstubAllGlobals() }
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
  it('honors a narrower combined-archive payload retention budget', async () => {
    const valid = await fixture(sample)
    const reference = await decodeEmbeddedFlatePng(valid)
    if (reference.kind !== 'png') throw new Error('Expected PNG')
    expect(await probeEmbeddedFlateBatch([valid], undefined, reference.bytes.length)).toMatchObject({ kind: 'complete' })
    expect(await probeEmbeddedFlateBatch([valid], undefined, reference.bytes.length - 1)).toEqual({ kind: 'over-limit' })
    expect(await probeEmbeddedFlateBatch([valid], undefined, 0)).toEqual({ kind: 'over-limit' })
  })
  it('propagates cancellation and never returns a partial batch', async () => {
    const valid = await fixture(sample)
    const controller = new AbortController()
    const active = probeEmbeddedFlateBatch([valid], controller.signal)
    controller.abort()
    await expect(active).rejects.toMatchObject({ name: 'AbortError' })
  })
})

it('reopens one mixed synthetic ZIP with original JPEG bytes and decoded PNG samples', async () => {
  const name = 'Mixed samples.pdf'
  const original = Uint8Array.from(readFileSync('e2e/images-engine/corners.jpg'))
  const doc = await PDFDocument.create()
  const page = doc.addPage([180, 90])
  page.drawImage(await doc.embedJpg(original), { x: 10, y: 10, width: 80, height: 40 })
  const raw = doc.context.flateStream(Uint8Array.from(sample), {
    Type: 'XObject', Subtype: 'Image', ColorSpace: 'DeviceRGB', Width: 2, Height: 2, BitsPerComponent: 8,
  })
  page.node.newXObject('Sample', doc.context.register(raw))
  const bytes = await doc.save()
  const jpeg = await probeEmbeddedJpegs({ displayName: name, bytes })
  expect(jpeg.skipped).toEqual({ filter: 1 })
  expect(jpeg.images.map(image => image.name)).toEqual(['Mixed_samples-001.jpg'])
  expect(jpeg.images[0].bytes).toEqual(original)

  const parsed = await PDFDocument.load(bytes)
  const resources = parsed.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict)
  const flate = resources.keys().map(key => resources.lookup(key)).find(object =>
    object instanceof PDFRawStream &&
    object.dict.lookup(PDFName.of('Filter'))?.toString() === '/FlateDecode')
  if (!(flate instanceof PDFRawStream)) throw new Error('Expected the serialized RGB image resource')
  const png = await probeEmbeddedFlateBatch([flate])
  if (png.kind !== 'complete' || png.images.length !== 1) throw new Error('Expected one decoded PNG resource')
  const pngOutput = await verifyOutput({
    bytes: png.images[0].bytes, mimeType: 'image/png', name: zipEntryName(name, 2, 300, 'png'),
  })
  const expected = [jpeg.images[0], pngOutput]
  const zipped = await buildZip(expected)
  const reader = new ZipReader(new Uint8ArrayReader(zipped))
  try {
    const entries = await reader.getEntries()
    expect(entries.map(entry => entry.filename)).toEqual(['Mixed_samples-001.jpg', 'Mixed_samples-002.png'])
    for (const [index, entry] of entries.entries()) {
      if (entry.directory || !entry.getData) throw new Error('Expected a stored file entry')
      expect(entry.compressionMethod).toBe(0)
      const reopened = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true, useWebWorkers: false })
      expect(reopened).toEqual(expected[index].bytes)
    }
  } finally { await reader.close() }
  if (process.env.PDF_FLATE_RECEIPT_DIR) writeFileSync(`${process.env.PDF_FLATE_RECEIPT_DIR}/mixed-images.zip`, zipped)
})
