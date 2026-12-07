import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { PDFDocument, degrees } from 'pdf-lib'

async function makeStack(widths: number[]) {
  const pdf = await PDFDocument.create()
  for (const width of widths) {
    const page = pdf.addPage([width, width + 210])
    page.setCropBox(10, 15, width - 25, width + 150)
    page.setRotation(degrees(width % 2 ? 90 : 0))
    page.drawText(`SYNTHETIC-${width}`, { x: 25, y: 82, size: 12 })
  }
  return Buffer.from(await pdf.save())
}

const readback = String.raw`
import json
import sys
import pymupdf

pdf = pymupdf.open(sys.argv[1])
print(json.dumps([[p.get_text().strip(), p.mediabox.width, p.mediabox.height,
                   p.cropbox.width, p.cropbox.height, p.rotation] for p in pdf]))
`

test('alternates scan stacks, reverses back pages on request, and retains each unmatched page', async ({ page, baseURL }) => {
  const unexpected: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (['http:', 'https:'].includes(url.protocol) && (url.origin !== new URL(baseURL!).origin
      || request.method() !== 'GET' || url.search || request.postData() !== null)) unexpected.push('nonlocal request')
  })
  page.on('pageerror', () => unexpected.push('unexpected page error'))
  await page.goto('merge/')
  const front = { name: 'synthetic-front-stack.pdf', mimeType: 'application/pdf', buffer: await makeStack([211, 212]) }
  const back = { name: 'synthetic-back-stack.pdf', mimeType: 'application/pdf', buffer: await makeStack([231, 232, 233]) }

  await page.locator('input[type=file]').setInputFiles(front)
  await page.getByRole('checkbox', { name: 'Interleave front and back scans' }).check()
  const run = page.getByRole('button', { name: 'Interleave scans', exact: true })
  await expect(run).toBeDisabled()
  await page.locator('input[type=file]').setInputFiles(back)
  await expect(run).toBeEnabled()
  await page.getByText('Show every output page').click()
  const preview = page.getByRole('list', { name: 'Interleaved page order' }).getByRole('listitem')
  await expect(preview).toHaveText(['Front 1', 'Back 1', 'Front 2', 'Back 2', 'Back 3 (unmatched)'])
  await page.getByRole('checkbox', { name: 'Reverse the back stack before pairing' }).check()
  await expect(preview).toHaveText(['Front 1', 'Back 3', 'Front 2', 'Back 2', 'Back 1 (unmatched)'])
  await run.click()
  const region = page.getByRole('region', { name: 'Results', exact: true })
  await expect(region).toBeVisible()
  const waiting = page.waitForEvent('download')
  await region.getByRole('button', { name: /^Download / }).click()
  const download = await waiting
  expect(download.suggestedFilename()).toBe('synthetic-front-stack-interleaved.pdf')
  const path = (await download.path())!
  const output = JSON.parse(execFileSync('python3', ['-c', readback, path], { encoding: 'utf8' }))
  expect(output).toEqual([211, 233, 212, 232, 231].map(w => [`SYNTHETIC-${w}`, w, w + 210, w - 25, w + 150, w % 2 ? 90 : 0]))
  await region.getByRole('button', { name: 'Start over', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: 'Interleave front and back scans' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Merge PDFs', exact: true })).toBeDisabled()
  await expect(page.locator('.file-row')).toHaveCount(0)
  expect(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)])).toEqual([[], []])
  expect(unexpected).toEqual([])
})

test('interleave refuses an extra stack, and ordinary Merge remains available', async ({ page }) => {
  const stack = await makeStack([210])
  await page.goto('merge/')
  await page.locator('input[type=file]').setInputFiles(['front', 'back', 'extra'].map(name => ({ name: `${name}.pdf`, mimeType: 'application/pdf', buffer: stack })))
  await page.getByRole('checkbox', { name: 'Interleave front and back scans' }).check()
  await expect(page.getByRole('button', { name: 'Interleave scans', exact: true })).toBeDisabled()
  await expect(page.getByText('Select exactly two scan PDFs.', { exact: true })).toBeVisible()
  await page.getByRole('checkbox', { name: 'Interleave front and back scans' }).uncheck()
  await expect(page.getByRole('button', { name: 'Merge PDFs', exact: true })).toBeEnabled()
})
