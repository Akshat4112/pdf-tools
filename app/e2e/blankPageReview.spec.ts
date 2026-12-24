import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { EXPECTED_RETAINED, makeBlankReviewFixture, sourceWidth } from './helpers/blankPageFixtures'

test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => { throw error })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.hostname !== '127.0.0.1' && url.protocol !== 'blob:' && url.protocol !== 'data:') throw new Error(`Unexpected external request: ${url.origin}`)
    return route.continue()
  })
})

test('Organize suggests conservative blank candidates, requires review and exports the confirmed page order', async ({ page }) => {
  await page.goto('organize/')
  await page.locator('input[type=file]').setInputFiles({ name: 'blank-review.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await makeBlankReviewFixture(false)) })
  const scan = page.getByRole('button', { name: 'Find blank page candidates', exact: true })
  await scan.press('Enter')
  await expect(page.getByText('Blank candidate output pages: 2, 8, 11', { exact: true })).toBeVisible()
  const candidate2 = page.getByRole('button', { name: 'Output page 2, source page 2, Blank page candidate', exact: true })
  await expect(candidate2).toBeVisible()
  await expect(candidate2).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('button', { name: 'Output page 3, source page 3', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Output page 5, source page 5', exact: true })).toBeVisible()
  const create = page.getByRole('button', { name: 'Create organized copy', exact: true })
  const remove = page.getByRole('button', { name: 'Delete selected pages', exact: true })
  // Classification alone never selects or removes pages.
  await expect(remove).toBeDisabled()
  await expect(create).toBeDisabled()
  await expect(page.getByText(`Output source order: ${Array.from({ length: 12 }, (_, i) => i + 1).join(', ')}`, { exact: true })).toBeVisible()
  await expect.poll(() => candidate2.locator('canvas').evaluate(canvas => (canvas as HTMLCanvasElement).width)).toBeGreaterThan(0)
  const select = page.getByRole('button', { name: 'Select only blank candidates', exact: true })
  await select.press('Enter')
  await expect(candidate2).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Next pages', exact: true }).click()
  const candidate11 = page.getByRole('button', { name: 'Output page 11, source page 11, Blank page candidate', exact: true })
  await expect(candidate11).toHaveAttribute('aria-pressed', 'true')
  // Review and exclude a candidate, then explicitly reselect all candidates.
  await candidate11.press('Space')
  await expect(candidate11).toHaveAttribute('aria-pressed', 'false')
  await select.press('Enter')
  await expect(candidate2).toHaveAttribute('aria-pressed', 'true')
  await remove.click()
  await expect(page.getByText(`Output source order: ${EXPECTED_RETAINED.join(', ')}`, { exact: true })).toBeVisible()
  await expect(page.getByText('Source pages to remove: 2, 8, 11', { exact: true })).toBeVisible()
  await expect(create).toBeDisabled()
  await page.getByRole('checkbox').check()
  await expect(create).toBeEnabled()
  await create.click()
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible()
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download / }).click()
  const download = await downloaded
  const bytes = new Uint8Array(await readFile((await download.path())!))
  expect(download.suggestedFilename()).toBe('blank-review-organized.pdf')
  // Independently reopen the real downloaded copy; unique widths encode source order.
  const loading = getDocument({ data: bytes.slice(), standardFontDataUrl: path.resolve('node_modules/pdfjs-dist/standard_fonts') + '/' })
  const reopened = await loading.promise
  try {
    expect(reopened.numPages).toBe(EXPECTED_RETAINED.length)
    for (let i = 1; i <= reopened.numPages; i++) {
      const p = await reopened.getPage(i)
      expect(p.getViewport({ scale: 1 }).width).toBe(sourceWidth(EXPECTED_RETAINED[i - 1]))
      p.cleanup()
    }
    const text = await (await reopened.getPage(2)).getTextContent()
    expect(text.items.map(item => 'str' in item ? item.str : '').join(' ')).toContain('FAINT-TEXT')
  } finally { await loading.destroy() }
})

test('annotated blank-review input allows preview but refuses unsafe output', async ({page}) => {
  await page.goto('organize/')
  await page.locator('input[type=file]').setInputFiles({name:'annotated.pdf',mimeType:'application/pdf',buffer:Buffer.from(await makeBlankReviewFixture())})
  await page.getByRole('button',{name:'Find blank page candidates',exact:true}).click()
  await expect(page.getByText('Blank candidate output pages: 2, 8, 11',{exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'Output page 7, source page 7',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Select only blank candidates',exact:true}).click()
  await page.getByRole('button',{name:'Delete selected pages',exact:true}).click()
  await page.getByRole('checkbox').check()
  await page.getByRole('button',{name:'Create organized copy',exact:true}).click()
  await expect(page.getByText(/cannot be safely separated/)).toBeVisible()
  await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
})

test('German blank review stays localized and a one-page output cannot be removed', async ({ page }) => {
  await page.goto('de/organize/')
  const pdf = await PDFDocument.create()
  pdf.addPage()
  await page.locator('input[type=file]').setInputFiles({ name: 'empty.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) })
  const scan = page.getByRole('button', { name: 'Mögliche leere Seiten finden', exact: true })
  await scan.click()
  await expect(page.getByText('Möglicherweise leere Ausgabeseiten: 1', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Nur möglicherweise leere Seiten auswählen', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Ausgewählte Seiten entfernen', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Organisierte PDF-Kopie erstellen', exact: true })).toBeDisabled()
  // Replacing a file clears suggestions and selections; content is not classified automatically.
  await page.locator('input[type=file]').setInputFiles({ name: 'replacement.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await makeBlankReviewFixture()) })
  await expect(scan).toBeVisible()
  await expect(page.getByRole('button', { name: 'Nur möglicherweise leere Seiten auswählen', exact: true })).toHaveCount(0)
  await expect(page.getByText('Möglicherweise leere Ausgabeseiten: 1', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Ausgabeseite 1, Originalseite 1', exact: true })).toHaveAttribute('aria-pressed', 'false')
})
