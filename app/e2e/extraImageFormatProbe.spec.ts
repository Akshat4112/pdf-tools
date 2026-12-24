import { test, expect, type Page } from '@playwright/test'
import { open, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { IMAGE_LIMITS } from '../src/engines/imageMetadata'

const root = process.env.PDF_TOOLS_FORMAT_PROBE_DIR
test.skip(!root || process.env.PDF_TOOLS_PRODUCTION_SMOKE === '1', 'Explicit opt-in local prototype only')
const load = (name: string) => readFile(path.join(root!, name))
const rgb = [[240, 16, 32, 255], [20, 200, 40, 255], [25, 50, 230, 255], [240, 220, 30, 255]]
const webp = [...rgb.slice(0, 2), [0, 0, 255, 128], [0, 0, 0, 0]]

async function inspectBmp(name: string) {
  const file = await open(path.join(root!, name), 'r')
  try {
    const { size } = await file.stat()
    const header = Buffer.alloc(54)
    const { bytesRead } = await file.read(header, 0, 54, 0)
    const width = header.readInt32LE(18), height = header.readInt32LE(22)
    if (bytesRead !== 54 || header.toString('ascii', 0, 2) !== 'BM' ||
        header.readUInt32LE(2) !== size || header.readUInt32LE(10) !== 54 || header.readUInt32LE(14) !== 40 ||
        width <= 0 || height <= 0 || header.readUInt16LE(26) !== 1 || header.readUInt16LE(28) !== 24 ||
        header.readUInt32LE(30) !== 0 || 54 + Math.ceil(width * 3 / 4) * 4 * height !== size) {
      throw Error('Fixture is not a supported 24-bit BI_RGB BMP')
    }
    return { width, height, size, byteLimit: size > IMAGE_LIMITS.totalBytes, pixelLimit: width * height > IMAGE_LIMITS.maxPixels }
  } finally { await file.close() }
}

async function normalize(page: Page, name: string, type: string, includePng = true) {
  return page.evaluate(async ({ payload, type, includePng }) => {
    const bytes = Uint8Array.from(atob(payload), ch => ch.charCodeAt(0))
    if (type === 'image/tiff') return { reason: 'TIFF page selection is not supported. Export the chosen pages as PNG first.' }
    if (type === 'image/gif') {
      type Reader = { tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null }; completed: Promise<void>; close(): void }
      const Decoder = (window as unknown as { ImageDecoder?: { new(options: {data: Uint8Array; type: string}): Reader; isTypeSupported(type: string): Promise<boolean> } }).ImageDecoder
      if (!Decoder || !(await Decoder.isTypeSupported(type))) return { reason: 'GIF frame count is unavailable. Convert the image to PNG first.' }
      const reader = new Decoder({ data: bytes, type })
      try {
        await reader.tracks.ready
        await reader.completed
        const count = reader.tracks.selectedTrack?.frameCount ?? 0
        if (!Number.isSafeInteger(count) || count < 1) return { reason: 'GIF frame count is unavailable. Convert the image to PNG first.' }
        if (count !== 1) return { reason: 'Animated GIF is not supported. Export a still frame to PNG first.' }
      } finally { reader.close() }
    }
    const start = performance.now()
    const bitmap = await createImageBitmap(new Blob([bytes], { type }))
    const canvas = document.createElement('canvas')
    try {
      const decodeMs = performance.now() - start
      canvas.width = bitmap.width; canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      const colors = [0, 1, 2, 3].map(i => Array.from(ctx.getImageData(
        Math.floor(canvas.width * (i % 2 ? 0.75 : 0.25)),
        Math.floor(canvas.height * (i >= 2 ? 0.75 : 0.25)), 1, 1).data))
      const png = includePng ? canvas.toDataURL('image/png').split(',')[1] : undefined
      return { width: canvas.width, height: canvas.height, colors, png, decodeMs, totalMs: performance.now() - start }
    } finally { bitmap.close(); canvas.width = canvas.height = 0 }
  }, { payload: (await load(name)).toString('base64'), type, includePng })
}

test('probe WebP alpha, bounded BMP, and single-frame GIF without creating a production route', async ({ page }, testInfo) => {
  await page.goto('images-to-pdf/')
  const data = []
  for (const [file, type, expected, width, height, includePng] of [
    ['static.webp', 'image/webp', webp, 64, 48, true],
    ['medium.webp', 'image/webp', webp, 1536, 1024, false],
    ['static.bmp', 'image/bmp', rgb, 64, 48, true],
    ['medium.bmp', 'image/bmp', rgb, 960, 640, false],
    ['static.gif', 'image/gif', rgb, 64, 48, true],
  ] as const) {
    if (type === 'image/bmp') expect(await inspectBmp(file)).toMatchObject({ width, height, byteLimit: false, pixelLimit: false })
    const runs: Awaited<ReturnType<typeof normalize>>[] = []
    for (let trial = 0; trial < 5; trial++) runs.push(await normalize(page, file, type, includePng && trial === 0))
    for (const run of runs) expect(run).toMatchObject({ width, height, colors: expected })
    data.push({ file, bytes: (await load(file)).length, decodeMs: runs.map(run => run.decodeMs), totalMs: runs.map(run => run.totalMs) })
    if (includePng) await writeFile(testInfo.outputPath(file + '.png'), Buffer.from(runs[0].png!, 'base64'))
  }
  expect(await inspectBmp('over-pixels.bmp')).toMatchObject({ byteLimit: false, pixelLimit: true })
  expect(await inspectBmp('over-bytes.bmp')).toMatchObject({ byteLimit: true, pixelLimit: true })
  await writeFile(testInfo.outputPath('timings.json'), JSON.stringify(data))

  // Feed only the separately normalized PNGs into the existing shipped tool.
  await page.locator('input[type=file]').setInputFiles(await Promise.all(['static.webp', 'static.bmp', 'static.gif'].map(async name => ({
    name: name + '.png', mimeType: 'image/png', buffer: await readFile(testInfo.outputPath(name + '.png')),
  }))))
  await page.getByRole('combobox', { name: 'Page size', exact: true }).selectOption('original')
  await page.getByRole('combobox', { name: 'Original size DPI', exact: true }).selectOption('96')
  await page.getByLabel('Margins (points)').fill('0')
  await page.getByRole('button', { name: 'Create PDF', exact: true }).click()
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download / }).click()
  await (await dl).saveAs(testInfo.outputPath('prototype.pdf'))
})

test('animated GIF and all TIFFs are refused by the prototype', async ({ page }) => {
  await page.goto('images-to-pdf/')
  expect(await normalize(page, 'animated.gif', 'image/gif')).toEqual({ reason: 'Animated GIF is not supported. Export a still frame to PNG first.' })
  for (const name of ['single.tiff', 'multipage.tiff']) {
    expect(await normalize(page, name, 'image/tiff')).toEqual({ reason: 'TIFF page selection is not supported. Export the chosen pages as PNG first.' })
  }
})

test('current app still refuses the original new-format files', async ({ page }) => {
  for (const [name, mimeType] of [['static.webp', 'image/webp'], ['static.bmp', 'image/bmp'], ['static.gif', 'image/gif'], ['multipage.tiff', 'image/tiff']]) {
    await page.goto('images-to-pdf/')
    await page.locator('input[type=file]').setInputFiles({ name, mimeType, buffer: await load(name) })
    await expect(page.getByRole('button', { name: 'Create PDF', exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
  }
})
