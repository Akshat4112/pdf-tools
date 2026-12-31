import { test, expect, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { unzipSync } from 'fflate'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { png } from '../src/__tests__/imageFixtures'
import { SITE_URL } from '../src/lib/pageMetadata'
import { SITE_BASE } from '../src/lib/siteConfig'

const copy = [
  ['', 'Herramientas PDF gratuitas en el navegador'],
  ['merge/', 'Unir archivos PDF'],
  ['split/', 'Dividir un archivo PDF'],
  ['images-to-pdf/', 'Convertir imágenes a PDF'],
] as const
const upload = (page: Page) => page.locator('input[type=file]')
async function pdf(name: string, widths: number[]) {
  const d = await PDFDocument.create()
  for (const width of widths) d.addPage([width, 400])
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(await d.save()) }
}
async function result(page: Page) {
  const pane = page.getByRole('region', { name: 'Resultados', exact: true })
  await expect(pane).toBeVisible()
  await expect(pane.getByText('En un teléfono o una tableta', { exact: false })).toBeVisible()
  const pending = page.waitForEvent('download')
  await pane.getByRole('button', { name: /^Descargar / }).click()
  const file = await pending
  return { name: file.suggestedFilename(), bytes: await readFile((await file.path())!) }
}
// Use a second PDF implementation and the Python ZIP reader; do not rely on
// the same writer embedded in the demo to confirm its own output structure.
const readback = (bytes: Uint8Array, zipped = false): number[][][] => JSON.parse(execFileSync('python3', ['-c', `
import io, json, sys, zipfile, pymupdf
data = sys.stdin.buffer.read()
if sys.argv[1] == "zip":
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        assert archive.testzip() is None
        docs = [archive.read(name) for name in archive.namelist()]
else:
    docs = [data]
def geometry(raw):
    with pymupdf.open(stream=raw, filetype="pdf") as doc:
        return [[float(page.rect.width), float(page.rect.height)] for page in doc]
print(json.dumps([geometry(raw) for raw in docs]))
`, zipped ? 'zip' : 'pdf'], { input: bytes, encoding: 'utf-8' }))
async function reset(page: Page, expectedPicker: string, button: string) {
  await page.getByRole('button', { name: 'Empezar de nuevo', exact: true }).click()
  await expect(page.getByRole('button', { name: expectedPicker, exact: true })).toBeVisible()
  await expect(page.locator('.file-row')).toHaveCount(0)
  await expect(page.getByRole('button', { name: button, exact: true })).toBeDisabled()
}

test('PT-LOC-002: only four physical Spanish routes, readable no-JS copy and exact three-way canonicals', async ({ browser, baseURL, request }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false })
  try {
    const page = await context.newPage()
    for (const [path, title] of copy) {
      expect(existsSync(`dist/es/${path}index.html`)).toBe(true)
      await page.goto(`es/${path}`)
      await expect(page.locator('html')).toHaveAttribute('lang', 'es')
      await expect(page.locator('noscript h1')).toHaveText(title)
      await expect(page.locator('noscript main')).toContainText(/Activa JavaScript/)
      await page.keyboard.press('Tab')
      await expect(page.getByRole('link', { name: 'Saltar al contenido principal', exact: true })).toBeFocused()
      await expect(page.getByRole('contentinfo').getByText('Ayuda y transparencia')).toBeVisible()
      for (const [locale, prefix] of [['en', ''], ['de', 'de/'], ['es', 'es/']] as const) {
        const response = await request.get(prefix + path)
        expect(response.status()).toBe(200)
        const html = await response.text()
        expect(html).toContain(`rel="canonical" href="${SITE_URL}${prefix}${path}"`)
        for (const [language, target] of [['en', ''], ['de', 'de/'], ['es', 'es/'], ['x-default', '']])
          expect(html, locale).toContain(`hreflang="${language}" href="${SITE_URL}${target}${path}"`)
      }
    }
    for (const disabled of ['rotate/', 'reader/', 'crop/', 'fill-forms/', 'privacy/'])
      expect(existsSync(`dist/es/${disabled}index.html`)).toBe(false)
    await page.goto('es/')
    await expect(page.locator('noscript').getByRole('link', { name: 'Ver el catálogo completo (en inglés)' })).toHaveAttribute('hreflang', 'en')
  } finally { await context.close() }
})

test.describe('Spanish static entry links', () => {
  test.use({ javaScriptEnabled: false })

  test('PT-LOC-002: only published English counterparts link to Spanish without JavaScript', async ({ page }) => {
    for (const [path, title] of copy) {
      await page.goto(path || './')
      const spanish = page.locator('noscript').getByRole('link', { name: 'Versión en español', exact: true })
      await expect(spanish).toBeVisible()
      await expect(spanish).toHaveAttribute('lang', 'es')
      await expect(spanish).toHaveAttribute('hreflang', 'es')
      await expect(spanish).toHaveAttribute('href', SITE_BASE + 'es/' + path)
      // Exercise the real tab order: focusing the link directly hides regressions
      // where keyboard users must traverse the entire English catalogue first.
      for (let press = 0; press < 4; press++) {
        await page.keyboard.press('Tab')
        if (await spanish.evaluate(link => link === document.activeElement)) break
      }
      await expect(spanish).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(url => url.pathname === SITE_BASE + 'es/' + path)
      await expect(page.locator('noscript h1')).toHaveText(title)
    }

    for (const path of ['rotate/', 'compare-pdfs/']) {
      await page.goto(path)
      await expect(page.locator('noscript a[hreflang="es"]')).toHaveCount(0)
    }
  })
})

test('PT-LOC-002: Spanish merge, recover invalid input, keep order and reset', async ({ page }) => {
  await page.goto('es/merge/')
  await expect(page.getByRole('heading', { name: 'Unir PDF', exact: true })).toBeVisible()
  const merge = page.getByRole('button', { name: 'Unir PDF', exact: true })
  await upload(page).setInputFiles({ name: 'invalido.pdf', mimeType: 'application/pdf', buffer: Buffer.from([1, 2, 3]) })
  await expect(page.getByRole('alert')).toHaveText('No se pudo leer este archivo como PDF ni como imagen.')
  await expect(merge).toBeDisabled()
  await page.getByRole('button', { name: 'Quitar archivos', exact: true }).click()
  await upload(page).setInputFiles([await pdf('primero.pdf', [300, 310]), await pdf('segundo.pdf', [320])])
  await page.getByRole('button', { name: 'Mover hacia arriba: segundo.pdf', exact: true }).press('Enter')
  await merge.click()
  const { bytes } = await result(page)
  expect((await PDFDocument.load(bytes)).getPages().map(p => p.getWidth())).toEqual([320, 300, 310])
  expect(readback(bytes)).toEqual([[[320, 400], [300, 400], [310, 400]]])
  await reset(page, 'Seleccionar archivos', 'Unir PDF')
})

test('PT-LOC-002: Spanish split, localized range recovery, preserved mode/download/reset', async ({ page }) => {
  await page.goto('split/')
  await upload(page).setInputFiles(await pdf('orden.pdf', [300, 310, 320, 330]))
  await page.getByRole('radio', { name: /Custom ranges/ }).check()
  const range = page.locator('#split-ranges')
  await range.fill('4, 1-2')
  const locale = page.getByRole('combobox', { name: 'Language' })
  await locale.focus()
  await locale.selectOption('es')
  await expect(page).toHaveURL(/\/es\/split\/$/)
  await expect(page.getByRole('combobox', { name: 'Idioma' })).toBeFocused()
  await expect(range).toHaveValue('4, 1-2')
  await expect(page.locator('.file-name')).toHaveText('orden.pdf')
  await range.fill('4-1')
  await expect(page.getByText('El rango «4-1» tiene el orden invertido.').first()).toBeVisible()
  const split = page.getByRole('button', { name: 'Dividir PDF', exact: true })
  await expect(split).toBeDisabled()
  await range.fill('4, 1-2')
  await split.click()
  const { bytes } = await result(page)
  const contents = Object.values(unzipSync(bytes))
  expect(contents).toHaveLength(2)
  expect((await Promise.all(contents.map(data => PDFDocument.load(data)))).map(doc => doc.getPages().map(p => p.getWidth()))).toEqual([[330], [300, 310]])
  expect(readback(bytes, true)).toEqual([[[330, 400]], [[300, 400], [310, 400]]])
  await reset(page, 'Seleccionar archivos', 'Dividir PDF')
})

test('PT-LOC-002: Spanish images, invalid PNG, retained source after margin correction and verified PDF', async ({ page }) => {
  await page.goto('es/images-to-pdf/')
  await upload(page).setInputFiles([
    { name: 'imagen-í.png', mimeType: 'image/png', buffer: Buffer.from(png(80, 40)) },
    { name: 'danada.png', mimeType: 'image/png', buffer: Buffer.from(png(80, 40, 9)) },
  ])
  await expect(page.getByText('La imagen o sus metadatos de orientación están dañados. Selecciona otro archivo.')).toBeVisible()
  await page.getByRole('button', { name: 'Quitar esta imagen: danada.png', exact: true }).click()
  const margin = page.getByLabel('Márgenes (puntos)', { exact: true })
  await margin.fill('')
  await expect(page.getByText('Ingresa un margen de cero puntos o más.').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Crear PDF', exact: true })).toBeDisabled()
  await margin.fill('0')
  await expect(page.locator('.file-name')).toHaveText('imagen-í.png')
  await expect(page.getByRole('region', { name: 'Vistas previas del diseño de página' })).toBeVisible()
  await page.getByRole('combobox', { name: 'Tamaño de página' }).selectOption('original')
  await page.getByRole('combobox', { name: 'PPP para el tamaño original' }).selectOption('96')
  await page.getByRole('button', { name: 'Crear PDF', exact: true }).click()
  const { bytes } = await result(page)
  const doc = await PDFDocument.load(bytes)
  expect(doc.getPages().map(p => [p.getWidth(), p.getHeight()])).toEqual([[60, 30]])
  expect(readback(bytes)).toEqual([[[60, 30]]])
  await reset(page, 'Seleccionar imágenes', 'Crear PDF')
})

test('PT-LOC-002: direct German entry waits for locale without rendering English', async ({ page }) => {
  let resume!: () => void
  const pause = new Promise<void>(resolve => { resume = resolve })
  let started!: () => void
  const waiting = new Promise<void>(resolve => { started = resolve })
  await page.route(/germanUi-.*\.js$/, async route => { started(); await pause; await route.continue() })
  const navigation = page.goto('de/merge/', { waitUntil: 'commit' })
  try {
    await navigation
    await waiting
    await expect(page.locator('#root')).toBeEmpty()
  } finally { resume() }
  await expect(page.getByRole('heading', { name: 'PDF zusammenfügen', exact: true })).toBeVisible()
})

test('PT-LOC-002: unavailable Spanish chunk offers recovery and does not erase active inputs', async ({ page }) => {
  await page.route(/spanishUi-.*\.js$/, route => route.abort())
  await page.goto('split/')
  await upload(page).setInputFiles(await pdf('held.pdf', [300, 320]))
  await page.getByRole('combobox', { name: 'Language' }).selectOption('es')
  await expect(page.getByRole('alert')).toHaveText('Could not load the language. Try again.')
  await expect(page).toHaveURL(url => url.pathname === SITE_BASE + 'split/')
  await expect(page.locator('.file-name')).toHaveText('held.pdf')
  await page.goto('es/split/')
  await expect(page.getByRole('alert')).toContainText('No se pudo cargar el idioma.')
  await expect(page.getByRole('link', { name: 'Abrir herramientas en inglés' })).toHaveAttribute('href', SITE_BASE)
})

test('PT-LOC-002: cold English entry does not request the non-English dictionaries', async ({ page }) => {
  const dictionaries: string[] = []
  page.on('request', request => { if (/(?:german|spanish)Ui-.*\.js(?:\?|$)/.test(request.url())) dictionaries.push(request.url()) })
  await page.goto('./')
  await expect(page.getByRole('combobox', { name: 'Language' })).toBeVisible()
  expect(dictionaries).toEqual([])
})

test('PT-LOC-002: Spanish scan pairing recovers from missing and extra stacks', async ({ page }) => {
  await page.goto('es/merge/')
  const toggle = page.getByRole('checkbox', { name: 'Alternar anversos y reversos escaneados', exact: true })
  const run = page.getByRole('button', { name: 'Unir páginas alternadas', exact: true })
  await upload(page).setInputFiles(await pdf('frentes.pdf', [300, 310]))
  await toggle.check()
  await expect(run).toBeDisabled()
  await expect(page.getByText('Selecciona exactamente dos archivos PDF escaneados.', { exact: true })).toBeVisible()
  await upload(page).setInputFiles([await pdf('reversos.pdf', [320, 330, 340]), await pdf('extra.pdf', [350])])
  await expect(run).toBeDisabled()
  await expect(page.getByText('Selecciona exactamente dos archivos PDF escaneados.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Quitar este archivo: extra.pdf', exact: true }).click()
  await expect(run).toBeEnabled()
  await page.getByText('Mostrar todas las páginas de salida', { exact: false }).click()
  const items = page.getByRole('list', { name: 'Orden de las páginas alternadas', exact: true }).getByRole('listitem')
  await expect(items).toHaveText(['Anverso 1', 'Reverso 1', 'Anverso 2', 'Reverso 2', 'Reverso 3 (sin pareja)'])
  await page.getByRole('checkbox', { name: 'Invertir el orden de los reversos antes de emparejar', exact: true }).check()
  await expect(items).toHaveText(['Anverso 1', 'Reverso 3', 'Anverso 2', 'Reverso 2', 'Reverso 1 (sin pareja)'])
  await run.click()
  const { bytes } = await result(page)
  expect(readback(bytes)).toEqual([[[300, 400], [340, 400], [310, 400], [330, 400], [320, 400]]])
  await reset(page, 'Seleccionar archivos', 'Unir PDF')
  await expect(toggle).toHaveCount(0)
})

test('PT-LOC-002: Spanish scan pairing explains the combined page limit', async ({ page }) => {
  await page.goto('es/merge/')
  await upload(page).setInputFiles([
    await pdf('frentes.pdf', Array<number>(151).fill(300)),
    await pdf('reversos.pdf', Array<number>(150).fill(301)),
  ])
  await page.getByRole('checkbox', { name: 'Alternar anversos y reversos escaneados', exact: true }).check()
  await expect(page.getByRole('alert')).toHaveText('El PDF resultante tendría 301 páginas; el límite actual es 300.')
  await expect(page.getByRole('button', { name: 'Unir páginas alternadas', exact: true })).toBeDisabled()
  await expect(page.getByRole('region', { name: 'Resultados', exact: true })).toHaveCount(0)
})
