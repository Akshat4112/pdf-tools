import { test, expect, type Page } from '@playwright/test'
import { PDFDocument, rgb } from 'pdf-lib'

async function pdf(name: string, colors: readonly (readonly [number, number, number])[]) {
  const document = await PDFDocument.create()
  document.setTitle(name)
  for (const [red, green, blue] of colors) {
    document.addPage([180, 240]).drawRectangle({ x: 20, y: 30, width: 80, height: 90, color: rgb(red, green, blue) })
  }
  return { name: name + '.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) }
}
async function setPair(page: Page, original: Awaited<ReturnType<typeof pdf>>, revised: Awaited<ReturnType<typeof pdf>>) {
  await page.locator('input[aria-label="Choose original PDF"]').setInputFiles(original)
  await page.locator('input[aria-label="Choose revised PDF"]').setInputFiles(revised)
}
const action = (page: Page) => page.getByRole('button', { name: 'Compare PDFs', exact: true })
const red = [1, 0, 0] as const, green = [0, 1, 0] as const, blue = [0, 0, 1] as const

test('Compare PDFs from the catalog, review visual changes, and clear the local session', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('link', { name: 'Open Compare PDFs', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Compare PDFs', exact: true })).toBeVisible()
  await expect(action(page)).toBeDisabled()
  await setPair(page, await pdf('private-original', [red, green]), await pdf('private-revised', [red, blue, blue]))
  await action(page).press('Enter')
  const result = page.getByRole('region', { name: 'Comparison results' })
  await expect(result.getByText('2 of 3 page positions differ.')).toBeVisible()
  await expect(result.getByText('Page 1 of 3: No visible difference detected.')).toBeVisible()
  await expect(result.getByRole('heading', { name: 'Comparison results' })).toBeFocused()
  await result.getByRole('button', { name: 'Next change' }).press('Enter')
  await expect(result.getByText('Page 2 of 3: Changed.')).toBeVisible()
  const canvases = result.locator('canvas')
  await expect(canvases).toHaveCount(2)
  const samples = await canvases.evaluateAll(elements => elements.map(el => {
    const canvas = el as HTMLCanvasElement
    const pixel = canvas.getContext('2d')!.getImageData(canvas.width / 3, canvas.height * 2 / 3, 1, 1).data
    return Array.from(pixel)
  }))
  expect(samples).toEqual([[0, 255, 0, 255], [0, 0, 255, 255]])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await result.getByRole('button', { name: 'Next change' }).press('Enter')
  await expect(result.getByText('Page 3 of 3: Added in revised PDF.')).toBeVisible()
  await expect(result.getByText('Original PDF · no page at this position')).toBeVisible()
  await result.getByRole('button', { name: 'Previous change' }).press('Enter')
  await expect(result.getByText('Page 2 of 3: Changed.')).toBeVisible()
  await result.getByLabel('Go to page').selectOption({ value: '0' })
  await expect(result.getByText('Page 1 of 3: No visible difference detected.')).toBeVisible()
  await result.getByRole('button', { name: 'Start over' }).click()
  await expect(page.getByRole('button', { name: 'Choose original PDF' })).toBeFocused()
  await expect(page.locator('body')).not.toContainText('private-original')
  await expect(page.locator('canvas')).toHaveCount(0)
  await expect(action(page)).toBeDisabled()
})

test('ignores metadata-only edits and identifies a missing page', async ({ page }) => {
  await page.goto('compare-pdfs/')
  await setPair(page, await pdf('title-first', [red, green]), await pdf('title-second', [red]))
  await action(page).click()
  const result = page.getByRole('region', { name: 'Comparison results' })
  await expect(result.getByText('Page 1 of 2: No visible difference detected.')).toBeVisible()
  await result.getByRole('button', { name: 'Next page' }).click()
  await expect(result.getByText('Page 2 of 2: Missing from revised PDF.')).toBeVisible()
  await expect(result.getByText('Revised PDF · no page at this position')).toBeVisible()
})

test('cancelling while reading prevents stale results, and over-limit pages are refused', async ({ page }) => {
  await page.addInitScript(() => {
    const native = File.prototype.arrayBuffer
    const released = new Promise<void>(resolve => window.addEventListener('release-compare-read', () => resolve(), { once: true }))
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'held-original.pdf') await released
      return native.call(this)
    }
  })
  await page.goto('compare-pdfs/')
  await setPair(page, await pdf('held-original', [red]), await pdf('regular-revised', [red]))
  await action(page).click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByText(/Comparison cancelled/)).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('release-compare-read')))
  await expect(page.getByRole('heading', { name: 'Comparison results' })).toHaveCount(0)
  const overLimit = await pdf('over-page-limit', Array.from({ length: 41 }, () => red))
  await page.locator('input[aria-label="Choose original PDF"]').setInputFiles(overLimit)
  await action(page).click()
  await expect(page.getByRole('alert')).toContainText('the current limit is 40')
  await page.locator('input[aria-label="Choose original PDF"]').setInputFiles(await pdf('valid-original', [red]))
  await action(page).click()
  await expect(page.getByText('0 of 1 page positions differ.')).toBeVisible()
})

test('keyboard clearing removes a stale dropped-file warning and returns to the original picker', async ({ page }) => {
  await page.goto('compare-pdfs/')
  await setPair(page, await pdf('private-original', [red]), await pdf('private-revised', [red]))
  const original = page.getByRole('button', { name: 'Choose original PDF' })
  await page.locator('.compare-pdf-input').filter({ has: original }).evaluate(dropzone => {
    const dataTransfer = new DataTransfer()
    for (const name of ['extra-a.pdf', 'extra-b.pdf']) {
      dataTransfer.items.add(new File(['%PDF-1.7'], name, { type: 'application/pdf' }))
    }
    dropzone.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
  })
  const warning = page.getByRole('alert').filter({ hasText: 'Drop one PDF in this area.' })
  await expect(warning).toBeVisible()
  await page.getByRole('button', { name: 'Clear files', exact: true }).press('Enter')
  await expect(original).toBeFocused()
  await expect(warning).toHaveCount(0)
  await expect(page.getByText('Selected:', { exact: false })).toHaveCount(0)
  await expect(action(page)).toBeDisabled()
})
