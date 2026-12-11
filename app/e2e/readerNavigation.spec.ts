import { expect, test } from '@playwright/test'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString, StandardFonts, degrees } from 'pdf-lib'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { execFileSync } from 'node:child_process'

const N = PDFName.of
async function fixture(unsupported = false) {
  const d = await PDFDocument.create(), font = await d.embedFont(StandardFonts.Helvetica)
  const p1 = d.addPage([300, 410]), p2 = d.addPage([500, 300])
  p2.setCropBox(10, 20, 440, 260); p2.setRotation(degrees(90))
  p1.drawText('Reader navigation page one', { x: 30, y: 80, font })
  p2.drawText('Reader navigation page two', { x: 30, y: 80, font })
  const root = d.context.obj({ Type: 'Outlines', Count: 1 }), parent = d.context.register(root)
  const first = d.context.register(d.context.obj({ Title: PDFString.of('Original bookmark'), Parent: parent, Dest: [p2.ref, N('Fit')] }))
  root.set(N('First'), first); root.set(N('Last'), first); d.catalog.set(N('Outlines'), parent)
  if (unsupported) p1.node.set(N('Annots'), d.context.obj([d.context.register(d.context.obj({
    Type: 'Annot', Subtype: 'Link', Rect: [10, 20, 100, 50], A: { S: 'URI', URI: PDFString.of('ftp://example.invalid/') },
  }))]))
  return Buffer.from(await d.save())
}

test.beforeEach(async ({ page }) => {
  page.on('pageerror', failure => { throw failure })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.hostname !== '127.0.0.1' && !['blob:', 'data:', 'about:'].includes(url.protocol)) throw new Error(`External request: ${url.origin}`)
    return route.continue()
  })
})

test('lazy navigation panel edits a copy and places a rotated link without network access', async ({ page }, info) => {
  const chunks: string[] = []
  page.on('request', request => chunks.push(new URL(request.url()).pathname))
  await page.goto('reader/')
  await page.locator('input[type=file]').setInputFiles({ name: 'navigation.pdf', mimeType: 'application/pdf', buffer: await fixture() })
  const opener = page.getByRole('button', { name: 'Bookmarks and links', exact: true })
  await expect(opener).toBeVisible()
  expect(chunks.filter(url => url.includes('ReaderNavigationPanel'))).toHaveLength(0)
  await opener.click()
  const panel = page.getByRole('region', { name: 'PDF bookmarks and links' })
  await expect(panel.getByText('Original bookmark', { exact: true })).toBeVisible()
  expect(chunks.filter(url => url.includes('ReaderNavigationPanel') && url.endsWith('.js'))).toHaveLength(1)
  await panel.getByRole('button', { name: 'Go to page 2', exact: true }).click()
  await expect(page.getByLabel('Page', { exact: true })).toHaveValue('2')
  await panel.getByRole('button', { name: 'Edit bookmark', exact: true }).click()
  await panel.getByLabel('Bookmark title', { exact: true }).fill('Renamed bookmark')
  await panel.getByRole('button', { name: 'Apply to copy', exact: true }).click()
  await expect(panel.getByRole('status')).toContainText('Updated copy ready')
  await expect(panel.getByText('Renamed bookmark', { exact: true })).toBeVisible()
  await panel.getByRole('combobox', { name: 'Change', exact: true }).selectOption('append-link')
  await expect(panel.getByLabel('Page containing the link', { exact: true })).toHaveValue('2')
  await panel.getByRole('combobox', { name: 'Destination type', exact: true }).selectOption('url')
  await panel.getByLabel('Web address', { exact: true }).fill('ftp://example.invalid/')
  await panel.getByRole('button', { name: 'Apply to copy', exact: true }).click()
  await expect(panel.getByRole('alert')).toContainText('absolute HTTP(S) URL')
  const url = 'https://example.invalid/a(b)?q=%20#note'
  await panel.getByLabel('Web address', { exact: true }).fill(url)
  await panel.getByRole('button', { name: 'Apply to copy', exact: true }).click()
  await expect(panel.getByRole('status')).toContainText('Updated copy ready')
  await panel.getByRole('button', { name: 'Embedded links (1)', exact: true }).click()
  await expect(panel.getByText(url, { exact: true })).toBeVisible()
  await expect(panel.locator('a')).toHaveCount(0)
  const waiting = page.waitForEvent('download')
  await panel.getByRole('button', { name: 'Download navigation copy', exact: true }).click()
  const download = await waiting
  expect(download.suggestedFilename()).toBe('navigation-navigation.pdf')
  const output = info.outputPath('navigation.pdf')
  await download.saveAs(output)
  const pdf = await PDFDocument.load(await readFile(output))
  const link = pdf.getPage(1).node.lookup(N('Annots'), PDFArray).lookup(0, PDFDict)
  expect(link.lookup(N('Rect'), PDFArray).asArray().map(n => Number(n.toString()))).toEqual([54, 46, 98, 124])
  execFileSync('python3', ['-c', "import pymupdf,sys; d=pymupdf.open(sys.argv[1]); assert d.get_toc()==[[1,'Renamed bookmark',2]] and d[1].rotation==90 and 'page two' in d[1].get_text(); x=d[1].get_links()[0]; assert x['uri']==sys.argv[2] and x['from']==pymupdf.Rect(26,44,104,88)", output, url])
  await expect(page.locator('.file-row .file-name')).toHaveText('navigation.pdf')
  await opener.click()
  await expect(panel).not.toBeVisible()
  await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await expect(panel).toHaveCount(0)
})

test('unsupported navigation does not imply there are no links or stop the reader', async ({ page }) => {
  await page.goto('reader/')
  await page.locator('input[type=file]').setInputFiles({ name: 'unsupported.pdf', mimeType: 'application/pdf', buffer: await fixture(true) })
  await page.getByRole('button', { name: 'Bookmarks and links', exact: true }).click()
  const panel = page.getByRole('region', { name: 'PDF bookmarks and links' })
  await expect(panel.getByRole('alert')).toContainText('unavailable for this PDF')
  await expect(panel.getByRole('button', { name: 'Apply to copy', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await expect(page.getByLabel('Page', { exact: true })).toHaveValue('2')
})

test('named local target, bookmark reorder and removal, and link removal survive independent readback', async ({ page }, info) => {
  const d = await PDFDocument.load(await fixture())
  const p1 = d.getPage(0), p2 = d.getPage(1)
  const root = d.catalog.lookup(N('Outlines'), PDFDict)
  const firstRef = root.get(N('First'))!
  const first = root.lookup(N('First'), PDFDict)
  const parent = d.catalog.get(N('Outlines'))!
  const named = PDFString.of('local-start')
  d.catalog.set(N('Names'), d.context.obj({ Dests: { Names: [named, { D: [p2.ref, N('Fit')] }] } }))
  first.set(N('Dest'), named)
  const childRef = d.context.register(d.context.obj({
    Title: PDFString.of('Nested bookmark'), Parent: firstRef, Dest: [p1.ref, N('Fit')],
  }))
  const secondRef = d.context.register(d.context.obj({
    Title: PDFString.of('Other bookmark'), Parent: parent, Prev: firstRef, Dest: [p1.ref, N('Fit')],
  }))
  first.set(N('First'), childRef); first.set(N('Last'), childRef); first.set(N('Next'), secondRef)
  first.set(N('Count'), d.context.obj(-1))
  root.set(N('Last'), secondRef); root.set(N('Count'), d.context.obj(2))
  p1.node.set(N('Annots'), d.context.obj([
    d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [10, 20, 100, 50], Dest: named })),
    d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [110, 110, 120, 120], Contents: PDFString.of('Keep this annotation') })),
  ]))
  const source = info.outputPath('navigation-original.pdf')
  const original = Buffer.from(await d.save())
  await mkdir(dirname(source), { recursive: true })
  await writeFile(source, original)
  await page.goto('reader/')
  await page.locator('input[type=file]').setInputFiles({ name: 'named-navigation.pdf', mimeType: 'application/pdf', buffer: original })
  await page.getByRole('button', { name: 'Bookmarks and links', exact: true }).click()
  const panel = page.getByRole('region', { name: 'PDF bookmarks and links' })
  await panel.getByRole('button', { name: 'Go to page 2', exact: true }).click()
  await expect(page.getByLabel('Page', { exact: true })).toHaveValue('2')
  const change = panel.getByRole('combobox', { name: 'Change', exact: true })
  const entry = panel.getByRole('combobox', { name: 'Entry', exact: true })
  const apply = panel.getByRole('button', { name: 'Apply to copy', exact: true })
  await change.selectOption('move-bookmark-up')
  await expect(apply).toBeDisabled()
  await change.selectOption('move-bookmark-down')
  await apply.click()
  await expect(panel.locator('.reader-nav-row strong')).toHaveText(['Other bookmark', 'Original bookmark', 'Nested bookmark'])
  await expect(change).toBeFocused()
  await change.selectOption('remove-bookmark')
  await entry.selectOption('2')
  await apply.click()
  await expect(panel.locator('.reader-nav-row strong')).toHaveText(['Other bookmark', 'Original bookmark'])
  await expect(change).toBeFocused()
  await change.selectOption('remove-link')
  await apply.click()
  await expect(panel.getByText('No embedded links in this PDF yet.')).toBeVisible()
  await expect(change).toBeFocused()
  const waiting = page.waitForEvent('download')
  await panel.getByRole('button', { name: 'Download navigation copy', exact: true }).click()
  const output = info.outputPath('navigation-managed.pdf')
  await (await waiting).saveAs(output)
  execFileSync('qpdf', ['--check', output])
  execFileSync('python3', ['-c', [
    'import pymupdf,sys',
    'd=pymupdf.open(sys.argv[1]); original=pymupdf.open(sys.argv[2])',
    "assert d.get_toc()==[[1,'Other bookmark',1],[1,'Original bookmark',2]],d.get_toc()",
    "assert d.resolve_names()==original.resolve_names() and d.resolve_names()['local-start']['page']==1",
    'assert original[0].get_links() and d[0].get_links()==[]',
    "assert [a.info['content'] for a in d[0].annots()]==['Keep this annotation']",
    'assert len(d)==len(original) and all((a.get_text(),a.cropbox,a.rotation)==(b.get_text(),b.cropbox,b.rotation) for a,b in zip(d,original))',
  ].join('\n'), output, source])
})
