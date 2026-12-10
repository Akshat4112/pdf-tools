import { test, expect } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
import { SITE_URL } from '../src/lib/pageMetadata'

test('PT-SEO-010: German Extract has an indexable standalone no-JS route and paired metadata', async ({ request, browser }) => {
  const res = await request.get('de/extract-pages/')
  expect(res.status()).toBe(200)
  const html = await res.text()
  expect(html).toContain('<html lang="de">')
  expect(html).toContain(`rel="canonical" href="${SITE_URL}de/extract-pages/"`)
  expect(html).toContain(`hreflang="en" href="${SITE_URL}extract-pages/"`)
  for (const s of ['JavaScript', '50 MiB', 'von dir angegebenen Reihenfolge', 'keine sichere Schwärzung']) expect(html).toContain(s)
  const context = await browser.newContext({ javaScriptEnabled: false })
  try {
    const page = await context.newPage()
    await page.goto('de/extract-pages/')
    await expect(page.getByRole('heading', { level: 1, name: 'Ausgewählte PDF-Seiten extrahieren' })).toBeVisible()
  } finally { await context.close() }
})

test('PT-SEO-010: German Extract produces verified selected pages without data egress or persistence', async ({ page }) => {
  test.setTimeout(120_000)
  const doc = await PDFDocument.create()
  for (const width of [300, 310, 320, 330]) doc.addPage([width, 400])
  const input = Buffer.from(await doc.save())
  const outgoing: string[] = []
  page.on('request', req => { if (new URL(req.url()).origin !== 'http://127.0.0.1:4178') outgoing.push(req.url()) })
  await page.goto('de/extract-pages/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await page.locator('input[type=file]').setInputFiles({ name: 'PRIVATE-EXTRACT-SYNTHETIC.pdf', mimeType: 'application/pdf', buffer: input })
  await expect(page.locator('.page-pick')).toHaveCount(4)
  const button = page.getByRole('button', { name: 'Ausgewählte Seiten extrahieren' })
  await expect(button).toBeDisabled()
  await page.locator('#page-selection').fill('4, 2')
  await expect(page.getByText('Reihenfolge im Ergebnis: 4, 2')).toBeVisible()
  await expect(button).toBeEnabled()
  await button.click()
  await expect(page.getByRole('region', { name: 'Ergebnisse' })).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Herunterladen / }).click()
  const file = await download
  const output = await PDFDocument.load(await readFile((await file.path())!))
  expect(output.getPageCount()).toBe(2)
  expect(output.getPage(0).getWidth()).toBe(330)
  expect(output.getPage(1).getWidth()).toBe(310)
  expect(await page.locator('head').innerHTML()).not.toContain('PRIVATE-EXTRACT-SYNTHETIC')
  expect(outgoing).toEqual([])
  await page.getByRole('button', { name: 'Neu beginnen' }).click()
  await expect(page.locator('.file-row')).toHaveCount(0)
  expect(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)])).toEqual([[], []])
})

test('PT-IMP-002: German Extract reports bad ranges and recovers without stale output', async ({ page }) => {
  const doc = await PDFDocument.create()
  for (const width of [301, 302, 303, 304]) doc.addPage([width, 400])
  await page.goto('de/extract-pages/')
  const picker = page.locator('input[type=file]')
  await picker.setInputFiles({ name: 'synthetic-german-extract.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) })
  const field = page.getByRole('textbox', { name: 'Zu extrahierende Seiten', exact: true })
  const status = page.locator('#page-selection-status')
  const action = page.getByRole('button', { name: 'Ausgewählte Seiten extrahieren', exact: true })
  await expect(field).toBeEnabled()
  await expect(status).toHaveText('Wähle mindestens eine Seite aus, um fortzufahren.')
  for (const [value, message] of [
    ['5', "Der Bereich '5' ist für ein Dokument mit 4 Seiten ungültig."],
    ['4-2', "Der Bereich '4-2' verläuft rückwärts."],
    ['x', "'x' ist keine gültige Seite oder kein gültiger Seitenbereich."],
  ]) {
    await field.fill(value)
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(status).toHaveText(message)
    await expect(action).toBeDisabled()
    await expect(page.getByRole('region', { name: 'Ergebnisse' })).toHaveCount(0)
  }

  await field.fill('4, 2, 4')
  await expect(field).toHaveAttribute('aria-invalid', 'false')
  await expect(status).toHaveText('2 ausgewählt · 2 Seiten im Ergebnis')
  await expect(page.getByText('Reihenfolge im Ergebnis: 4, 2')).toBeVisible()
  await action.click()
  await expect(page.getByRole('region', { name: 'Ergebnisse' })).toBeVisible()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /^Herunterladen / }).click(),
  ])
  const output = await PDFDocument.load(await readFile((await download.path())!))
  expect(output.getPages().map(item => item.getWidth())).toEqual([304, 302])

  await page.getByRole('button', { name: 'Einstellungen anpassen', exact: true }).click()
  await expect(field).toHaveValue('4, 2, 4')
  await expect(page.getByRole('region', { name: 'Ergebnisse' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Seitenauswahl löschen', exact: true }).click()
  await expect(field).toHaveValue('')
  await expect(status).toHaveText('Wähle mindestens eine Seite aus, um fortzufahren.')
  await expect(action).toBeDisabled()
})
