import { test, expect } from '@playwright/test'
import { PDFDocument, PDFName, degrees } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function splitFixture(count: number) {
  const pdf = await PDFDocument.create()
  for (let i = 1; i <= count; i++) {
    const page = pdf.addPage([180 + 2 * i, 220 + 3 * i])
    page.drawText(`PHYSICAL PAGE ${i}`, { x: 25, y: 120, size: 12 })
    page.setRotation(degrees((i % 4) * 90))
  }
  // Start printed reader labels at 12, so they disagree with physical parity.
  const label = pdf.context.obj({ S: PDFName.of('D'), St: 12 })
  pdf.catalog.set(PDFName.of('PageLabels'), pdf.context.obj({ Nums: [0, label] }))
  return Buffer.from(await pdf.save())
}

for (const count of [5, 1]) {
  test(`odd/even download preserves physical positions, rotations and order (${count} input pages)`, async ({ page }) => {
    await page.goto(count === 1 ? 'de/split/' : 'split/')
    const source = await splitFixture(count)
    await page.locator('input[type=file]').setInputFiles({ name: 'synthetic-pages.pdf', mimeType: 'application/pdf', buffer: source })
    await page.getByRole('radiogroup').getByText(count === 1 ? 'Ungerade und gerade Seiten' : 'Odd and even pages', { exact: true }).click()
    await expect(page.getByText(count === 1 ? /Es gibt keine geraden Seiten/ : /Two PDFs in one ZIP/)).toBeVisible()
    await expect(page.getByText(count === 1 ? 'Ungerade: 1 (1 Seite)' : 'Odd: 1, 3, 5 (3 pages)', { exact: true })).toBeVisible()
    if (count === 5) await expect(page.getByText('Even: 2, 4 (2 pages)', { exact: true })).toBeVisible()
    const result = await mkdtemp(join(tmpdir(), 'pdf-split-odd-even-'))
    try {
      await page.getByRole('button', { name: count === 1 ? 'PDF teilen' : 'Split PDF', exact: true }).click()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: /Download|Herunterladen/i }).click(),
      ])
      expect(download.suggestedFilename()).toBe('synthetic-pages-odd-even.zip')
      await writeFile(join(result, 'source.pdf'), source)
      await download.saveAs(join(result, 'result.zip'))
      execFileSync('python3', ['-c', `
import pymupdf, sys, zipfile
original = pymupdf.open(sys.argv[1])
assert original[0].get_label() == '12'
expected = {'synthetic-pages-odd.pdf': list(range(1, len(original) + 1, 2))}
if len(original) > 1:
    expected['synthetic-pages-even.pdf'] = list(range(2, len(original) + 1, 2))
with zipfile.ZipFile(sys.argv[2]) as output:
    assert output.namelist() == list(expected), output.namelist()
    assert output.testzip() is None
    for name, order in expected.items():
        with pymupdf.open(stream=output.read(name), filetype='pdf') as part:
            assert len(part) == len(order)
            for i, n in enumerate(order):
                src, dst = original[n-1], part[i]
                assert dst.rotation == src.rotation == n % 4 * 90
                assert dst.mediabox == src.mediabox
                assert dst.get_text() == src.get_text() == f'PHYSICAL PAGE {n}\\n'
`, join(result, 'source.pdf'), join(result, 'result.zip')], { stdio: 'pipe' })
    } finally { await rm(result, { recursive: true, force: true }) }
  })
}
