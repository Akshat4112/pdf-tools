import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const fixture = { name: 'Café notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Grüße, café and €.') }
const route = 'candidates/txt-to-pdf.html'

test('actual local download retains heading, UTF-8 Latin, long text and page bounds', async ({ page, context }) => {
  const unexpected: string[] = []
  context.on('request', request => {
    const url = new URL(request.url())
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && request.method() === 'GET') return
    if (url.protocol !== 'blob:' && url.protocol !== 'data:') unexpected.push(request.method() + ' ' + request.url())
  })
  const marker = 'LongABC0123456789'
  const source = '\ufeffGrüße, café and €.\r\n' + marker.repeat(60) + '\r\n' +
    Array.from({ length: 70 }, (_, i) => 'Audit row ' + String(i + 1).padStart(3, '0')).join('\r\n')
  await page.goto(route)
  await page.getByLabel('Choose a .txt file').setInputFiles({ ...fixture, buffer: Buffer.from(source) })
  await page.getByLabel('Paper').selectOption('letter')
  await page.getByLabel('Optional heading').fill('Résumé – Gespräch')
  await page.getByRole('button', { name: 'Create PDF' }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Verified PDF' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Download PDF' })).toBeFocused()
  const pending = page.waitForEvent('download')
  await page.keyboard.press('Enter')
  const download = await pending
  expect(download.suggestedFilename()).toBe('Café notes.pdf')
  const dir = await mkdtemp(join(tmpdir(), 'txt-candidate-'))
  try {
    const file = join(dir, 'out.pdf')
    await download.saveAs(file)
    execFileSync('python3', ['-c', `
import pymupdf, sys
doc = pymupdf.open(sys.argv[1])
assert len(doc) == 2, len(doc)
chunks = []
for page in doc:
    assert page.rect.width == 612 and page.rect.height == 792
    assert not list(page.widgets()) and not list(page.annots()) and not page.get_links()
    assert any("ToUnicode" in doc.xref_object(f[0]) for f in page.get_fonts())
    for block in page.get_text("dict")["blocks"]:
        for line in block.get("lines", []):
            for span in line["spans"]:
                x0,y0,x1,y1 = span["bbox"]
                assert 40 <= x0 < x1 <= 572 and 39 <= y0 < y1 <= 752, span
    chunks.append(page.get_text())
text="".join(chunks)
assert "Résumé – Gespräch" in text and "Grüße, café and €." in text
assert [f"Audit row {i:03d}" for i in range(1,71)] == [x for x in text.splitlines() if x.startswith("Audit row ")]
assert "LongABC0123456789" * 60 in text.replace("\\n", "")
`, file], { stdio: 'pipe' })
  } finally { await rm(dir, { recursive: true, force: true }) }
  expect(unexpected).toEqual([])
})

test('rejects invalid selections and glyphs; changing settings clears the previous download', async ({ page }) => {
  await page.goto(route)
  const picker = page.getByLabel('Choose a .txt file')
  await picker.setInputFiles({ ...fixture, name: 'wrong.csv' })
  await expect(page.getByRole('alert')).toHaveText(/Choose a non-empty .txt/)
  await expect(page.getByRole('button', { name: 'Create PDF' })).toBeDisabled()
  await picker.setInputFiles({ ...fixture, buffer: Buffer.from('No emoji 😀') })
  await page.getByRole('button', { name: 'Create PDF' }).click()
  await expect(page.getByRole('alert')).toHaveText(/U\+1F600/)
  await expect(page.getByRole('link', { name: 'Download PDF' })).toHaveCount(0)
  await picker.setInputFiles(fixture)
  await page.getByRole('button', { name: 'Create PDF' }).click()
  await expect(page.getByRole('link', { name: 'Download PDF' })).toBeVisible()
  await page.getByLabel('Paper').selectOption('letter')
  await expect(page.getByRole('link', { name: 'Download PDF' })).toHaveCount(0)
})

test('cancellation stops a pending worker and keeps the selected file for retry', async ({ page, context }) => {
  let release!: () => void
  const pause = new Promise<void>(resolve => { release = resolve })
  await context.route('**/assets/txtWorker-*.js', async route => {
    await pause
    await route.continue().catch(() => undefined)
  }, { times: 1 })
  await page.goto(route)
  await page.getByLabel('Choose a .txt file').setInputFiles(fixture)
  await page.getByRole('button', { name: 'Create PDF' }).click()
  const cancel = page.getByRole('button', { name: 'Cancel conversion' })
  try {
    await expect(cancel).toBeFocused()
    await cancel.press('Enter')
    await expect(page.getByRole('status')).toContainText('cancelled')
    await expect(page.getByRole('button', { name: 'Create PDF' })).toBeFocused()
    await expect(page.getByRole('link', { name: 'Download PDF' })).toHaveCount(0)
  } finally { release() }
  await page.getByRole('button', { name: 'Create PDF' }).click()
  await expect(page.getByRole('link', { name: 'Download PDF' })).toBeVisible()
})

test('cancelling an active TXT verification never offers stale bytes and the same input retries', async ({ page, context }) => {
  // Unlike the pending-worker case, this request is only made after the TXT
  // worker generated real PDF bytes and told the workspace to verify them.
  let enteredVerifier = false
  let releaseVerifier!: () => void
  const pause = new Promise<void>(resolve => { releaseVerifier = resolve })
  let finishVerifier!: () => void
  const released = new Promise<void>(resolve => { finishVerifier = resolve })
  await context.route('**/assets/pdf.worker.min.mjs', async asset => {
    enteredVerifier = true
    await pause
    // Cancelling may already have destroyed this worker's request.
    try { await asset.continue().catch(() => undefined) }
    finally { finishVerifier() }
  }, { times: 1 })

  await page.goto(route)
  const create = page.getByRole('button', { name: 'Create PDF' })
  const cancel = page.getByRole('button', { name: 'Cancel conversion' })
  const link = page.getByRole('link', { name: 'Download PDF' })
  const heading = page.getByLabel('Optional heading')
  try {
    await page.getByLabel('Choose a .txt file').setInputFiles(fixture)
    await heading.fill('Cancelled heading')
    await create.click()
    await expect.poll(() => enteredVerifier).toBe(true)
    await expect(cancel).toBeFocused()
    await expect(link).toHaveCount(0)
    await cancel.press('Enter')
    await expect(create).toBeFocused()
    await expect(page.getByRole('status')).toContainText('cancelled')
    await expect(page.getByText('Selected: Café notes.txt')).toBeVisible()
    await expect(page.getByRole('alert')).toBeEmpty()
    await expect(link).toHaveCount(0)
  } finally { releaseVerifier() }

  await released
  await expect(page.getByRole('status')).toContainText('cancelled')
  await expect(link).toHaveCount(0)

  await heading.fill('Retried heading')
  await create.press('Enter')
  await expect(page.getByRole('heading', { name: 'Verified PDF' })).toBeVisible()
  const pending = page.waitForEvent('download')
  await link.click()
  const download = await pending
  expect(download.suggestedFilename()).toBe('Café notes.pdf')
  const dir = await mkdtemp(join(tmpdir(), 'txt-cancel-retry-'))
  try {
    const file = join(dir, 'result.pdf')
    await download.saveAs(file)
    execFileSync('python3', ['-c', `
import pymupdf, sys
doc = pymupdf.open(sys.argv[1])
assert len(doc) == 1
text = doc[0].get_text()
assert "Retried heading" in text and "Grüße, café and €." in text
assert "Cancelled heading" not in text
`, file], { stdio: 'pipe' })
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('all 197 currently supported simple Latin and punctuation glyphs survive an actual PDF download', async ({ page }) => {
  // The trusted bundled font's intersection with the admitted script-policy
  // ranges. A font/policy change requires inspecting any changed coverage.
  // WebKit can provide a stream reader but no async iterator. Exercise the
  // same genuine all-glyph download under that capability boundary.
  await page.addInitScript(() => { Object.defineProperty(ReadableStream.prototype, Symbol.asyncIterator, { value: undefined, configurable: true }) })
  const ranges = [[0x20,0x7e],[0xa0,0xac],[0xae,0xff],[0x2013,0x2014],[0x2018,0x2019],[0x201c,0x201d],[0x20ac,0x20ac]]
  const codepoints = ranges.flatMap(([first,last]) => Array.from({ length: last-first+1 }, (_,i) => first+i))
  expect(codepoints).toHaveLength(197)
  const source = codepoints.map(cp => `MARK${cp.toString(16).padStart(4,'0')}|${String.fromCodePoint(cp)}|END`).join('\n')
  await page.goto(route)
  await page.getByLabel('Choose a .txt file').setInputFiles({ ...fixture, buffer: Buffer.from(source) })
  await page.getByRole('button', { name: 'Create PDF' }).click()
  await expect(page.getByRole('heading', { name: 'Verified PDF' })).toBeVisible()
  const pending = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download PDF' }).click()
  const download = await pending
  const dir = await mkdtemp(join(tmpdir(), 'txt-glyph-readback-'))
  try {
    const file = join(dir, 'glyphs.pdf')
    await download.saveAs(file)
    execFileSync('python3', ['-c', `
import pymupdf, sys, re, json
doc = pymupdf.open(sys.argv[1])
for page in doc:
    assert any('ToUnicode' in doc.xref_object(f[0]) for f in page.get_fonts())
    for block in page.get_text('dict')['blocks']:
        for line in block.get('lines', []):
            for span in line['spans']:
                x0,y0,x1,y1=span['bbox']
                assert 40 <= x0 < x1 <= page.rect.width-40 and 39 <= y0 < y1 <= page.rect.height-39, span
rows = re.findall(r'MARK([0-9a-f]{4})\\|(.*?)\\|END', ''.join(p.get_text() for p in doc))
expected = [(cp, chr(cp)) for cp in json.loads(sys.argv[2])]
assert [(int(cp,16), value) for cp,value in rows] == expected, rows
`, file, JSON.stringify(codepoints)], { stdio: 'pipe' })
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('same-page-count output with mismatched intended text fails closed and never downloads', async ({ page }) => {
  await page.addInitScript(() => {
    const OriginalWorker = globalThis.Worker
    class MismatchWorker extends OriginalWorker {
      constructor(scriptURL: string | URL, options?: WorkerOptions) {
        super(scriptURL, options)
        // Test the independent content gate without modifying the worker's PDF
        // bytes/page count. Only the TXT candidate result manifest is altered.
        if (String(scriptURL).includes('txtWorker-')) this.addEventListener('message', event => {
          if (event.data?.ok && Array.isArray(event.data.result?.expectedPageText)) {
            event.data.result.expectedPageText[0] += 'unexpected text'
          }
        })
      }
    }
    globalThis.Worker = MismatchWorker
  })
  await page.goto(route)
  await page.getByLabel('Choose a .txt file').setInputFiles(fixture)
  await page.getByRole('button', { name: 'Create PDF' }).click()
  await expect(page.getByRole('alert')).toHaveText('The PDF did not pass verification. No file was made available.')
  await expect(page.getByRole('link', { name: 'Download PDF' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Create PDF' })).toBeFocused()
})

test('malformed first worker response fails closed and the same selected input retries', async ({ page }) => {
  await page.addInitScript(() => {
    const OriginalWorker = globalThis.Worker
    let corruptNext = true
    class CorruptWorker extends OriginalWorker {
      constructor(scriptURL: string | URL, options?: WorkerOptions) {
        super(scriptURL, options)
        if (corruptNext && String(scriptURL).includes('txtWorker-')) {
          corruptNext = false
          this.addEventListener('message', event => {
            if (event.data?.ok) delete event.data.result
          })
        }
      }
    }
    globalThis.Worker = CorruptWorker
  })
  await page.goto(route)
  await page.getByLabel('Choose a .txt file').setInputFiles(fixture)
  const create = page.getByRole('button', { name: 'Create PDF' })
  await create.click()
  await expect(page.getByRole('alert')).toHaveText('The PDF did not pass verification. No file was made available.')
  await expect(page.getByRole('link', { name: 'Download PDF' })).toHaveCount(0)
  await expect(create).toBeFocused()
  await create.click()
  await expect(page.getByRole('link', { name: 'Download PDF' })).toBeVisible()
})
