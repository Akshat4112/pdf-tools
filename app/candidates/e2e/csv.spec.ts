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

test('wide portrait cells wrap without crossing column boundaries; a thirteenth column refuses export', async ({ page }) => {
  const csv = (name: string, value: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(value) })
  const compactHeaders = headers.map(header => header.slice(-2))
  const values = compactHeaders.map((_, i) => ('CELL' + String(i + 1).padStart(2, '0') + 'WQ').repeat(12))
  await page.goto(route)
  const picker = page.getByLabel('Choose a .csv file')
  const create = page.getByRole('button', { name: 'Create PDF' })
  const link = page.getByRole('link', { name: 'Download PDF' })
  await picker.setInputFiles(csv('portrait.csv', [compactHeaders, values].map(line => line.join(',')).join('\n')))
  await create.click()
  await expect(link).toBeVisible()
  const pending = page.waitForEvent('download')
  await link.click()
  const downloaded = await pending
  expect(downloaded.suggestedFilename()).toBe('portrait.pdf')
  const dir = await mkdtemp(join(tmpdir(), 'csv-wide-portrait-'))
  try {
    const path = join(dir, 'out.pdf')
    await downloaded.saveAs(path)
    execFileSync('python3', ['-c', `
import pymupdf, sys
doc = pymupdf.open(sys.argv[1])
assert len(doc) == 1
page = doc[0]
assert abs(page.rect.width - 595.28) < .02 and abs(page.rect.height - 841.89) < .02
width = (page.rect.width - 72) / 12
columns = [{} for _ in range(12)]
for block in page.get_text("dict")["blocks"]:
    for line in block.get("lines", []):
        for span in line["spans"]:
            x0, y0, x1, y1 = span["bbox"]
            col = int((x0 - 36) // width)
            assert 0 <= col < 12 and 39 <= y0 < y1 <= 806, span
            assert 36 + col * width + 5.99 <= x0 < x1 <= 36 + (col + 1) * width - 5.99, span
            # Reopen by baseline: MuPDF may split adjacent runs on a line.
            x, baseline = span["origin"]
            columns[col].setdefault(round(baseline, 2), []).append((x, span["text"]))
for col, lines in enumerate(columns, 1):
    texts = ["".join(text for _, text in sorted(lines[y])) for y in sorted(lines)]
    assert texts[0] == f"{col:02d}", texts
    assert len(texts) > 2 and "".join(texts[1:]) == (f"CELL{col:02d}WQ" * 12), texts
`, path], { stdio: 'pipe' })
  } finally { await rm(dir, { recursive: true, force: true }) }

  await picker.setInputFiles(csv('overflow.csv', [compactHeaders.concat('13'), values.concat('extra')].map(line => line.join(',')).join('\n')))
  await expect(link).toHaveCount(0)
  await create.click()
  await expect(page.getByRole('alert')).toHaveText('Use at most 12 columns.')
  await expect(link).toHaveCount(0)
})

test('permits a 120-page table and refuses the next page without offering a partial or stale download', async ({ page }) => {
  // For a short repeated header on landscape A4, a 34-line cell occupies
  // a full page body. Empty lines preserve height without stressing input caps.
  const table = (records: number) => ({
    name: 'boundary.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('HEADER\n' + Array.from({ length: records }, (_, i) =>
      '"Record ' + String(i + 1).padStart(3, '0') + '\n'.repeat(33) + '"',
    ).join('\n')),
  })
  await page.goto(route)
  const picker = page.getByLabel('Choose a .csv file')
  const create = page.getByRole('button', { name: 'Create PDF' })
  const link = page.getByRole('link', { name: 'Download PDF' })
  await page.getByLabel('Page orientation').selectOption('landscape')
  await picker.setInputFiles(table(120))
  await create.click()
  await expect(link).toBeVisible({ timeout: 15_000 })
  const pending = page.waitForEvent('download')
  await link.click()
  const downloaded = await pending
  const dir = await mkdtemp(join(tmpdir(), 'csv-page-cap-'))
  try {
    const path = join(dir, 'out.pdf')
    await downloaded.saveAs(path)
    execFileSync('python3', ['-c', `
import pymupdf, sys
doc = pymupdf.open(sys.argv[1])
assert len(doc) == 120
for i, page in enumerate(doc, 1):
    assert page.get_text().splitlines() == ["HEADER", f"Record {i:03d}"], i
`, path], { stdio: 'pipe' })
  } finally { await rm(dir, { recursive: true, force: true }) }

  await picker.setInputFiles(table(121))
  await expect(link).toHaveCount(0)
  await create.click()
  await expect(page.getByRole('alert')).toHaveText('This table exceeds 120 PDF pages.')
  await expect(link).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Verified PDF' })).toHaveCount(0)
  await expect(create).toBeEnabled()
})

test('quoted multiline and oversize cells, Unicode and literal formulas survive a real continued landscape output', async ({ page }) => {
  await page.goto(route)
  const csv = ['Key,Body,Value','F1,"first line\nsecond line, Grüße",=5+7','LONG,'+'W'.repeat(3000)+',@SUM(7)','TAIL,"café, quote ""yes""",€'].join('\n')
  await page.getByLabel('Choose a .csv file').setInputFiles({ name: 'continued.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await page.getByLabel('Page orientation').selectOption('landscape')
  await page.getByRole('button', { name: 'Create PDF' }).click()
  await expect(page.getByRole('heading', { name: 'Verified PDF' })).toBeVisible()
  const pending = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download PDF' }).click()
  const download = await pending
  const dir = await mkdtemp(join(tmpdir(), 'csv-continued-'))
  try {
    const path = join(dir, 'out.pdf')
    await download.saveAs(path)
    execFileSync('python3', ['-c', `
import pymupdf, sys, re
doc = pymupdf.open(sys.argv[1])
assert len(doc) > 1, len(doc)
content=[]
for page in doc:
    lines=page.get_text().splitlines()
    assert lines[:3] == ['Key','Body','Value'], lines[:3]
    content.extend(lines[3:])
    assert not list(page.get_links()) and not list(page.annots()) and not list(page.widgets())
    for block in page.get_text('dict')['blocks']:
        for line in block.get('lines', []):
            for span in line['spans']:
                x0,y0,x1,y1=span['bbox']
                assert 35<=x0<x1<=page.rect.width-35 and 35<=y0<y1<=page.rect.height-35, span
long_runs = [run for run in content if re.fullmatch('W+',run)]
assert sum(map(len,long_runs)) == 3000
actual = [x for x in content if x not in long_runs]
assert actual == ['F1', 'first line', 'second line, Grüße', '=5+7', 'LONG', '@SUM(7)', 'TAIL', 'café, quote "yes"', '€'], actual
`, path], { stdio: 'pipe' })
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('mismatched intended CSV cell text refuses an otherwise readable PDF and leaves no download', async ({ page }) => {
  await page.addInitScript(() => {
    const OriginalWorker = globalThis.Worker
    class MismatchWorker extends OriginalWorker {
      constructor(scriptURL: string | URL, options?: WorkerOptions) {
        super(scriptURL, options)
        if (String(scriptURL).includes('csvWorker-')) this.addEventListener('message', event => {
          if (event.data?.ok && Array.isArray(event.data.result?.expectedPageText)) event.data.result.expectedPageText[0] += 'unexpected cell'
        })
      }
    }
    globalThis.Worker = MismatchWorker
  })
  await page.goto(route)
  await page.getByLabel('Choose a .csv file').setInputFiles({ name: 'cells.csv', mimeType: 'text/csv', buffer: Buffer.from('A,B\nGrüße,80') })
  await page.getByRole('button', { name: 'Create PDF' }).click()
  await expect(page.getByRole('alert')).toHaveText('The PDF did not pass verification. No file was made available.')
  await expect(page.getByRole('link', { name: 'Download PDF' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Create PDF' })).toBeFocused()
})

test('cancel during independent CSV verification, then retry same selected file in a new orientation', async ({ page, context }) => {
  let enteredVerifier = false
  let release!: () => void
  const pause = new Promise<void>(resolve => { release = resolve })
  await context.route('**/assets/pdf.worker.min.mjs', async asset => {
    enteredVerifier = true
    await pause
    await asset.continue().catch(() => undefined)
  }, { times: 1 })
  await page.goto(route)
  const create = page.getByRole('button', { name: 'Create PDF' })
  const cancel = page.getByRole('button', { name: 'Cancel conversion' })
  const link = page.getByRole('link', { name: 'Download PDF' })
  try {
    await page.getByLabel('Choose a .csv file').setInputFiles({ name: 'retry.csv', mimeType: 'text/csv', buffer: Buffer.from('A,B\nGrüße,=5+7') })
    await create.click()
    await expect.poll(() => enteredVerifier).toBe(true)
    await expect(cancel).toBeFocused()
    await cancel.press('Enter')
    await expect(create).toBeFocused()
    await expect(page.getByRole('status')).toContainText('cancelled')
    await expect(page.getByText('Selected: retry.csv')).toBeVisible()
    await expect(link).toHaveCount(0)
  } finally { release() }
  await page.getByLabel('Page orientation').selectOption('landscape')
  await create.press('Enter')
  await expect(page.getByRole('heading', { name: 'Verified PDF' })).toBeVisible()
  const pending = page.waitForEvent('download')
  await link.click()
  const download = await pending
  const dir = await mkdtemp(join(tmpdir(), 'csv-cancel-retry-'))
  try {
    const path = join(dir, 'out.pdf')
    await download.saveAs(path)
    execFileSync('python3', ['-c', `
import pymupdf, sys
doc = pymupdf.open(sys.argv[1])
assert len(doc)==1
page=doc[0]
assert abs(page.rect.width-841.89)<.02 and abs(page.rect.height-595.28)<.02
assert page.get_text().splitlines()==['A','B','Grüße','=5+7']
`, path], { stdio: 'pipe' })
  } finally { await rm(dir, { recursive: true, force: true }) }
})
