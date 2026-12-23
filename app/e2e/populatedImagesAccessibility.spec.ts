import { test, expect, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
import { png } from '../src/__tests__/imageFixtures'

const locales = [
  { path: 'images-to-pdf/', lang: 'en', margin: 'Margins (points)', size: 'Page size',
    dpi: 'Original size DPI', create: 'Create PDF', error: 'Enter a margin of zero or more points.',
    done: /Done.+your files are ready/, download: /^Download landscape-images\.pdf /,
    reset: 'Start over', paste: 'Paste a JPG or PNG image', picker: 'Choose images' },
  { path: 'de/images-to-pdf/', lang: 'de', margin: 'Seitenränder (Punkte)', size: 'Seitengröße',
    dpi: 'Originalgröße (DPI)', create: 'PDF erstellen', error: 'Gib einen Seitenrand von mindestens 0 Punkten ein.',
    done: /Fertig.+deine Dateien sind bereit/, download: /^Herunterladen landscape-images\.pdf /,
    reset: 'Neu beginnen', paste: 'JPG- oder PNG-Bild einfügen', picker: 'Bilder auswählen' },
] as const

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => {
    const root = document.documentElement
    return root.scrollWidth <= root.clientWidth + 1
  })).toBe(true)
}

for (const locale of locales) {
  test(`PT-UI-007 populated Images-to-PDF: ${locale.lang} error recovery and download at 320 CSS px`, async ({ page }) => {
    // Measured layout viewport, not browser zoom or a native AT session.
    await page.setViewportSize({ width: 320, height: 900 })
    await page.goto(locale.path)
    await expect(page.locator('html')).toHaveAttribute('lang', locale.lang)
    await page.locator('input[type=file]').setInputFiles([
      { name: 'landscape.png', mimeType: 'image/png', buffer: Buffer.from(png(80, 40)) },
      { name: 'portrait.png', mimeType: 'image/png', buffer: Buffer.from(png(40, 80)) },
    ])

    const margin = page.getByRole('spinbutton', { name: locale.margin, exact: true })
    const create = page.getByRole('button', { name: locale.create, exact: true })
    await expect(create).toBeEnabled()
    await expectNoHorizontalOverflow(page)
    await margin.press('Control+a')
    await page.keyboard.press('Backspace')
    await expect(margin).toBeFocused()
    await expect(margin).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByRole('alert').filter({ hasText: locale.error })).toBeVisible()
    await expect(create).toBeDisabled()
    await expectNoHorizontalOverflow(page)

    await page.keyboard.press('0')
    await expect(margin).toHaveValue('0')
    await expect(margin).toHaveAttribute('aria-invalid', 'false')
    await page.getByRole('combobox', { name: locale.size, exact: true }).selectOption('original')
    await page.getByRole('combobox', { name: locale.dpi, exact: true }).selectOption('96')
    await expect(create).toBeEnabled()
    await create.press('Enter')
    const result = page.getByRole('heading', { name: locale.done })
    await expect(result).toBeFocused()
    await page.keyboard.press('Tab')
    const action = page.getByRole('button', { name: locale.download })
    await expect(action).toBeFocused()
    await expect(action).toBeInViewport({ ratio: 0.99 })
    await expectNoHorizontalOverflow(page)
    const received = page.waitForEvent('download')
    await page.keyboard.press('Enter')
    const download = await received
    const saved = await download.path()
    expect(saved).not.toBeNull()
    const pdf = await PDFDocument.load(await readFile(saved!))
    expect(pdf.getPages().map(pdfPage => [pdfPage.getWidth(), pdfPage.getHeight()])).toEqual([[60, 30], [30, 60]])

    await page.getByRole('button', { name: locale.reset, exact: true }).press('Enter')
    await expect(result).toHaveCount(0)
    await page.keyboard.press('Tab')
    await expect(page.getByRole('group', { name: locale.paste, exact: true })).toBeFocused()
    await expect(page.getByRole('button', { name: locale.picker, exact: true })).toBeVisible()
    await expectNoHorizontalOverflow(page)
  })
}
