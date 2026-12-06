import { test, expect, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { readFile } from 'node:fs/promises'

async function openPdf(page: Page, route: string, count: number) {
  const doc = await PDFDocument.create()
  for (let n = 1; n <= count; n++) doc.addPage([300 + n, 400])
  await page.goto(route)
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetic-bulk.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await doc.save()),
  })
}

async function readOutput(page: Page, german = false) {
  await expect(page.getByRole('region', { name: german ? 'Ergebnisse' : 'Results' })).toBeVisible()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: german ? /^Herunterladen / : /^Download / }).press('Enter')
  const download = await pending
  return PDFDocument.load(await readFile((await download.path())!))
}

test('PT-IMP-005: Organize selects output positions across views, restores selection and exports unchanged order', async ({ page }) => {
  await openPdf(page, 'organize/', 30)
  const field = page.getByRole('textbox', { name: 'Select output positions' })
  const undo = page.getByRole('button', { name: 'Undo selection', exact: true })
  const original = page.getByRole('button', { name: 'Output page 1, source page 1', exact: true })
  await original.press('Space')
  await page.getByRole('spinbutton', { name: 'Move one selected page to position' }).fill('10')
  await page.getByRole('button', { name: 'Move selected page', exact: true }).press('Enter')
  await field.fill('31')
  await field.press('Enter')
  await expect(field).toBeFocused()
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByRole('alert')).toContainText('from 1 to 30')
  await expect(page.getByRole('status').filter({ hasText: 'output pages' })).toContainText('1 selected')

  await field.fill('2, 10, 12-13')
  await field.press('Enter')
  await expect(field).toBeFocused()
  await expect(field).toHaveAttribute('aria-invalid', 'false')
  await expect(page.getByRole('status').filter({ hasText: 'output pages' })).toContainText('4 selected')
  const moved = page.getByRole('button', { name: 'Output page 10, source page 1', exact: true })
  await expect(moved).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Clear selection', exact: true }).press('Enter')
  await expect(moved).toHaveAttribute('aria-pressed', 'false')
  await undo.press('Enter')
  await expect(undo).toBeFocused()
  await expect(moved).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Rotate selected right', exact: true }).press('Enter')
  await page.getByRole('button', { name: 'Create organized copy', exact: true }).press('Enter')
  const result = await readOutput(page)
  expect(result.getPages().map(p => p.getWidth())).toEqual([
    ...Array.from({ length: 9 }, (_, i) => 302 + i), 301, ...Array.from({ length: 20 }, (_, i) => 311 + i),
  ])
  expect(result.getPages().flatMap((p, index) => p.getRotation().angle === 90 ? [index + 1] : [])).toEqual([2, 10, 12, 13])
})

test('PT-IMP-005: Extract groups typing into one keyboard undo and preserves typed order in the PDF', async ({ page }) => {
  await openPdf(page, 'extract-pages/', 5)
  const input = page.getByRole('textbox', { name: 'Pages to extract' })
  const undo = page.getByRole('button', { name: 'Undo selection', exact: true })
  await expect(input).toBeEnabled()
  await input.pressSequentially('5, 2-3')
  await expect(input).toHaveValue('5, 2-3')
  await page.getByRole('button', { name: 'Select all pages', exact: true }).press('Enter')
  await expect(input).toHaveValue('1-5')
  await undo.press('Enter')
  await expect(input).toHaveValue('5, 2-3')
  await expect(undo).toBeFocused()
  await undo.press('Enter')
  await expect(input).toHaveValue('')
  await expect(input).toBeFocused()
  await expect(undo).toBeDisabled()
  await input.pressSequentially('5, 2-3')
  await page.getByRole('button', { name: 'Extract pages', exact: true }).press('Enter')
  const result = await readOutput(page)
  expect(result.getPages().map(p => p.getWidth())).toEqual([305, 302, 303])
})

test('PT-IMP-005: German Delete will not reuse confirmation after undo and exports only retained pages', async ({ page }) => {
  await openPdf(page, 'de/delete-pages/', 5)
  const input = page.getByRole('textbox', { name: 'Zu entfernende Seiten' })
  const run = page.getByRole('button', { name: 'Kopie ohne markierte Seiten erstellen' })
  const review = page.locator('.page-delete-confirmation input')
  await expect(input).toBeEnabled()
  await input.pressSequentially('2-4')
  await expect(input).toHaveValue('2-4')
  await review.check()
  await expect(run).toBeEnabled()
  await page.getByRole('button', { name: 'Alle Seiten auswählen', exact: true }).press('Enter')
  await expect(run).toBeDisabled()
  await page.getByRole('button', { name: 'Auswahl rückgängig machen', exact: true }).press('Enter')
  await expect(input).toHaveValue('2-4')
  await expect(review).not.toBeChecked()
  await expect(run).toBeDisabled()
  await review.check()
  await run.press('Enter')
  const result = await readOutput(page, true)
  expect(result.getPages().map(p => p.getWidth())).toEqual([301, 305])
})
