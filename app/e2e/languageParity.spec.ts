import { test, expect, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeTextRuleFixture, textRuleSplitLines } from '../src/__tests__/textRuleFixtures'
import { makeBlankReviewFixture, EXPECTED_RETAINED } from './helpers/blankPageFixtures'
import { png } from '../src/__tests__/imageFixtures'
import german from '../src/germanUi'
import { SITE_BASE, siteHref } from '../src/lib/siteConfig'

const publishedPairs = [
  { path: '', staticEn: 'Free PDF tools in your browser', staticDe: 'PDF-Tools direkt im Browser verwenden' },
  { path: 'merge/', staticEn: 'Merge PDF', staticDe: 'PDF-Dateien zusammenfügen', run: ['Merge PDFs', 'PDFs zusammenfügen'] },
  { path: 'split/', staticEn: 'Split PDF', staticDe: 'PDF in mehrere Dateien aufteilen', run: ['Split PDF', 'PDF teilen'] },
  { path: 'rotate/', staticEn: 'Rotate PDF', staticDe: 'PDF-Seiten drehen', run: ['Create rotated copy', 'Gedrehte Kopie erstellen'] },
  { path: 'delete-pages/', staticEn: 'Delete pages', staticDe: 'Seiten aus einem PDF entfernen', run: ['Create copy without selected pages', 'Kopie ohne markierte Seiten erstellen'] },
  { path: 'extract-pages/', staticEn: 'Extract pages', staticDe: 'Ausgewählte PDF-Seiten extrahieren', run: ['Extract pages', 'Ausgewählte Seiten extrahieren'] },
  { path: 'organize/', staticEn: 'Organize PDF', staticDe: 'PDF-Seiten organisieren', run: ['Create organized copy', 'Organisierte PDF-Kopie erstellen'] },
  { path: 'images-to-pdf/', staticEn: 'JPG/PNG to PDF', staticDe: 'JPG und PNG in PDF umwandeln', run: ['Create PDF', 'PDF erstellen'] },
  { path: 'pdf-to-jpg/', staticEn: 'PDF to JPG', staticDe: 'PDF-Seiten als JPG exportieren', run: ['Create images', 'JPG-Bilder erstellen'] },
] as const

type ToolPath = Exclude<typeof publishedPairs[number]['path'], ''>
const choose = (page: Page) => page.locator('input[type=file]')
const exactButton = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const localePath = (path: string, de: boolean) => de ? `de/${path}` : path || './'

async function pdfOfWidths(widths: readonly number[]) {
  const document = await PDFDocument.create()
  for (const width of widths) document.addPage([width, 400])
  return Buffer.from(await document.save())
}
// Exact dictionary-key gate for known English fallbacks; not a language detector.
// Compare visible text and author-supplied accessible labels, titles and placeholder
// text; explicit English alternatives/technical terms have narrow exemptions.
const normalize = (value: string) => value.replace(/\s+/gu, ' ').trim()
const knownEnglish = new Set(Object.entries(german).flatMap(([en, de]) =>
  normalize(en) !== normalize(de) ? [normalize(en)] : []))
const technicalExceptions = new Set(['English', 'English version', 'Open Source', 'Open source', 'Letter'])
async function knownEnglishFallbacks(page: Page) {
  const visible = await page.evaluate(() => {
    const values = new Set<string>()
    const add = (value: string | null | undefined) => { if (value) values.add(value.replace(/\s+/gu, ' ').trim()) }
    for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
      if (el.closest('script,style,[hidden],[aria-hidden="true"]') || el.closest('[lang]')?.getAttribute('lang')?.startsWith('en')) continue
      const style = getComputedStyle(el)
      const option = el instanceof HTMLOptionElement && el.parentElement?.getClientRects().length
      if ((!el.getClientRects().length && !option) || style.visibility === 'hidden' || style.display === 'none') continue
      for (const node of el.childNodes) if (node.nodeType === Node.TEXT_NODE) add(node.textContent)
      if (el.matches('button,label,p,h1,h2,h3,h4,h5,h6,li,option,a,[role="status"],[role="alert"]')) add(el.innerText || el.textContent)
      for (const attr of ['aria-label', 'aria-valuetext', 'title', 'placeholder', 'alt']) add(el.getAttribute(attr))
    }
    return [...values]
  })
  return visible.filter(value => knownEnglish.has(value) && !technicalExceptions.has(value))
}
async function assertNoKnownEnglishFallback(page: Page, state: string) {
  expect(await knownEnglishFallbacks(page), `Known untranslated English keys: ${state}`).toEqual([])
}

const sourceName = 'synthetic-parity-A.pdf'
const secondName = 'synthetic-parity-B.pdf'
const rasterName = 'synthetic-parity.png'

async function loadAndConfigure(page: Page, path: ToolPath, de: boolean) {
  const pdfA = { name: sourceName, mimeType: 'application/pdf', buffer: await pdfOfWidths([300, 310, 320]) }
  if (path === 'images-to-pdf/') {
    await choose(page).setInputFiles({ name: rasterName, mimeType: 'image/png', buffer: Buffer.from(png(80, 40)) })
    await expect(page.getByRole('region', { name: de ? 'Vorschau des Seitenlayouts' : 'Page layout previews', exact: true })).toBeVisible()
    return
  }
  if (path === 'merge/') {
    await choose(page).setInputFiles([pdfA, { name: secondName, mimeType: 'application/pdf', buffer: await pdfOfWidths([330]) }])
    return
  }
  await choose(page).setInputFiles(pdfA)
  if (path === 'split/') {
    await page.getByRole('radio', { name: de ? /Eine Datei pro Seite/ : /One file per page/ }).check()
  } else if (path === 'rotate/') {
    await page.locator('.page-pick').first().press('Space')
    await exactButton(page, de ? 'Ausgewählte nach rechts drehen' : 'Rotate selected right').press('Enter')
  } else if (path === 'extract-pages/') {
    await page.locator('#page-selection').fill('3, 1')
  } else if (path === 'delete-pages/') {
    await page.locator('#page-selection').fill('2')
    await expect(exactButton(page, de ? 'Kopie ohne markierte Seiten erstellen' : 'Create copy without selected pages')).toBeDisabled()
    await page.locator('.page-delete-confirmation input[type=checkbox]').check()
  } else if (path === 'organize/') {
    await exactButton(page, de ? 'Seite an Position 3 früher platzieren' : 'Move earlier at position 3').press('Enter')
  } else if (path === 'pdf-to-jpg/') {
    await page.getByRole('textbox', { name: de ? 'Umzuwandelnde Seiten' : 'Pages to convert', exact: true }).fill('3, 1')
  }
}

async function verifyDownloadedStructure(path: ToolPath, bytes: Uint8Array) {
  if (path === 'split/' || path === 'pdf-to-jpg/') {
    const zip = new ZipReader(new Uint8ArrayReader(bytes))
    try {
      const entries = await zip.getEntries()
      const split = path === 'split/'
      expect(entries).toHaveLength(split ? 3 : 2)
      if (!split) expect(entries.map(entry => entry.filename)).toEqual([
        'synthetic-parity-A-page-3.jpg', 'synthetic-parity-A-page-1.jpg',
      ])
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]
        if (entry.directory) throw new Error('Unexpected directory in export')
        const output = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true })
        if (split) {
          const document = await PDFDocument.load(output)
          expect(document.getPages().map(page => page.getWidth())).toEqual([300 + 10 * i])
        } else {
          expect([...output.subarray(0, 3)]).toEqual([255, 216, 255])
        }
      }
    } finally { await zip.close() }
    return
  }
  const doc = await PDFDocument.load(bytes)
  if (path === 'images-to-pdf/') {
    expect(doc.getPageCount()).toBe(1)
    return
  }
  const expectedWidths = {
    'merge/': [300, 310, 320, 330],
    'rotate/': [300, 310, 320],
    'delete-pages/': [300, 320],
    'extract-pages/': [320, 300],
    'organize/': [300, 320, 310],
  }
  expect(doc.getPages().map(page => page.getWidth())).toEqual(expectedWidths[path])
  if (path === 'rotate/') expect(doc.getPages().map(page => page.getRotation().angle)).toEqual([90, 0, 0])
}

test('PT-IMP-002 published English and German no-JS copy remains readable and locale-specific', async ({ browser, baseURL }) => {
  test.setTimeout(120_000)
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false })
  try {
    const page = await context.newPage()
    for (const pair of publishedPairs) {
      for (const de of [false, true]) {
        await test.step(`${de ? 'de' : 'en'}/${pair.path}`, async () => {
          expect((await page.goto(localePath(pair.path, de)))?.status()).toBe(200)
          await expect(page.locator('html')).toHaveAttribute('lang', de ? 'de' : 'en')
          const article = page.locator('noscript')
          await expect(article.locator('h1')).toHaveText(de ? pair.staticDe : pair.staticEn)
          await expect(article.locator('h1')).toBeVisible()
          if (de && !pair.path) {
            await expect(article.getByRole('heading', { name: 'Verfügbare PDF-Werkzeuge', exact: true })).toBeVisible()
            await expect(article.getByRole('link', { name: 'English version', exact: true })).toHaveAttribute('href', SITE_BASE)
          } else {
            await expect(article.getByText(de ? /Aktiviere JavaScript/ : /JavaScript is required/).first()).toBeVisible()
          }
          if (de) {
            await expect(article.getByText('JavaScript is required to process files locally.', { exact: true })).toHaveCount(0)
            await expect(article.getByRole('link', { name: 'English version', exact: true }))
              .toHaveAttribute('href', siteHref(pair.path))
            await assertNoKnownEnglishFallback(page, `no-JS ${pair.path}`)
          } else {
            const german = article.getByRole('link', { name: 'Deutsche Version', exact: true })
            await expect(german).toBeVisible()
            await expect(german).toHaveAttribute('lang', 'de')
            await expect(german).toHaveAttribute('hreflang', 'de')
            await expect(german).toHaveAttribute('href', siteHref('de/' + pair.path))
            await german.focus()
            await expect(german).toBeFocused()
            await german.press('Enter')
            await expect(page).toHaveURL(new URL(localePath(pair.path, true), baseURL).href)
            await expect(page.locator('noscript h1')).toHaveText(pair.staticDe)
          }
        })
      }
    }
    await page.goto('compare-pdfs/')
    await expect(page.locator('noscript').getByRole('link', { name: 'Deutsche Version', exact: true })).toHaveCount(0)
  } finally { await context.close() }
})

for (const pair of publishedPairs) {
  if (!pair.path) continue
  for (const de of [false, true]) {
    const language = de ? 'de' : 'en'
    test(`PT-IMP-002 ${language}/${pair.path} localized input, recovery, download and reset`, async ({ page }) => {
      test.setTimeout(45_000)
      expect((await page.goto(localePath(pair.path, de)))?.status()).toBe(200)
      await expect(page.locator('html')).toHaveAttribute('lang', language)
      const images = pair.path === 'images-to-pdf/'
      const picker = images ? (de ? 'Bilder auswählen' : 'Choose images') : (de ? 'Dateien auswählen' : 'Choose files')
      await expect(exactButton(page, picker)).toBeVisible()
      await expect(exactButton(page, pair.run[de ? 1 : 0])).toBeDisabled()
      if (de) await assertNoKnownEnglishFallback(page, `${pair.path} initial`)

      await choose(page).setInputFiles({
        name: images ? 'invalid-synthetic.png' : 'invalid-synthetic.pdf',
        mimeType: images ? 'image/png' : 'application/pdf',
        buffer: Buffer.from([1, 2, 3, 4]),
      })
      // Shared file-picker validation only; tool-specific DE image error states are tracked in PT-IMP-001.
      const error = page.locator('.file-row').getByRole('alert')
      await expect(error).toHaveText(de ? 'Diese Datei kann nicht als PDF oder Bild gelesen werden.' : 'This file could not be read as a PDF or image.')
      await expect(exactButton(page, pair.run[de ? 1 : 0])).toBeDisabled()
      if (de) await assertNoKnownEnglishFallback(page, `${pair.path} invalid input`)
      await exactButton(page, de ? 'Dateien entfernen' : 'Clear files').click()
      await expect(page.locator('.file-row')).toHaveCount(0)

      await loadAndConfigure(page, pair.path, de)
      const run = exactButton(page, pair.run[de ? 1 : 0])
      await expect(run).toBeEnabled()
      if (de) {
        const name = images ? 'Vorschau des Seitenlayouts' : 'Vorschau'
        const preview = page.getByRole('region', { name, exact: true })
        await expect(preview).toBeVisible()
        await expect(preview.getByRole('heading').first()).not.toHaveText(/^(Preview|Split preview|Organize preview|Rotation preview)$/)
        await assertNoKnownEnglishFallback(page, `${pair.path} configured preview`)
      }
      await run.click()
      const results = page.getByRole('region', { name: de ? 'Ergebnisse' : 'Results', exact: true })
      await expect(results).toBeVisible()
      if (de) await assertNoKnownEnglishFallback(page, `${pair.path} results`)
      const download = page.waitForEvent('download')
      if (pair.path === 'pdf-to-jpg/') {
        if (de) await expect(exactButton(page, 'Download all as ZIP')).toHaveCount(0)
        await exactButton(page, de ? 'Alle als ZIP herunterladen' : 'Download all as ZIP').click()
      } else {
        if (de) await expect(results.getByRole('button', { name: /^Download / })).toHaveCount(0)
        await results.getByRole('button', { name: de ? /^Herunterladen / : /^Download / }).click()
      }
      const path = await (await download).path()
      if (!path) throw new Error('No local readback for the synthetic export')
      await verifyDownloadedStructure(pair.path, await readFile(path))
      await exactButton(page, de ? 'Neu beginnen' : 'Start over').click()
      await expect(exactButton(page, picker)).toBeVisible()
      await expect(page.locator('.file-row')).toHaveCount(0)
      await expect(results).toHaveCount(0)
      await expect(exactButton(page, pair.run[de ? 1 : 0])).toBeDisabled()
      if (de) await assertNoKnownEnglishFallback(page, `${pair.path} reset`)
    })
  }
}

test('PT-IMP-002 JPG progress and cancellation are localized and retain settings', async ({ page, baseURL }) => {
  // Hold result verification deterministically so cancellation is tested before it can finish.
  await page.addInitScript(() => {
    const decode = window.createImageBitmap.bind(window)
    const held: (() => void)[] = []
    let holding = false
    Object.assign(window, {
      parityControl: {
        pause: () => { holding = true },
        pending: () => held.length,
        releaseOne: () => { held.shift()?.() },
        resume: () => { holding = false; held.splice(0).forEach(release => release()) },
      },
    })
    window.createImageBitmap = ((...args: Parameters<typeof createImageBitmap>) =>
      holding ? new Promise<ImageBitmap>((resolve, reject) => {
        held.push(() => { void decode(...args).then(resolve, reject) })
      }) : decode(...args)) as typeof createImageBitmap
  })
  const locale = page.locator('select[aria-label="Sprache"], select[aria-label="Language"]')
  const control = (action: 'pause' | 'pending' | 'releaseOne' | 'resume') =>
    page.evaluate(key => (window as unknown as {
      parityControl: Record<typeof key, () => number | undefined>
    }).parityControl[key](), action)
  const status = page.locator('.pdf-to-images-tool > .visually-hidden[role="status"]')
  await page.goto('de/pdf-to-jpg/')
  await loadAndConfigure(page, 'pdf-to-jpg/', true)
  const run = exactButton(page, 'JPG-Bilder erstellen')
  await expect(run).toBeEnabled()
  await control('pause')
  try {
    await run.click()
    await expect(page.getByRole('region', { name: 'Verarbeitung', exact: true })).toBeVisible()
    await expect.poll(() => control('pending')).toBeGreaterThan(0)
    await control('releaseOne')
    await expect.poll(() => control('pending')).toBeGreaterThan(0)
    await expect(status).toHaveText('Konvertierung: 25 % abgeschlossen.')
    await assertNoKnownEnglishFallback(page, 'JPG processing at 25 percent')
    await locale.selectOption('en')
    await expect(page).toHaveURL(new URL('pdf-to-jpg/', baseURL).href)
    await expect(page.getByRole('region', { name: 'Processing', exact: true })).toBeVisible()
    await expect(status).toHaveText('Conversion: 25% complete.')
    await locale.selectOption('de')
    await expect(page).toHaveURL(new URL('de/pdf-to-jpg/', baseURL).href)
    await exactButton(page, 'Abbrechen').press('Enter')
    await expect(page.getByRole('status', { name: 'Abgebrochen', exact: true })).toBeVisible()
    await expect(status).toBeEmpty()
    await assertNoKnownEnglishFallback(page, 'JPG cancelled after locale switch')
  } finally { await control('resume') }
  await exactButton(page, 'Einstellungen anpassen').press('Enter')
  await expect(page.getByRole('combobox', { name: 'Bildformat', exact: true })).toBeFocused()
  await expect(page.getByRole('textbox', { name: 'Umzuwandelnde Seiten', exact: true })).toHaveValue('3, 1')
  await expect(page.locator('.file-row .file-name')).toHaveText(sourceName)
  await expect(page.getByRole('region', { name: 'Ergebnisse', exact: true })).toHaveCount(0)
  await control('pause')
  try {
    await run.click()
    await expect.poll(() => control('pending')).toBeGreaterThan(0)
    await exactButton(page, 'Abbrechen').press('Enter')
    const cancelled = page.getByRole('status', { name: 'Abgebrochen', exact: true })
    await expect(cancelled).toBeVisible()
    await expect(cancelled.getByText(/kein Teilergebnis/i)).toBeVisible()
    await expect(cancelled.getByRole('button', { name: /^(Download|Herunterladen)/ })).toHaveCount(0)
    await exactButton(page, 'Neu beginnen').press('Enter')
  } finally { await control('resume') }
  await expect(page.locator('.file-row')).toHaveCount(0)
  await expect(run).toBeDisabled()
  await expect(page.getByRole('region', { name: 'Ergebnisse', exact: true })).toHaveCount(0)
  await assertNoKnownEnglishFallback(page, 'JPG reset after cancellation')
})

test('PT-IMP-002 German Split reports invalid and single ranges before a successful recovered download', async ({ page }) => {
  await page.goto('de/split/')
  await choose(page).setInputFiles({ name: sourceName, mimeType: 'application/pdf', buffer: await pdfOfWidths([300, 310, 320]) })
  const ranges = page.locator('#split-ranges')
  const preview = page.getByRole('region', { name: 'Vorschau', exact: true })
  const run = exactButton(page, 'PDF teilen')
  for (const [value, expected] of [
    ['keine-seite', "'keine-seite' ist keine gültige Seite oder kein gültiger Seitenbereich."],
    ['8, 1', "Der Bereich '8' ist für ein Dokument mit 3 Seiten ungültig."],
    ['3-1, 2', "Der Bereich '3-1' verläuft rückwärts."],
    ['1-2', 'Ein Seitenbereich ergibt eine einzelne Datei – füge einen weiteren Bereich hinzu oder verwende „Seiten extrahieren“.'],
  ]) {
    await ranges.fill(value)
    await expect(preview.getByText(expected, { exact: true })).toBeVisible()
    await expect(run).toBeDisabled()
    await expect(page.getByRole('button', { name: /^(Herunterladen|Download) / })).toHaveCount(0)
  }
  await ranges.fill('3, 1-2')
  await expect(preview.getByText('Teile: 3, 1–2', { exact: true })).toBeVisible()
  await run.press('Enter')
  const result = page.getByRole('region', { name: 'Ergebnisse', exact: true })
  await expect(result).toBeVisible()
  const pending = page.waitForEvent('download')
  await result.getByRole('button', { name: /^Herunterladen / }).click()
  const output = await (await pending).path()
  if (!output) throw new Error('No local readback for the synthetic export')
  const zip = new ZipReader(new Uint8ArrayReader(await readFile(output)))
  try {
    const entries = await zip.getEntries()
    expect(entries).toHaveLength(2)
    const widths = []
    for (const entry of entries) {
      if (entry.directory) throw new Error('Unexpected directory in export')
      const pdf = await PDFDocument.load(await entry.getData(new Uint8ArrayWriter(), { checkSignature: true }))
      widths.push(pdf.getPages().map(p => p.getWidth()))
    }
    expect(widths).toEqual([[320], [300, 310]])
  } finally { await zip.close() }
  await exactButton(page, 'Neu beginnen').click()
  await expect(page.locator('.file-row')).toHaveCount(0)
  await expect(result).toHaveCount(0)
  await expect(run).toBeDisabled()
})

test('PT-IMP-002 German scan pairing explains an empty stack and recovers after replacement', async ({ page }) => {
  await page.goto('de/merge/')
  const empty = await PDFDocument.create()
  const front = { name: 'vorderseiten.pdf', mimeType: 'application/pdf', buffer: await pdfOfWidths([300, 310]) }
  const badBack = { name: 'leerer-stapel.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await empty.save({ addDefaultPage: false })) }
  const back = { name: 'rueckseiten.pdf', mimeType: 'application/pdf', buffer: await pdfOfWidths([320]) }
  await choose(page).setInputFiles([front, badBack])
  await page.getByRole('checkbox', { name: 'Vorder- und Rückseiten abwechselnd zusammenfügen', exact: true }).check()
  const run = exactButton(page, 'Scans abwechselnd zusammenfügen')
  const error = 'Beide Stapel müssen mindestens eine Seite enthalten.'
  await expect(page.getByRole('alert')).toHaveText(error)
  await expect(run).toBeDisabled()
  await expect(page.getByRole('button', { name: /^Herunterladen / })).toHaveCount(0)

  await page.getByRole('button', { name: 'Diese Datei entfernen: leerer-stapel.pdf', exact: true }).click()
  await choose(page).setInputFiles(back)
  await expect(page.getByRole('alert').getByText(error, { exact: true })).toHaveCount(0)
  await expect(run).toBeEnabled()
  await run.press('Enter')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('region', { name: 'Ergebnisse', exact: true }).getByRole('button', { name: /^Herunterladen / }).click(),
  ])
  const output = await PDFDocument.load(await readFile((await download.path())!))
  expect(output.getPages().map(p => p.getWidth())).toEqual([300, 320, 310])
})

// Cover every ordinary writer route, complementing the locale-switch journeys. Hold a real
// PDF.js worker request after configuration; no synthetic application state.
for (const path of ['merge/', 'split/', 'rotate/', 'delete-pages/', 'extract-pages/', 'organize/', 'images-to-pdf/'] as const) {
  test(`PT-IMP-002 German ${path} processing/cancel/recovery has localized accessible controls`, async ({ page }) => {
    await page.goto(localePath(path, true))
    await loadAndConfigure(page, path, true)
    const pair = publishedPairs.find(p => p.path === path)
    if (!pair || !('run' in pair)) throw new Error('Published pair missing a run label')
    const run = exactButton(page, pair.run[1])
    await expect(run).toBeEnabled()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let blocked = 0
    await page.route('**/assets/pdf.worker.min.mjs', async route => { blocked++; await gate; await route.continue() })
    try {
      await run.click()
      await expect.poll(() => blocked).toBeGreaterThan(0)
      const processing = page.getByRole('region', { name: 'Verarbeitung', exact: true })
      await expect(processing).toBeVisible()
      const label = { 'merge/': 'Deine PDFs werden zusammengefügt', 'split/': 'Dein PDF wird geteilt', 'delete-pages/': 'Markierte Seiten werden entfernt', 'extract-pages/': 'Ausgewählte Seiten werden extrahiert', 'images-to-pdf/': 'PDF-Datei wird erstellt', 'rotate/': 'Neue Kopie wird erstellt und geprüft', 'organize/': 'Neue PDF-Kopie wird erstellt und geprüft' }[path]
      await expect(processing.getByRole('heading')).toHaveText(label)
      await expect(processing.getByRole('progressbar')).toHaveAccessibleName(label)
      await expect(processing.getByText('Verarbeitung auf deinem Gerät. Downloads sind verfügbar, sobald die Ergebnisse geprüft wurden.', { exact: true })).toBeVisible()
      const detail = path === 'images-to-pdf/' ? 'Bild 1 von 1 wird eingebettet' : 'Dateien werden vorbereitet und geprüft …'
      await expect(processing.getByRole('progressbar')).toHaveAttribute('aria-valuetext', path === 'images-to-pdf/' ? `70% — ${detail}` : detail)
      await expect(processing.getByText(path === 'images-to-pdf/' ? `${detail} · 70%` : detail, { exact: true })).toBeVisible()
      await assertNoKnownEnglishFallback(page, `${path} processing`)
      await exactButton(page, 'Abbrechen').click()
      const cancelled = page.getByRole('status', { name: 'Abgebrochen', exact: true })
      await expect(cancelled).toBeVisible()
      await expect(cancelled.getByText(/kein Teilergebnis/i)).toBeVisible()
      await expect(page.getByRole('region', { name: 'Ergebnisse', exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^(Herunterladen|Download) / })).toHaveCount(0)
      await assertNoKnownEnglishFallback(page, `${path} cancelled`)
    } finally { release() }
    await page.unrouteAll({ behavior: 'wait' })
    await exactButton(page, 'Einstellungen anpassen').click()
    await expect(page.locator('.file-row')).toHaveCount(path === 'merge/' ? 2 : 1)
    if (path === 'delete-pages/') {
      await expect(run).toBeDisabled()
      await page.locator('.page-delete-confirmation input[type=checkbox]').check()
    }
    await expect(run).toBeEnabled()
    await run.click()
    const result = page.getByRole('region', { name: 'Ergebnisse', exact: true })
    await expect(result).toBeVisible()
    const pending = page.waitForEvent('download')
    await result.getByRole('button', { name: /^Herunterladen / }).click()
    const output = await (await pending).path()
    if (!output) throw new Error('No local readback for the synthetic export')
    await verifyDownloadedStructure(path, await readFile(output))
    if (path === 'merge/' || path === 'split/') {
      execFileSync('python3', ['-c', `
import pymupdf as p, sys, zipfile
mode, path = sys.argv[1:]
if mode == 'merge/':
 with p.open(path) as copy: assert [page.rect.width for page in copy] == [300,310,320,330]
else:
 with zipfile.ZipFile(path) as archive:
  assert archive.testzip() is None and len(archive.namelist()) == 3
  for name,width in zip(archive.namelist(), [300,310,320]):
   with p.open(stream=archive.read(name),filetype='pdf') as copy:
    assert len(copy)==1 and copy[0].rect.width==width
`, path, output], { stdio: 'pipe' })
    }
    await exactButton(page, 'Neu beginnen').click()
    await expect(page.locator('.file-row')).toHaveCount(0)
    await expect(run).toBeDisabled()
    await expect(result).toHaveCount(0)
    await assertNoKnownEnglishFallback(page, `${path} reset after recovery`)
  })
}


test('PT-IMP-002 German catalog visible dictionary fallback gate and explicit language alternatives', async ({ page }) => {
  await page.goto('de/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(page.getByRole('heading', { name: 'PDF-Tools direkt im Browser verwenden', exact: true })).toBeVisible()
  const catalog = page.getByRole('region', { name: 'Verfügbare PDF-Werkzeuge', exact: true })
  await expect(catalog).toBeVisible()
  for (const pair of publishedPairs) {
    if (!pair.path) continue
    await expect(catalog.locator(`a[href="${siteHref('de/' + pair.path)}"]`)).toBeVisible()
  }
  await expect(catalog.getByText(/Werkzeug derzeit auf Englisch/).first()).toBeVisible()
  await expect(page.getByRole('link', { name: 'English version', exact: true })).toHaveAttribute('href', SITE_BASE)
  await assertNoKnownEnglishFallback(page, 'catalog initial')
})

// The scanner's negative control is an isolated synthetic HTML document, not
// an injected mutation of the production UI. Explicit English and hidden text
// should not mask an actual known English label or visible fallback.
test('PT-IMP-002 exact-key gate negative control detects visible text and explicit labels', async ({ page }) => {
  await page.setContent(`<html lang="de"><body>
    <button>Cancel</button><button aria-label="Review settings">Prüfen</button>
    <input placeholder="Choose files" title="Error details">
    <div role="progressbar" aria-label="Fortschritt" aria-valuetext="Preparing and checking your files…">Fortschritt</div>
    <p hidden>Start over</p><p style="display:none">Results</p>
    <a lang="en" href="#">Download</a><p>Open Source</p>
  </body></html>`)
  expect((await knownEnglishFallbacks(page)).sort()).toEqual([
    'Cancel', 'Choose files', 'Error details', 'Preparing and checking your files…', 'Review settings',
  ].sort())
})

// Independent reopen of these fixed synthetic sources and actual downloads.
// Compare copied physical page order, geometry, selectable text and raster pixels.
async function verifySubmodeCopy(source: Uint8Array, output: string, groups: readonly { name?: string; pages: readonly number[] }[]) {
  const dir = await mkdtemp(join(tmpdir(), 'de-parity-submode-'))
  try {
    const sourcePath = join(dir, 'source.pdf')
    await writeFile(sourcePath, source)
    execFileSync('python3', ['-c', `
import pymupdf as p, json, sys, zipfile
source=p.open(sys.argv[1]); groups=json.loads(sys.argv[3]); output=sys.argv[2]
def compare(copy, indexes):
 assert len(copy)==len(indexes)
 for actual,number in zip(copy,indexes):
  original=source[number-1]
  assert (actual.mediabox,actual.cropbox,actual.rotation)==(original.mediabox,original.cropbox,original.rotation),number
  assert actual.get_text()==original.get_text(),number
  a,b=actual.get_pixmap(),original.get_pixmap()
  assert (a.width,a.height,a.samples)==(b.width,b.height,b.samples),number
if groups[0].get('name'):
 with zipfile.ZipFile(output) as archive:
  assert archive.namelist()==[g['name'] for g in groups] and archive.testzip() is None
  for group in groups:
   with p.open(stream=archive.read(group['name']),filetype='pdf') as copy: compare(copy,group['pages'])
else:
 assert len(groups)==1
 with p.open(output) as copy: compare(copy,groups[0]['pages'])
`, sourcePath, output, JSON.stringify(groups)], { stdio: 'pipe' })
  } finally { await rm(dir, { recursive: true, force: true }) }
}

async function openGermanTextRule(page: Page, source: Uint8Array) {
  await page.goto('de/split/')
  await exactButton(page, 'Nach Textregel teilen oder umbenennen').click()
  await expect(page.getByRole('heading', { name: 'Nach Textregel teilen oder umbenennen', exact: true })).toBeFocused()
  await choose(page).setInputFiles({ name: 'synthetic-rule-de.pdf', mimeType: 'application/pdf', buffer: Buffer.from(source) })
  await expect(page.getByText('synthetic-rule-de.pdf', { exact: true })).toBeVisible()
  await assertNoKnownEnglishFallback(page, 'German text-rule source selected')
}

test('PT-IMP-002 German text-rule ZIP review, collision resolution, download and clear', async ({ page }) => {
  const source = await makeTextRuleFixture(textRuleSplitLines), before = source.slice()
  await openGermanTextRule(page, source)
  const review = exactButton(page, 'Textregel prüfen')
  const preview = page.getByRole('region', { name: 'Textregelvorschau', exact: true })
  const create = exactButton(page, 'Geprüfte ZIP erstellen')
  await review.click()
  await expect(preview.getByTestId('page-match').nth(1)).toContainText('Markierung fehlt')
  await expect(create).toBeDisabled()
  await assertNoKnownEnglishFallback(page, 'German text-rule missing-marker review')
  await page.getByLabel('Seiten mit auswählbarem Text ohne Treffer als Fortsetzung des vorigen Abschnitts erlauben', { exact: true }).check()
  await expect(preview).toHaveCount(0)
  await review.click()
  await expect(preview.getByTestId('page-match').nth(1)).toContainText('Fortsetzung alpha')
  await expect(preview.getByText(/Bereinigte Originalnamen kollidieren/)).toHaveCount(2)
  await expect(create).toBeDisabled()
  await page.getByLabel('Nummernpräfixe zur Auflösung von Namenskollisionen hinzufügen', { exact: true }).check()
  await expect(preview).toHaveCount(0)
  await review.click()
  await expect(preview.getByTestId('planned-file')).toHaveCount(3)
  await expect(preview.getByTestId('planned-file').nth(0)).toContainText('Seiten 1–2 · alpha · 01-alpha.pdf')
  await expect(preview.getByTestId('planned-file').nth(1)).toContainText('Seiten 3–3 · beta · 02-beta.pdf')
  await expect(preview.getByTestId('planned-file').nth(2)).toContainText('Seiten 4–4 · Alpha · 03-Alpha.pdf')
  await expect(exactButton(page, 'ZIP herunterladen')).toHaveCount(0)
  await assertNoKnownEnglishFallback(page, 'German text-rule reviewed boundaries')
  await create.click()
  await expect(page.getByText('Geprüfte Ausgabe bereit.', { exact: true })).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), exactButton(page, 'ZIP herunterladen').click()])
  expect(download.suggestedFilename()).toBe('text-rule-split.zip')
  const output = await download.path(); if (!output) throw new Error('Missing local ZIP receipt')
  await verifySubmodeCopy(source, output, [{ name: '01-alpha.pdf', pages: [1,2] }, { name: '02-beta.pdf', pages: [3] }, { name: '03-Alpha.pdf', pages: [4] }])
  expect(source).toEqual(before)
  await assertNoKnownEnglishFallback(page, 'German text-rule ZIP result')
  await exactButton(page, 'Neu beginnen').click()
  await expect(preview).toHaveCount(0)
  await expect(exactButton(page, 'ZIP herunterladen')).toHaveCount(0)
  await expect(page.getByText('synthetic-rule-de.pdf', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Wähle ein unsigniertes statisches PDF.', { exact: true })).toBeVisible()
  await assertNoKnownEnglishFallback(page, 'German text-rule ZIP reset')
})

test('PT-IMP-002 German text-rule rename preview, byte-exact download and clear', async ({ page }) => {
  const source = await makeTextRuleFixture([['Invoice: R-100'], ['Selectable continuation'], ['Invoice: R-100']]), before = source.slice()
  await openGermanTextRule(page, source)
  await page.getByRole('combobox', { name: 'Vorgang', exact: true }).selectOption('rename')
  await exactButton(page, 'Textregel prüfen').click()
  const preview = page.getByRole('region', { name: 'Textregelvorschau', exact: true })
  await expect(preview.getByTestId('planned-file')).toHaveCount(1)
  await expect(preview.getByTestId('planned-file').first()).toContainText('Seiten 1–3 · R-100 · R-100-renamed.pdf')
  await expect(exactButton(page, 'PDF-Kopie herunterladen')).toHaveCount(0)
  await assertNoKnownEnglishFallback(page, 'German text-rule rename review')
  await exactButton(page, 'Geprüfte PDF-Kopie erstellen').click()
  await expect(page.getByText('Geprüfte Ausgabe bereit.', { exact: true })).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), exactButton(page, 'PDF-Kopie herunterladen').click()])
  expect(download.suggestedFilename()).toBe('R-100-renamed.pdf')
  const output = await download.path(); if (!output) throw new Error('Missing local renamed PDF receipt')
  expect(await readFile(output)).toEqual(Buffer.from(source))
  await verifySubmodeCopy(source, output, [{ pages: [1,2,3] }])
  expect(source).toEqual(before)
  await assertNoKnownEnglishFallback(page, 'German text-rule rename result')
  await exactButton(page, 'Neu beginnen').click()
  await expect(preview).toHaveCount(0)
  await expect(exactButton(page, 'PDF-Kopie herunterladen')).toHaveCount(0)
  await expect(page.getByText('synthetic-rule-de.pdf', { exact: true })).toHaveCount(0)
  await assertNoKnownEnglishFallback(page, 'German text-rule rename reset')
})

test('PT-IMP-002 German blank page review requires explicit removal, download and reset', async ({ page }) => {
  const source = await makeBlankReviewFixture(false), before = source.slice()
  await page.goto('de/organize/')
  await choose(page).setInputFiles({ name: 'blank-review-de.pdf', mimeType: 'application/pdf', buffer: Buffer.from(source) })
  const scan = exactButton(page, 'Mögliche leere Seiten finden')
  const remove = exactButton(page, 'Ausgewählte Seiten entfernen')
  const create = exactButton(page, 'Organisierte PDF-Kopie erstellen')
  await scan.click()
  await expect(page.getByText('Möglicherweise leere Ausgabeseiten: 2, 8, 11', { exact: true })).toBeVisible()
  const candidate2 = exactButton(page, 'Ausgabeseite 2, Originalseite 2, Möglicherweise leere Seite')
  await expect(candidate2).toHaveAttribute('aria-pressed', 'false')
  await expect(remove).toBeDisabled(); await expect(create).toBeDisabled()
  await expect(page.getByText(`Reihenfolge der Originalseiten: ${Array.from({ length: 12 }, (_, i) => i+1).join(', ')}`, { exact: true })).toBeVisible()
  await assertNoKnownEnglishFallback(page, 'German blank candidates not selected')
  await exactButton(page, 'Nur möglicherweise leere Seiten auswählen').click()
  await expect(candidate2).toHaveAttribute('aria-pressed', 'true')
  await remove.click()
  await expect(page.getByText(`Reihenfolge der Originalseiten: ${EXPECTED_RETAINED.join(', ')}`, { exact: true })).toBeVisible()
  await expect(page.getByText('Zu entfernende Originalseiten: 2, 8, 11', { exact: true })).toBeVisible()
  await expect(create).toBeDisabled()
  await page.getByRole('checkbox').check()
  await expect(create).toBeEnabled()
  await assertNoKnownEnglishFallback(page, 'German blank removal confirmation')
  await create.click()
  const results = page.getByRole('region', { name: 'Ergebnisse', exact: true })
  await expect(results).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), results.getByRole('button', { name: /^Herunterladen / }).click()])
  expect(download.suggestedFilename()).toBe('blank-review-de-organized.pdf')
  const output = await download.path(); if (!output) throw new Error('Missing local blank-removal PDF receipt')
  await verifySubmodeCopy(source, output, [{ pages: EXPECTED_RETAINED }])
  expect(source).toEqual(before)
  await assertNoKnownEnglishFallback(page, 'German blank removal result')
  await exactButton(page, 'Neu beginnen').click()
  await expect(results).toHaveCount(0)
  await expect(page.locator('.file-row')).toHaveCount(0)
  await expect(page.getByText('Möglicherweise leere Ausgabeseiten: 2, 8, 11', { exact: true })).toHaveCount(0)
  await expect(create).toBeDisabled()
  await assertNoKnownEnglishFallback(page, 'German blank removal reset')
})

// The separate German TOC mode has explicit output language disclosure. The
// fixed English title belongs to the PDF format contract, not fallback UI.
test('PT-IMP-002 German contents mode review, output language disclosure and reset', async ({ page }) => {
  const source = await makeTextRuleFixture([['Erste Seite'], ['Zweite Seite'], ['Dritte Seite']]), before = source.slice()
  await page.goto('de/organize/')
  const toggle = exactButton(page, 'Inhaltsverzeichnis und Lesezeichen erstellen')
  await toggle.click()
  await expect(page.getByRole('heading', { name: 'Inhaltsverzeichnis und Lesezeichen erstellen', exact: true })).toBeFocused()
  await assertNoKnownEnglishFallback(page, 'German contents initial')
  await choose(page).setInputFiles({ name: 'synthetic-toc-de.pdf', mimeType: 'application/pdf', buffer: Buffer.from(source) })
  await expect(page.getByText('synthetic-toc-de.pdf', { exact: true })).toBeVisible()
  await expect(page.getByText(/festen englischen Titel Contents/)).toBeVisible()
  const field = page.getByLabel('Überschriftenzeilen (Ebene | Originalseite | Überschrift)', { exact: true })
  await expect(field).toHaveAttribute('placeholder', /Drittes Kapitel/)
  const review = exactButton(page, 'Überschriften und Ziele prüfen')
  const preview = page.getByRole('region', { name: 'Inhaltsverzeichnisvorschau', exact: true })
  await field.fill('1 | 4 | Kapitel')
  await review.click()
  await expect(page.getByRole('alert')).toContainText('Originalseite')
  await expect(preview).toHaveCount(0)
  await assertNoKnownEnglishFallback(page, 'German contents invalid destination')
  await field.fill('1 | 3 | Drittes Kapitel')
  await review.click()
  await expect(preview.getByTestId('toc-entry')).toContainText('Originalseite 3 → Ausgabeseite 4')
  await expect(preview.getByText('Ausgabeseite 1: Contents', { exact: true })).toBeVisible()
  await assertNoKnownEnglishFallback(page, 'German contents review')
  await exactButton(page, 'Geprüftes Inhaltsverzeichnis-PDF erstellen').click()
  const output = page.getByRole('region', { name: 'Geprüfte Inhaltsverzeichnis-Kopie', exact: true })
  await expect(output.getByRole('img', { name: 'Gespeicherte Inhaltsverzeichnisseite', exact: true })).toBeVisible()
  await expect(output.getByRole('status')).toHaveText('Seitenvorschau bereit.')
  await assertNoKnownEnglishFallback(page, 'German contents saved preview')
  const [download] = await Promise.all([page.waitForEvent('download'), exactButton(page, 'PDF-Kopie herunterladen').click()])
  const saved = await download.path(); if (!saved) throw new Error('Missing local contents receipt')
  execFileSync('python3', ['-c', `
import pymupdf as p,sys
with p.open(sys.argv[1]) as d:
 assert len(d)==4 and d.get_toc()==[[1,'Drittes Kapitel',4]]
 assert 'Contents' in d[0].get_text() and len(d[0].get_links())==1
 assert [x.get_text().strip() for x in d][1:]==['Erste Seite','Zweite Seite','Dritte Seite']
`, saved], { stdio: 'pipe' })
  expect(source).toEqual(before)
  await exactButton(page, 'Neu beginnen').click()
  await expect(output).toHaveCount(0)
  await expect(page.getByText('synthetic-toc-de.pdf', { exact: true })).toHaveCount(0)
  await expect(exactButton(page, 'PDF-Kopie herunterladen')).toHaveCount(0)
  await assertNoKnownEnglishFallback(page, 'German contents reset')
})
