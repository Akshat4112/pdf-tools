import { readFileSync, writeFileSync } from 'node:fs'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js'
import { describe, expect, it } from 'vitest'
import { buildEmbeddedImageArchive, EMBEDDED_IMAGE_ARCHIVE_LIMITS } from '../engines/embeddedImageArchive'

const jpeg = Uint8Array.from(readFileSync('e2e/images-engine/corners.jpg'))
const png = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8wqIo+IiDgcfk9+dz3AAgrwUdWbiJDQAAAABJRU5ErkJggg==', 'base64',
))
const inputs = [
  { name: 'Äußere-001.jpg', bytes: jpeg, mimeType: 'image/jpeg' },
  { name: 'Äußere-002.png', bytes: png, mimeType: 'image/png' },
]

describe('isolated mixed embedded-image ZIP budget', () => {
  it('accepts the exact complete ZIP size, refuses one byte less, and recovers', async () => {
    const first = await buildEmbeddedImageArchive(inputs)
    if (first.kind !== 'complete') throw new Error('Expected the reference archive')
    expect(first.blob.type).toBe('application/zip')
    expect(first.blob.size).toBeGreaterThan(jpeg.length + png.length)

    expect(await buildEmbeddedImageArchive(inputs, first.blob.size - 1)).toEqual({ kind: 'over-limit' })
    const exact = await buildEmbeddedImageArchive(inputs, first.blob.size)
    if (exact.kind !== 'complete') throw new Error('Expected the exact-limit archive')
    const bytes = new Uint8Array(await exact.blob.arrayBuffer())
    expect(bytes).toEqual(new Uint8Array(await first.blob.arrayBuffer()))
    if (process.env.PDF_FLATE_RECEIPT_DIR) writeFileSync(`${process.env.PDF_FLATE_RECEIPT_DIR}/capped-images.zip`, bytes)

    const reader = new ZipReader(new Uint8ArrayReader(bytes))
    try {
      const entries = await reader.getEntries()
      expect(entries.map(entry => entry.filename)).toEqual(inputs.map(entry => entry.name))
      for (const [index, entry] of entries.entries()) {
        if (entry.directory || !entry.getData) throw new Error('Expected an image entry')
        expect(entry.compressionMethod).toBe(0)
        expect(await entry.getData(new Uint8ArrayWriter(), { checkSignature: true, useWebWorkers: false }))
          .toEqual(inputs[index].bytes)
      }
    } finally { await reader.close() }
  })

  it('rejects payload-only and entry-count overflow without returning partial output', async () => {
    expect(await buildEmbeddedImageArchive(inputs, jpeg.length - 1)).toEqual({ kind: 'over-limit' })
    expect(await buildEmbeddedImageArchive(inputs, jpeg.length + png.length)).toEqual({ kind: 'over-limit' })
    const tooMany = Array.from({ length: EMBEDDED_IMAGE_ARCHIVE_LIMITS.entries + 1 },
      (_, i) => ({ ...inputs[0], name: `image-${i}.jpg` }))
    expect(await buildEmbeddedImageArchive(tooMany)).toEqual({ kind: 'over-limit' })
    const exactCount = await buildEmbeddedImageArchive(tooMany.slice(1))
    expect(exactCount.kind).toBe('complete')
  })

  it('keeps invalid limits, names, duplicates and formats separate from budget refusal', async () => {
    for (const limit of [0, NaN, 1.5, EMBEDDED_IMAGE_ARCHIVE_LIMITS.bytes + 1]) {
      await expect(buildEmbeddedImageArchive(inputs, limit)).rejects.toThrow(RangeError)
    }
    await expect(buildEmbeddedImageArchive([])).rejects.toMatchObject({ code: 'E-INPUT-05' })
    for (const entry of [
      { ...inputs[0], name: '../unsafe.jpg' },
      { ...inputs[0], name: inputs[0].name.toLowerCase() },
      { ...inputs[0], bytes: new Uint8Array() },
      { ...inputs[1], bytes: Uint8Array.of(1,2,3,4) },
      { ...inputs[0], mimeType: 'application/pdf', name: 'wrong.pdf' },
    ]) {
      await expect(buildEmbeddedImageArchive([inputs[0], entry])).rejects.toMatchObject({ code: 'E-OUT-01' })
    }
  })
})
