import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { PDFDocument } from 'pdf-lib'

async function configure(page: Page, tool: 'merge' | 'split') {
  await page.goto(`${tool}/`)
  const buffer = await readFile('../fixtures/pdf/F-001-plain-text-3p.pdf')
  await page.locator('input[type="file"]').setInputFiles(tool === 'merge'
    ? [{ name: 'first.pdf', mimeType: 'application/pdf', buffer }, { name: 'second.pdf', mimeType: 'application/pdf', buffer }]
    : { name: 'source.pdf', mimeType: 'application/pdf', buffer })
  await expect(page.locator('.file-row')).toHaveCount(tool === 'merge' ? 2 : 1)
  if (tool === 'split') await page.getByRole('textbox', { name: 'Ranges (comma separated)' }).fill('1, 2-3')
  const run = page.getByRole('button', { name: tool === 'merge' ? 'Merge PDFs' : 'Split PDF', exact: true })
  await expect(run).toBeEnabled()
  return run
}

for (const tool of ['merge', 'split'] as const) {
  test(`PT-UI-006 ${tool}: cancel delayed work and discard late completion`, async ({ page }) => {
    await page.addInitScript(() => {
      const urls = new Set<string>()
      const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
      URL.createObjectURL = blob => { const url = create(blob); urls.add(url); return url }
      URL.revokeObjectURL = url => { urls.delete(url); revoke(url) }
      Object.assign(window, { cancelledSessionUrls: () => urls.size })
    })
    const workers = new Set<import('@playwright/test').Worker>()
    page.on('worker', worker => { workers.add(worker); worker.on('close', () => workers.delete(worker)) })
    const requests: Array<{ url: string; method: string }> = []
    const errors: string[] = []
    page.on('request', request => requests.push({ url: request.url(), method: request.method() }))
    page.on('pageerror', error => errors.push(error.message))
    const run = await configure(page, tool)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let blocked = 0
    await page.route('**/assets/pdf.worker.min.mjs', async route => { blocked++; await gate; await route.continue() })
    try {
      await run.click()
      await expect.poll(() => blocked).toBeGreaterThan(0)
      const processing = page.getByRole('region', { name: 'Processing', exact: true })
      await expect(processing).toBeVisible()
      await expect(processing.getByRole('heading')).toBeFocused()
      await expect(processing.getByRole('progressbar')).toHaveAccessibleName(tool === 'merge' ? 'Merging your PDFs' : 'Splitting your PDF')
      await expect(page.getByRole('region', { name: 'Results', exact: true })).toHaveCount(0)
      await page.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(page.getByRole('status', { name: 'Cancelled', exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Cancelled', exact: true })).toBeFocused()
      await page.getByRole('button', { name: 'Adjust settings', exact: true }).click()
      await expect(page.locator('.file-row')).toHaveCount(tool === 'merge' ? 2 : 1)
      if (tool === 'split') await expect(page.getByRole('textbox', { name: 'Ranges (comma separated)' })).toHaveValue('1, 2-3')
      await expect(run).toBeEnabled()
    } finally { release() }
    await page.unrouteAll({ behavior: 'wait' })
    await run.click()
    const result = page.getByRole('region', { name: 'Results', exact: true })
    await expect(result).toBeVisible()
    await expect(result.getByRole('heading')).toBeFocused()
    await page.getByRole('button', { name: 'Start over', exact: true }).click()
    await expect(page.locator('.file-row')).toHaveCount(0)
    await expect(result).toHaveCount(0)
    await expect(run).toBeDisabled()
    await expect.poll(() => page.evaluate(() => (window as unknown as { cancelledSessionUrls(): number }).cancelledSessionUrls())).toBe(0)
    await expect.poll(() => workers.size).toBe(0)
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
    const origin = new URL(page.url()).origin
    expect(requests.filter(request => !['GET', 'HEAD'].includes(request.method) ||
      (/^https?:/.test(request.url) && new URL(request.url).origin !== origin) ||
      /(?:first|second|source)\.pdf/i.test(request.url))).toEqual([])
    expect(errors).toEqual([])
  })
}

test('PT-UI-006 split: recompute range edits without reparsing and invalidate plan on new input', async ({ page }) => {
  const run = await configure(page, 'split')
  const field = page.getByRole('textbox', { name: 'Ranges (comma separated)' })
  const preview = page.getByRole('region', { name: 'Preview', exact: true })
  const results = page.getByRole('region', { name: 'Results', exact: true })
  const downloads = page.getByRole('button', { name: /^Download / })
  await expect(page.getByText('Parts: 1, 2–3', { exact: true })).toBeVisible()
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let blocked = 0
  let workersStarted = 0
  page.on('worker', () => { workersStarted++ })
  await page.route('**/assets/pdf.worker.min.mjs', async route => { blocked++; await gate; await route.continue() })
  const replacement = await PDFDocument.create()
  for (let n = 1; n <= 4; n++) replacement.addPage().drawText(`REPLACEMENT PAGE ${n}`)
  try {
    await field.fill('1-2, 3')
    await expect(run).toBeEnabled()
    await expect(page.getByText('Parts: 1–2, 3', { exact: true })).toBeVisible()
    await expect(page.getByText('Parts: 1, 2–3', { exact: true })).toHaveCount(0)
    await field.fill('1, 4')
    await expect(run).toBeDisabled()
    await expect(preview).toContainText("Range '4' is not valid for a 3-page document.")
    await expect(page.getByText('Parts: 1–2, 3', { exact: true })).toHaveCount(0)
    await field.fill('1-2, 3')
    await expect(run).toBeEnabled()
    await expect(page.getByText('Parts: 1–2, 3', { exact: true })).toBeVisible()
    expect(blocked).toBe(0)
    expect(workersStarted).toBe(0)
    // New input genuinely needs a new worker. Hold its response while proving
    // old preview cannot be used, even when the requested range subsequently changes.
    await page.locator('input[type="file"]').setInputFiles({
      name: 'replacement.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await replacement.save()),
    })
    await expect.poll(() => blocked).toBeGreaterThan(0)
    await expect(page.locator('.file-row')).toHaveCount(1)
    await expect(page.locator('.file-row')).toContainText('replacement.pdf')
    await expect(run).toBeDisabled()
    await expect(preview).toContainText('Reading the document')
    await expect(page.getByText('Parts: 1–2, 3', { exact: true })).toHaveCount(0)
    await field.fill('1, 4')
    await expect(run).toBeDisabled()
    await expect(preview).toContainText('Reading the document')
    await expect(results).toHaveCount(0)
    await expect(downloads).toHaveCount(0)
  } finally { release() }
  await page.unrouteAll({ behavior: 'wait' })
  await expect(run).toBeEnabled()
  await expect(preview).toContainText('2 files from a 4-page document')
  await expect(page.getByText('Parts: 1, 4', { exact: true })).toBeVisible()
  await expect(page.getByText('Parts: 1–2, 3', { exact: true })).toHaveCount(0)
  await run.click()
  await expect(results).toBeVisible()
  const pending = page.waitForEvent('download')
  await downloads.click()
  const download = await pending
  execFileSync('python3', ['-c', `
import pymupdf,zipfile,sys
with zipfile.ZipFile(sys.argv[1]) as archive:
    assert archive.testzip() is None
    assert len(archive.namelist()) == 2
    for name,n in zip(archive.namelist(),[1,4]):
        with pymupdf.open(stream=archive.read(name),filetype='pdf') as pdf:
            assert len(pdf)==1
            assert pdf[0].get_text().strip() == f"REPLACEMENT PAGE {n}"
`, (await download.path())!], {stdio:'pipe'})
  await page.getByRole('button', {name:'Start over',exact:true}).click()
  await expect(results).toHaveCount(0)
  await expect(downloads).toHaveCount(0)
  await expect(run).toBeDisabled()
})

test('PT-UI-006 merge: recover from failure, show actual size and revoke reused URLs', async ({ page }) => {
  await page.addInitScript(() => {
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
    const urls = new Set<string>()
    URL.createObjectURL = blob => { const url = create(blob); urls.add(url); return url }
    URL.revokeObjectURL = url => { urls.delete(url); revoke(url) }
    Object.assign(window, { testOutputUrls: () => urls.size })
  })
  const workers = new Set<import('@playwright/test').Worker>()
  page.on('worker', worker => { workers.add(worker); worker.on('close', () => workers.delete(worker)) })
  const requests: Array<{ url: string; method: string }> = []
  const errors: string[] = []
  page.on('request', request => requests.push({ url: request.url(), method: request.method() }))
  page.on('pageerror', error => errors.push(error.message))
  const run = await configure(page, 'merge')
  await page.locator('input[type="file"]').setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nnot a PDF body\n%%EOF') })
  await expect(page.locator('.file-row')).toHaveCount(3)
  await run.click()
  const failure = page.getByRole('alert', { name: 'Something went wrong', exact: true })
  await expect(failure).toBeVisible()
  await expect(failure.getByRole('heading')).toBeFocused()
  await expect(page.locator('.btn-download')).toHaveCount(0)
  await failure.getByRole('button', { name: 'Review settings', exact: true }).click()
  await expect(page.locator('.file-row')).toHaveCount(3)
  await page.getByRole('button', { name: 'Remove this file: broken.pdf', exact: true }).click()
  await expect(page.locator('.file-row')).toHaveCount(2)
  await run.click()
  const result = page.getByRole('region', { name: 'Results', exact: true })
  await expect(result).toBeVisible()
  const urls = () => page.evaluate(() => (window as unknown as { testOutputUrls(): number }).testOutputUrls())
  const before = await urls()
  for (let index = 0; index < 2; index++) {
    const received = page.waitForEvent('download')
    await result.getByRole('button', { name: /^Download / }).click()
    const download = await received
    const size = (await readFile((await download.path())!)).byteLength
    await expect(result.locator('.file-size')).toHaveAttribute('title', `${size.toLocaleString('en-US')} bytes`)
    expect(await urls()).toBe(before + 1)
  }
  await result.getByRole('button', { name: 'Adjust settings', exact: true }).click()
  expect(await urls()).toBe(before)
  await expect(result).toHaveCount(0)
  await expect(run).toBeEnabled()
  await run.click()
  await expect(result).toBeVisible()
  await result.getByRole('button', { name: 'Start over', exact: true }).click()
  await expect(page.locator('.file-row')).toHaveCount(0)
  await expect(result).toHaveCount(0)
  await expect.poll(urls).toBe(0)
  await expect.poll(() => workers.size).toBe(0)
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
  const origin = new URL(page.url()).origin
  expect(requests.filter(request => !['GET', 'HEAD'].includes(request.method) ||
    (/^https?:/.test(request.url) && new URL(request.url).origin !== origin) ||
    ['first.pdf', 'second.pdf', 'broken.pdf'].some(name => request.url.toLowerCase().includes(name)))).toEqual([])
  expect(errors).toEqual([])
})

test('PT-UI-006 result actions remain reachable at 320px in both themes', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const run = await configure(page, 'merge')
  await run.click()
  const result = page.getByRole('region', { name: 'Results', exact: true })
  await expect(result).toBeVisible()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    for (const button of await result.getByRole('button').all()) {
      await button.focus()
      await expect(button).toBeFocused()
      const box = await button.boundingBox()
      expect(box!.width).toBeGreaterThanOrEqual(44)
      expect(box!.height).toBeGreaterThanOrEqual(44)
    }
  }
  await result.getByRole('button', { name: 'Back to all tools', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'PDF tools that work in your browser.' })).toBeVisible()
})
