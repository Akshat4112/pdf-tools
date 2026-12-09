import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const route = 'candidates/csv-to-pdf.html'
const headers = Array.from({ length: 12 }, (_, i) => 'HDR' + String(i + 1).padStart(2, '0'))
const row = (n: number) => Array.from({ length: 12 }, (_, i) => i === 1 && n === 1 ? '=5+7' : 'C' + (i + 1) + 'R' + String(n).padStart(3, '0'))

test('actual twelve-column download preserves literal cells and repeats headers on every landscape page', async ({ page, context }) => {
  const unexpected: string[] = []
  context.on('request', request => {
    const url = new URL(request.url())
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && request.method() === 'GET') return
    if (url.protocol !== 'blob:' && url.protocol !== 'data:') unexpected.push(request.method() + ' ' + request.url())
  })
  const data = '\ufeff' + [headers, ...Array.from({ length: 65 }, (_, i) => row(i + 1))].map(record => record.join(';')).join('\r\n')
  await page.goto(route)
  await page.getByLabel('Choose a .csv file').setInputFiles({ name: 'wide.csv', mimeType: 'text/csv', buffer: Buffer.from(data) })
  await page.getByLabel('Delimiter').selectOption('semicolon')
  await page.getByLabel('Page orientation').selectOption('landscape')
  await page.getByRole('button', { name: 'Create PDF' }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Verified PDF' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Download PDF' })).toBeFocused()
  const pending = page.waitForEvent('download')
  await page.keyboard.press('Enter')
  const download = await pending
  expect(download.suggestedFilename()).toBe('wide.pdf')
  const dir = await mkdtemp(join(tmpdir(), 'csv-candidate-'))
  try {
    const path = join(dir, 'out.pdf')
    await download.saveAs(path)
    execFileSync('python3', ['-c', `
import pymupdf, sys
doc = pymupdf.open(sys.argv[1])
assert len(doc) == 4, len(doc)
head = [f"HDR{i:02d}" for i in range(1,13)]
actual = []
for page in doc:
    assert abs(page.rect.width - 841.89) < .02 and abs(page.rect.height - 595.28) < .02
    assert not list(page.widgets()) and not list(page.annots()) and not page.get_links()
    assert any("ToUnicode" in doc.xref_object(f[0]) for f in page.get_fonts())
    spans = [s for b in page.get_text("dict")["blocks"] for l in b.get("lines", []) for s in l["spans"]]
    assert [s["text"] for s in spans[:12]] == head, spans[:12]
    assert all(35 <= s["bbox"][0] < s["bbox"][2] <= 807 and 35 <= s["bbox"][1] < s["bbox"][3] <= 560 for s in spans)
    actual.extend(s["text"] for s in spans[12:])
expected = ['=5+7' if c==2 and r==1 else f"C{c}R{r:03d}" for r in range(1,66) for c in range(1,13)]
assert actual == expected, next(((i,x,y) for i,(x,y) in enumerate(zip(actual,expected)) if x!=y),(len(actual),len(expected)))
`, path], { stdio: 'pipe' })
  } finally { await rm(dir, { recursive: true, force: true }) }
  expect(unexpected).toEqual([])
})

test('malformed quote and unsupported glyph refuse export; a valid TSV retry downloads', async ({ page }) => {
  await page.goto(route)
  const picker = page.getByLabel('Choose a .csv file')
  const create = page.getByRole('button', { name: 'Create PDF' })
  const download = page.getByRole('link', { name: 'Download PDF' })
  await picker.setInputFiles({ name: 'cells.csv', mimeType: 'text/csv', buffer: Buffer.from('A,B\n"open,2') })
  await create.click()
  await expect(page.getByRole('alert')).toHaveText(/Malformed quoting in record 2/)
  await expect(download).toHaveCount(0)
  await picker.setInputFiles({ name: 'cells.csv', mimeType: 'text/csv', buffer: Buffer.from('A,B\na,😀') })
  await create.click()
  await expect(page.getByRole('alert')).toHaveText(/Record 2, column 2: cannot preserve U\+1F600/)
  await expect(download).toHaveCount(0)
  await picker.setInputFiles({ name: 'cells.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from('A\tB\nGrüße\t€') })
  await page.getByLabel('Delimiter').selectOption('tab')
  await create.click()
  await expect(download).toBeVisible()
  const waiting = page.waitForEvent('download')
  await download.click()
  expect((await waiting).suggestedFilename()).toBe('cells.pdf')
})
