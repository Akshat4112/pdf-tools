import { expect, test, type Page } from '@playwright/test'
import { PDFDocument, degrees, rgb } from 'pdf-lib'

const cardinality = 300
const compactViewport = { width: 390, height: 620 }
const baseline = process.env.PDF_TOOLS_THUMBNAIL_BASELINE === '1'

async function openLongDocument(page: Page) {
  await page.setViewportSize(compactViewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    const canvasWidth = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width')!
    const renders = { allocated: 0 }
    Object.defineProperty(HTMLCanvasElement.prototype, 'width', {
      ...canvasWidth,
      set(this: HTMLCanvasElement, width: number) {
        if (width > 0 && this.closest('button.page-pick')) renders.allocated++
        canvasWidth.set!.call(this, width)
      },
    })
    Object.assign(window, { thumbnailRenders: renders })
  })
  const pdf = await PDFDocument.create()
  for (let n = 1; n <= cardinality; n++) {
    const p = pdf.addPage([180, 240])
    p.drawRectangle({ x: 0, y: 0, width: 180, height: 240, color: n % 2 ? rgb(0.9, 0.1, 0.1) : rgb(0.1, 0.7, 0.1) })
    if (n === cardinality) p.setRotation(degrees(90))
  }
  await page.goto('extract-pages/')
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetic-300-pages.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()),
  })
  await expect(page.getByRole('button', { name: 'Page 1', exact: true })).toBeVisible()
}

const thumb = (page: Page, n: number) => page.getByRole('button', { name: `Page ${n}`, exact: true })
async function reveal(page: Page, n: number) {
  await thumb(page, n).evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const canvas = thumb(page, n).locator('canvas')
  await expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) => {
    if (!el.width || !el.height || el.parentElement?.querySelector('.page-placeholder')) return false
    const px = el.getContext('2d')?.getImageData(el.width >> 1, el.height >> 1, 1, 1).data
    return !!px && px[3] === 255 && (px[0] > px[1]) === (Number(el.closest('button')?.getAttribute('aria-label')?.slice(5)) % 2 === 1)
  })).toBe(true)
}

function sample(page: Page) {
  return page.evaluate(() => {
    const canvas = [...document.querySelectorAll<HTMLCanvasElement>('button.page-pick canvas')]
    const active = canvas.filter(c => c.width && c.height)
    return {
      mounted: canvas.length,
      active: active.length,
      rgbaBytes: active.reduce((sum, c) => sum + c.width * c.height * 4, 0),
      allocated: (window as unknown as { thumbnailRenders: { allocated: number } }).thumbnailRenders.allocated,
    }
  })
}

test('PT-IMP-006: navigate a 300-page synthetic PDF with bounded thumbnail raster backing', async ({ page }, testInfo) => {
  test.setTimeout(110_000)
  await openLongDocument(page)
  let peakMounted = 0, peakActive = 0, peakRgbaBytes = 0
  for (let first = 1; first <= cardinality; first += 8) {
    await reveal(page, first)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await expect(page.locator('.page-grid .page-placeholder')).toHaveCount(0)
    const s = await sample(page)
    peakMounted = Math.max(peakMounted, s.mounted)
    peakActive = Math.max(peakActive, s.active)
    peakRgbaBytes = Math.max(peakRgbaBytes, s.rgbaBytes)
    if (first + 8 <= cardinality) {
      // Only change the page group, without scrolling down to the next button.
      await page.getByRole('button', { name: 'Next pages' }).evaluate((el: HTMLButtonElement) => el.click())
    }
  }
  await reveal(page, cardinality)
  const rotated = await thumb(page, cardinality).locator('canvas').evaluate((c: HTMLCanvasElement) => c.width > c.height)
  expect(rotated).toBe(true)
  expect(peakMounted).toBe(8)
  const last = await sample(page)
  console.log(JSON.stringify({ kind: 'thumbnails-300', baseline, project: testInfo.project.name, groups: 38, peakMounted, peakActive, peakRgbaBytes, allocated: last.allocated }))
  if (!baseline) {
    expect(peakActive).toBeLessThan(8)
    expect(peakRgbaBytes).toBeLessThan(8 * 280 * 360 * 4)
    expect(last.allocated).toBeLessThan(cardinality)
  }
  await page.getByRole('button', { name: 'Clear files' }).click()
  await expect(page.locator('.page-grid canvas')).toHaveCount(0)
})

test('PT-IMP-006: release offscreen backing without hiding keyboard controls', async ({ page }) => {
  test.skip(baseline, 'The previous implementation did not release backing while a group stayed mounted.')
  await openLongDocument(page)
  await reveal(page, 1)
  const first = thumb(page, 1)
  await first.press('Space')
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  await expect(first).toBeFocused()
  await first.evaluate(el => (el as HTMLElement).blur())
  await reveal(page, 8)
  await expect.poll(() => first.locator('canvas').evaluate((c: HTMLCanvasElement) => [c.width, c.height])).toEqual([0, 0])
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  await first.evaluate(el => (el as HTMLElement).focus({ preventScroll: true }))
  await expect(first).toBeFocused()
  await expect.poll(() => first.locator('canvas').evaluate((c: HTMLCanvasElement) => c.width)).toBeGreaterThan(0)
  await first.press('Space')
  await expect(first).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: 'Next pages' }).evaluate((el: HTMLButtonElement) => el.click())
  await page.getByRole('button', { name: 'Previous pages' }).evaluate((el: HTMLButtonElement) => el.click())
  await reveal(page, 1)
  await page.getByRole('button', { name: 'Clear files' }).click()
  await expect(page.locator('.page-grid .page-pick')).toHaveCount(0)
})
