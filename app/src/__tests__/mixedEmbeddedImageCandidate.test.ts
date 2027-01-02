import { readFileSync, writeFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js'
import { PDFDocument, drawObject, popGraphicsState, pushGraphicsState, scale, translate } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { buildMixedEmbeddedImageCandidate } from '../engines/mixedEmbeddedImageCandidate'
import { probeEmbeddedJpegs } from '../engines/embeddedJpeg'

const JPEG = Uint8Array.from(readFileSync('e2e/images-engine/corners.jpg'))
const RGB = [244, 4, 33, 5, 230, 41, 12, 52, 251, 243, 206, 11]
const GRAY = [0, 47, 143, 251]
const path = process.env.PDF_FLATE_RECEIPT_DIR
function flate(doc: PDFDocument, values: number[], options: Record<string, unknown> = {}) {
  return doc.context.register(doc.context.flateStream(Uint8Array.from(values), {
    Type: 'XObject', Subtype: 'Image', ColorSpace: 'DeviceRGB',
    Width: 2, Height: 2, BitsPerComponent: 8, ...options,
  }))
}
async function fixture() {
  const doc = await PDFDocument.create()
  const page = doc.addPage([180, 90])
  const rgb = flate(doc, RGB), gray = flate(doc, GRAY, { ColorSpace: 'DeviceGray' })
  page.node.newXObject('FirstRGB', rgb)
  const jpeg = await doc.embedJpg(JPEG)
  page.drawImage(jpeg, { x: 10, y: 10, width: 80, height: 40 })
  page.node.newXObject('DoNotExport', flate(doc, RGB, { Decode: [1, 0] }))
  const next = doc.addPage([180, 90])
  next.node.newXObject('RepeatedRGB', rgb)
  next.drawImage(jpeg, { x: 10, y: 10, width: 80, height: 40 })
  next.node.newXObject('Grayscale', gray)
  next.node.newXObject('IndependentRGB', flate(doc, RGB))
  const bytes = await doc.save()
  return { displayName: 'Mixed samples.pdf', bytes }
}
function samples(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  expect(Buffer.from(bytes.slice(37, 41)).toString()).toBe('IDAT')
  return [...inflateSync(bytes.slice(41, 41 + view.getUint32(33)))]
}
describe('isolated combined embedded-image scanner and ZIP', () => {
  it('walks both codecs once in stable encounter order and enforces the final ZIP budget', async () => {
    const input = await fixture()
    const result = await buildMixedEmbeddedImageCandidate(input)
    if (result.kind !== 'complete') throw new Error('Expected the mixed archive')
    expect(result.diagnostics).toEqual({ imageObjects: 5, skippedJpeg: {}, skippedFlate: { unsupported: 1 } })
    const names = ['Mixed_samples-001.png', 'Mixed_samples-002.jpg', 'Mixed_samples-004.png', 'Mixed_samples-005.png']
    expect(result.images.map(image => image.name)).toEqual(names)
    expect(result.blob.size).toBeGreaterThan(result.images.reduce((n, image) => n + image.bytes.length, 0))
    expect(await buildMixedEmbeddedImageCandidate(input, { maxArchiveBytes: result.blob.size - 1 }))
      .toEqual({ kind: 'over-limit' })
    const exact = await buildMixedEmbeddedImageCandidate(input, { maxArchiveBytes: result.blob.size })
    if (exact.kind !== 'complete') throw new Error('Expected recovery at exact ZIP size')
    const bytes = new Uint8Array(await exact.blob.arrayBuffer())
    expect(bytes).toEqual(new Uint8Array(await result.blob.arrayBuffer()))
    if (path) {
      writeFileSync(`${path}/combined-source.pdf`, input.bytes)
      writeFileSync(`${path}/combined-images.zip`, bytes)
    }
    const reader = new ZipReader(new Uint8ArrayReader(bytes))
    try {
      const entries = await reader.getEntries()
      expect(entries.map(entry => entry.filename)).toEqual(names)
      for (const [i, entry] of entries.entries()) {
        if (entry.directory || !entry.getData) throw new Error('Expected a stored image')
        expect(entry.compressionMethod).toBe(0)
        const reopened = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true, useWebWorkers: false })
        if (i === 1) expect(reopened).toEqual(JPEG)
        else expect(samples(reopened)).toEqual(i === 2 ? [0, 0, 47, 0, 143, 251] :
          [0, ...RGB.slice(0, 6), 0, ...RGB.slice(6)])
      }
    } finally { await reader.close() }
    const unchanged = await probeEmbeddedJpegs(input)
    expect(unchanged.images.map(image => image.name)).toEqual(['Mixed_samples-002.jpg'])
    expect(unchanged.images[0].bytes).toEqual(JPEG)
    expect(unchanged.skipped).toEqual({ filter: 4 })
  })

  it('skips real alpha and CMYK streams without flattening or recoloring; keeps original JPEG and plain RGB PNG', async () => {
    const doc = await PDFDocument.create(), page = doc.addPage([180, 90])
    const alpha = flate(doc, [0, 85, 170, 255], { ColorSpace: 'DeviceGray' })
    const opaque = flate(doc, RGB), masked = flate(doc, RGB, { SMask: alpha })
    const cmyk = flate(doc, [0,255,255,0,255,0,255,0,255,255,0,0,0,0,0,127], { ColorSpace: 'DeviceCMYK' })
    for (const [i, ref] of [masked, cmyk, opaque].entries()) {
      const key = page.node.newXObject('Sample', ref)
      page.pushOperators(pushGraphicsState(), translate(10 + 25*i, 10), scale(18,30), drawObject(key), popGraphicsState())
    }
    page.drawImage(await doc.embedJpg(JPEG), { x: 90, y: 10, width: 80, height: 40 })
    const input = { displayName: 'Alpha refusal.pdf', bytes: await doc.save() }
    const result = await buildMixedEmbeddedImageCandidate(input)
    if (result.kind !== 'complete') throw new Error('Expected supported subset archive')
    expect(result.diagnostics).toEqual({ imageObjects: 4, skippedJpeg: {}, skippedFlate: { unsupported: 2 } })
    expect(result.images.map(image => image.name)).toEqual(['Alpha_refusal-003.png','Alpha_refusal-004.jpg'])
    expect(samples(result.images[0].bytes)).toEqual([0,...RGB.slice(0,6),0,...RGB.slice(6)])
    expect(result.images[1].bytes).toEqual(JPEG)
    expect(await buildMixedEmbeddedImageCandidate(input,{maxArchiveBytes: JPEG.length-1})).toEqual({ kind: 'over-limit' })
    expect(await buildMixedEmbeddedImageCandidate(input,{maxArchiveBytes: JPEG.length})).toEqual({ kind: 'over-limit' })
    if (path) { writeFileSync(`${path}/alpha-refusal-source.pdf`,input.bytes); writeFileSync(`${path}/alpha-refusal-images.zip`,new Uint8Array(await result.blob.arrayBuffer())) }
  })

  it('charges every unique attempted image, including a skipped one, against one encoded-input ceiling', async () => {
    const input = await fixture()
    let encoded = 0
    await probeEmbeddedJpegs(input, undefined, { onImageObject(object) { encoded += object.getContents().length; return true } })
    const exact = await buildMixedEmbeddedImageCandidate(input, { maxInputBytes: encoded })
    expect(exact.kind).toBe('complete')
    expect(await buildMixedEmbeddedImageCandidate(input, { maxInputBytes: encoded - 1 })).toEqual({ kind: 'over-limit' })
    await expect(buildMixedEmbeddedImageCandidate(input, { maxInputBytes: 16 * 1024 * 1024 + 1 })).rejects.toThrow(RangeError)
  })

  it('fails closed on Flate budget exhaustion, even after reaching a valid JPEG', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([180, 90])
    page.drawImage(await doc.embedJpg(JPEG), { x: 10, y: 10, width: 80, height: 40 })
    page.node.newXObject('OverLimit', flate(doc, RGB, { Width: 2001, Height: 1000 }))
    expect(await buildMixedEmbeddedImageCandidate({ displayName: 'synthetic.pdf', bytes: await doc.save() }))
      .toEqual({ kind: 'over-limit' })
  })

  it('limits unique candidate objects, rather than returning a partial archive', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([180, 90])
    for (let i = 0; i < 65; i++) page.node.newXObject('RGB', flate(doc, RGB))
    expect(await buildMixedEmbeddedImageCandidate({ displayName: 'synthetic.pdf', bytes: await doc.save() }))
      .toEqual({ kind: 'over-limit' })
  })

  it('never sends a ZIP for an empty or cancelled task', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([180, 90])
    expect(await buildMixedEmbeddedImageCandidate({ displayName: 'synthetic.pdf', bytes: await doc.save() }))
      .toEqual({ kind: 'empty', diagnostics: { imageObjects: 0, skippedJpeg: {}, skippedFlate: {} } })
    const controller = new AbortController()
    const input = await fixture()
    const running = buildMixedEmbeddedImageCandidate(input, { signal: controller.signal })
    controller.abort()
    await expect(running).rejects.toMatchObject({ name: 'AbortError' })
  })
})
