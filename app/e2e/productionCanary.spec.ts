/** PT-IMP-010: post-deploy proof of the artifact, routes and synthetic output bytes. */
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TOOLS } from '../src/registry'
import { publishedLocaleIndex } from '../src/lib/localizedRoutes'
import { PUBLIC_PAGES, SITE_URL } from '../src/lib/pageMetadata'

const expectedCommit = process.env.PDF_TOOLS_EXPECTED_SHA
const receiptDigest = process.env.PDF_TOOLS_EXPECTED_RECEIPT_SHA256
const production = process.env.PDF_TOOLS_PRODUCTION_SMOKE === '1'
const english = ['', ...TOOLS.filter(tool => tool.implemented).map(tool => tool.route.slice(1) + '/')]
const index = publishedLocaleIndex(PUBLIC_PAGES.map(page => page.canonical))
const digest = (body: Buffer) => createHash('sha256').update(body).digest('hex')
const sha256 = /^[a-f0-9]{64}$/
const validPath = /^(?:[a-z0-9]+(?:-[a-z0-9]+)*\/)*$/

interface Receipt { schema: number; commit: string; sitemap: string; pages: Record<string, string> }

function canaryUrl(baseURL: string, path: string) {
  const url = new URL(path, baseURL)
  url.searchParams.set('pt_canary', expectedCommit ?? '')
  return url.href
}

async function currentReceipt(request: APIRequestContext, baseURL: string, waitForDeploy: boolean): Promise<Receipt> {
  const url = canaryUrl(baseURL, 'release-canary.json')
  // Pages may serve an older artifact briefly after the deployment job succeeds.
  // Never "pass" on a retry for an arbitrary or partially deployed build.
  let responseBody: Buffer | undefined
  await expect.poll(async () => {
    try {
      const response = await request.get(url, { maxRedirects: 0, timeout: 5000, headers: { 'cache-control': 'no-cache' } })
      if (response.status() !== 200) return `HTTP ${response.status()}`
      responseBody = await response.body()
      return digest(responseBody)
    } catch (error) {
      return String(error)
    }
  }, {
    timeout: waitForDeploy ? 90_000 : 6_000, intervals: [1000, 2500, 5000],
    message: `Release receipt must match artifact digest for commit ${expectedCommit}`,
  }).toBe(receiptDigest)
  const receipt = JSON.parse(responseBody!.toString('utf8')) as Receipt
  expect(receipt.schema).toBe(1)
  expect(receipt.commit, 'exact deployment commit').toBe(expectedCommit)
  expect(receipt.sitemap).toMatch(sha256)
  expect(receipt.pages && typeof receipt.pages).toBe('object')
  return receipt
}

const routeChecks = [
  { path: 'merge/', kind: 'merge', create: 'Merge PDFs', results: 'Results', download: /^Download / },
  { path: 'de/merge/', kind: 'merge', create: 'PDFs zusammenfügen', results: 'Ergebnisse', download: /^Herunterladen / },
  { path: 'split/', kind: 'split', create: 'Split PDF', results: 'Results', download: /^Download / },
  { path: 'de/split/', kind: 'split', create: 'PDF teilen', results: 'Ergebnisse', download: /^Herunterladen / },
  { path: 'pdf-to-jpg/', kind: 'raster', create: 'Create images', results: 'Results', download: 'Download all as ZIP', standalone: 'Download image — synthetic-canary-page-3.jpg' },
  { path: 'de/pdf-to-jpg/', kind: 'raster', create: 'JPG-Bilder erstellen', results: 'Ergebnisse', download: 'Alle als ZIP herunterladen', standalone: 'Bild herunterladen — synthetic-canary-page-3.jpg' },
] as const

async function syntheticPdf(markers: readonly string[]) {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const sizes: [number, number][] = [[72, 36], [36, 72], [108, 36]]
  const colors = [rgb(1, 0, 0), rgb(0, 1, 0), rgb(0, 0, 1)]
  for (const [index, marker] of markers.entries()) {
    const [width, height] = sizes[index]
    const page = pdf.addPage([width, height])
    page.drawRectangle({ x: 0, y: 0, width, height, color: colors[index] })
    page.drawText(marker, { x: 2, y: height - 8, size: 2.8, font })
  }
  return Buffer.from(await pdf.save())
}

async function save(page: Page, selector: ReturnType<Page['getByRole']>, path: string) {
  const [download] = await Promise.all([page.waitForEvent('download'), selector.click()])
  await download.saveAs(path)
}

test('PT-IMP-010: deployed asset receipt, static localized routes and real output bytes', async ({ request, browser, baseURL }) => {
  test.skip(!production && !expectedCommit && !receiptDigest, 'Dedicated canary requires the build receipt')
  test.setTimeout(300_000)
  if (!baseURL || !/^[a-f0-9]{40}$/.test(expectedCommit ?? '') || !sha256.test(receiptDigest ?? '')) {
    throw new Error('Canary requires a base URL, full expected commit and artifact receipt SHA-256')
  }
  if (production && baseURL !== SITE_URL) throw new Error('Production canary must target the approved PDF Tools project URL')
  console.log(`PT-IMP-010 checking exact Pages commit ${expectedCommit}`)
  const receipt = await currentReceipt(request, baseURL, true)
  const sitemapResponse = await request.get(canaryUrl(baseURL, 'sitemap.xml'), { maxRedirects: 0 })
  expect(sitemapResponse.status()).toBe(200)
  const sitemap = await sitemapResponse.body()
  expect(digest(sitemap), 'runtime sitemap must be the one in the built Pages artifact').toBe(receipt.sitemap)
  const urls = [...sitemap.toString('utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url)
  const paths = urls.map(url => {
    expect(url).toMatch(new RegExp('^' + SITE_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    const path = url.slice(SITE_URL.length)
    expect(path).toMatch(validPath)
    return path
  })
  expect(new Set(paths).size, 'unique sitemap entries').toBe(paths.length)
  expect(Object.keys(receipt.pages).sort()).toEqual([...paths].sort())
  expect(paths).toEqual(expect.arrayContaining(english))
  expect(index.errors).toEqual([])
  expect([...urls].sort()).toEqual([...index.pages.keys()].sort())

  const allowed = new URL(baseURL)
  async function noDocumentNetwork(javaScriptEnabled: boolean) {
    const context = await browser.newContext({ javaScriptEnabled, serviceWorkers: 'block' })
    const blocked: string[] = []
    await context.route(/^https?:\/\//, async route => {
      const request = route.request()
      const url = new URL(request.url())
      // Canary inputs are local synthetic files. Never permit a cross-origin
      // request, a request body or a same-origin path outside this project.
      if (url.origin !== allowed.origin || !url.pathname.startsWith(allowed.pathname) || !['GET', 'HEAD'].includes(request.method()) || request.postData() || /PT-CANARY|synthetic-canary/i.test(url.href)) {
        blocked.push(`${request.method()} ${url.origin}`)
        await route.abort()
      } else {
        await route.continue()
      }
    })
    await context.routeWebSocket(/^wss?:\/\//, route => {
      blocked.push('WebSocket')
      route.close()
    })
    return { context, blocked }
  }

  await test.step('verify receipt hashes and usable no-JS HTML for every indexed route', async () => {
    const { context, blocked } = await noDocumentNetwork(false)
    try {
      for (const path of paths) {
        const page = await context.newPage()
        try {
          const response = await page.goto(canaryUrl(baseURL, path), { waitUntil: 'domcontentloaded' })
          expect(response?.status(), path).toBe(200)
          expect(response?.request().redirectedFrom(), path).toBeNull()
          expect(digest(await response!.body()), `artifact HTML ${path}`).toBe(receipt.pages[path])
          const indexedPage = index.pages.get(SITE_URL + path)!
          expect(await page.locator('html').getAttribute('lang'), path).toBe(indexedPage.lang)
          expect(await page.locator('head link[rel="canonical"]').evaluateAll(links => links.map(link => link.getAttribute('href'))), path).toEqual([SITE_URL + path])
          expect(await page.locator('head meta[name="robots"]').evaluateAll(tags => tags.map(tag => tag.getAttribute('content') ?? '').join(',').toLowerCase()), path).not.toContain('noindex')
          const alternates = await page.locator('head link[hreflang]').evaluateAll(links => links.map(link => [
            (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/).includes('alternate') ? link.getAttribute('hreflang') : null,
            link.getAttribute('href'),
          ]).sort())
          expect(alternates, path).toEqual([...indexedPage.alternatives].sort())
          const main = page.getByRole('main')
          await expect(main.getByRole('heading', { level: 1 }), path).toBeVisible()
          if (english.includes(path) || indexedPage.lang !== 'en') {
            expect((await main.innerText()).length, `readable no-JS copy for ${path}`).toBeGreaterThan(150)
            if (indexedPage.lang === 'en') await expect(main).toContainText(/JavaScript is required/)
            if (indexedPage.lang === 'de' && path !== 'de/') await expect(main).toContainText(/Aktiviere JavaScript/)
            if (indexedPage.lang === 'es') await expect(main).toContainText(/Activa JavaScript/)
          }
          await expect(page.locator('#root'), 'no app hydration during static check').toBeEmpty()
        } finally { await page.close() }
      }
      expect(blocked).toEqual([])
    } finally { await context.close() }
  })

  // PT-IMP-008: local test builds already check the report formatter and
  // explicit copy. Read the actual injected public revision from this exact
  // artifact, too, without selecting a file or following the reporting link.
  await test.step('verify the deployed support draft identifies the exact public build', async () => {
    const reportLocales = [
      { path: 'merge/', heading: 'Review bug-report details', open: 'Prepare a bug report', close: 'Discard report draft', box: 'Report text', revision: 'Public build revision', warning: 'Public GitHub reports are visible to anyone' },
      { path: 'de/merge/', heading: 'Angaben zum Fehlerbericht prüfen', open: 'Fehlerbericht vorbereiten', close: 'Berichtsentwurf verwerfen', box: 'Berichtstext', revision: 'Öffentlicher Build-Stand', warning: 'Öffentliche GitHub-Berichte sind für alle sichtbar' },
      { path: 'es/merge/', heading: 'Revisar los datos del informe de error', open: 'Preparar un informe de error', close: 'Descartar el borrador', box: 'Texto del informe', revision: 'Revisión de la compilación pública', warning: 'Los informes públicos de GitHub son visibles para cualquiera' },
    ]
    for (const locale of reportLocales) {
      const { context, blocked } = await noDocumentNetwork(true)
      try {
        const page = await context.newPage()
        const response = await page.goto(canaryUrl(baseURL, locale.path), { waitUntil: 'domcontentloaded' })
        expect(response?.status(), locale.path).toBe(200)
        expect(digest(await response!.body()), locale.path).toBe(receipt.pages[locale.path])
        const trigger = page.getByRole('button', { name: locale.open, exact: true })
        const box = page.getByRole('textbox', { name: locale.box, exact: true })
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await expect(box).toHaveCount(0)
        await trigger.press('Enter')
        const panel = page.getByRole('region', { name: locale.heading, exact: true })
        await expect(panel).toBeVisible()
        const draft = await panel.getByRole('textbox', { name: locale.box, exact: true }).inputValue()
        expect(draft.split('\n'), locale.path).toContain(locale.revision + ': ' + expectedCommit)
        expect(draft.split('\n'), locale.path).toContain('1. ')
        await expect(panel).toContainText(locale.warning)
        await expect(panel.getByRole('link')).toHaveAttribute('href', 'https://github.com/Akshat4112/pdf-tools/issues/new?template=bug_report.yml')
        await page.getByRole('button', { name: locale.close, exact: true }).press('Enter')
        await expect(box).toHaveCount(0)
        expect(blocked, 'opening and discarding a report must not submit data').toEqual([])
      } finally { await context.close() }
    }
  })

  const colorsPdf = await syntheticPdf(['PT-CANARY-PAGE-1', 'PT-CANARY-PAGE-2', 'PT-CANARY-PAGE-3'])
  const alphaPdf = await syntheticPdf(['PT-CANARY-ALPHA'])
  const betaPdf = await syntheticPdf(['PT-CANARY-BETA'])
  const payload = (buffer: Buffer, name = 'synthetic-canary.pdf') => ({ name, buffer, mimeType: 'application/pdf' })
  const directory = await mkdtemp(join(tmpdir(), 'pdf-tools-live-canary-'))
  try {
    for (const flow of routeChecks) {
      await test.step(`download and independently inspect ${flow.path}`, async () => {
        const { context, blocked } = await noDocumentNetwork(true)
        try {
          const page = await context.newPage()
          const response = await page.goto(canaryUrl(baseURL, flow.path), { waitUntil: 'domcontentloaded' })
          expect(response?.status()).toBe(200)
          expect(digest(await response!.body()), flow.path).toBe(receipt.pages[flow.path])
          await page.locator('input[type=file]').setInputFiles(flow.kind === 'merge'
            ? [payload(alphaPdf, 'synthetic-canary-alpha.pdf'), payload(betaPdf, 'synthetic-canary-beta.pdf')]
            : payload(colorsPdf))
          const de = flow.path.startsWith('de/')
          if (flow.kind === 'split') {
            await page.getByRole('textbox', { name: de ? 'Seitenbereiche (kommagetrennt)' : 'Ranges (comma separated)', exact: true }).fill('3, 1-2')
          } else if (flow.kind === 'raster') {
            await page.getByRole('combobox', { name: de ? 'Auflösung' : 'Resolution', exact: true }).selectOption('96')
            await page.getByRole('textbox', { name: de ? 'Umzuwandelnde Seiten' : 'Pages to convert', exact: true }).fill('3, 1')
          }
          await page.getByRole('button', { name: flow.create, exact: true }).click()
          const results = page.getByRole('region', { name: flow.results, exact: true })
          await expect(results).toBeVisible()
          const path = join(directory, 'download')
          await save(page, results.getByRole('button', { name: flow.download, exact: true }), path)
          const args = ['-B', '../scripts/verify-canary-download.py', flow.kind, path]
          if ('standalone' in flow) {
            const standalone = join(directory, 'individual')
            await save(page, results.getByRole('button', { name: flow.standalone, exact: true }), standalone)
            args.push(standalone)
          }
          execFileSync('python3', args, { stdio: 'pipe', timeout: 10_000 })
          expect(blocked, 'document workflows made no forbidden requests').toEqual([])
        } finally { await context.close() }
      })
    }
  } finally { await rm(directory, { recursive: true, force: true }) }
  // Reject a moving deployment instead of attributing the output to the wrong SHA.
  await currentReceipt(request, baseURL, false)
  console.log(`PT-IMP-010 verified ${paths.length} route documents and ${routeChecks.length} downloaded workflows for ${expectedCommit}`)
})
