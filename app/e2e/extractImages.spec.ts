import { test, expect } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { SITE_BASE } from '../src/lib/siteConfig'
import { png } from '../src/__tests__/imageFixtures'

async function fixture(withJpeg: boolean) {
  const pdf = await PDFDocument.create()
  const a = pdf.addPage(), b = pdf.addPage()
  const reference = await readFile('e2e/images-engine/corners.jpg')
  if (withJpeg) {
    const jpeg = await pdf.embedJpg(reference)
    a.drawImage(jpeg); a.drawImage(jpeg); b.drawImage(jpeg, { width: 40, height: 20 })
  }
  a.drawImage(await pdf.embedPng(png(16, 16)), { x: 100, y: 100 })
  return { name: 'synthetic.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()), reference }
}

test('original JPEG bytes are unchanged, repeated resources deduplicated and unsupported objects listed', async ({ page }) => {
  const { reference, ...file } = await fixture(true)
  await page.goto('extract-images/')
  await expect(page.getByRole('heading', { name: 'Extract Original Images', level: 1 })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Render pages with PDF to JPG' })).toHaveAttribute('href', `${SITE_BASE}pdf-to-jpg/`)
  await page.locator('input[type=file]').setInputFiles(file)
  await page.getByRole('button', { name: 'Extract images', exact: true }).click()
  const summary = page.getByRole('status', { name: 'Extraction summary' })
  await expect(summary).toContainText('1 original JPEGs available')
  await expect(summary).toContainText('1 image objects skipped')
  await expect(summary).toContainText('Unsupported PDF image filter: 1')
  const download = async (label: RegExp) => {
    const promise = page.waitForEvent('download')
    await page.getByRole('button', { name: label }).click()
    return readFile((await (await promise).path())!)
  }
  const bytes = await download(/^Download synthetic-original-images\.zip /)
  const individual = await download(/^Download synthetic-001\.jpg /)
  expect(individual).toEqual(reference)
  const zip = new ZipReader(new Uint8ArrayReader(bytes))
  try {
    const entries = await zip.getEntries()
    expect(entries.map(entry => entry.filename)).toEqual(['synthetic-001.jpg'])
    const entry = entries[0]
    expect(entry.directory).toBe(false)
    if (entry.directory) throw Error()
    const saved = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true, useWebWorkers: false })
    expect(Buffer.from(saved)).toEqual(reference)
    const dimensions = await page.evaluate(async data => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(data).buffer], { type: 'image/jpeg' }))
      try { return [image.width, image.height] } finally { image.close() }
    }, [...saved])
    expect(dimensions).toEqual([80, 40])
  } finally { await zip.close() }
  await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await expect(page.locator('.file-row')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
})

test('unsupported-only and encrypted PDFs offer no download', async ({ page }) => {
  const { reference: _ignored, ...file } = await fixture(false)
  await page.goto('extract-images/')
  await page.locator('input[type=file]').setInputFiles(file)
  await page.getByRole('button', { name: 'Extract images', exact: true }).click()
  await expect(page.getByText('No supported embedded JPEGs found')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
  await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles('../fixtures/pdf/F-010-encrypted-aes256.pdf')
  await expect(page.getByRole('button', { name: 'Extract images', exact: true })).toBeDisabled()
  await expect(page.getByRole('alert')).toContainText('password-protected')
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
})

test('cancelled validation does not expose late downloads', async ({ page }) => {
  await page.addInitScript(() => {
    const readBitmap = window.createImageBitmap
    Object.assign(window, { releaseExtractBitmap: undefined })
    window.createImageBitmap = (async (...args: Parameters<typeof createImageBitmap>) => {
      await new Promise<void>(resolve => Object.assign(window, { releaseExtractBitmap: resolve }))
      return Reflect.apply(readBitmap, window, args) as Promise<ImageBitmap>
    }) as typeof createImageBitmap
  })
  const { reference: _ignored, ...file } = await fixture(true)
  await page.goto('extract-images/')
  await page.locator('input[type=file]').setInputFiles(file)
  await page.getByRole('button', { name: 'Extract images', exact: true }).click()
  await page.waitForFunction(() => 'releaseExtractBitmap' in window && typeof window.releaseExtractBitmap === 'function')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Cancelled' })).toBeVisible()
  await page.evaluate(() => (window as unknown as {releaseExtractBitmap(): void}).releaseExtractBitmap())
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
  await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await expect(page.locator('.file-row')).toHaveCount(0)
})
