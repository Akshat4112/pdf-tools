import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'

const issueForm = 'https://github.com/Akshat4112/pdf-tools/issues/new?template=bug_report.yml'
const secret = 'PRIVATE_SYNTHETIC_164'

interface CopyAudit { attempts: string[]; deny: boolean }
declare global { interface Window { supportCopyAudit: CopyAudit } }

async function observe(page: Page, baseURL: string) {
  const origin = new URL(baseURL).origin
  const unexpected: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.protocol.startsWith('http') && (url.origin !== origin || request.method() !== 'GET' || request.postData() || url.search || request.url().includes(secret))) {
      unexpected.push(request.url())
    }
  })
  await page.addInitScript(() => {
    const audit: CopyAudit = { attempts: [], deny: false }
    window.supportCopyAudit = audit
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (value: string) => {
        audit.attempts.push(value)
        if (audit.deny) throw new DOMException('Denied by test', 'NotAllowedError')
      },
    } })
  })
  return unexpected
}

const readAudit = (page: Page) => page.evaluate(() => window.supportCopyAudit.attempts)
const expectedRevision = process.env.PDF_TOOLS_PUBLIC_BUILD_REVISION ?? (process.env.GITHUB_ACTIONS === 'true' ? process.env.GITHUB_SHA : undefined)

for (const locale of [
  { path: 'merge/', heading: 'Review bug-report details', open: 'Prepare a bug report', close: 'Discard report draft', box: 'Report text', warning: 'Public GitHub reports are visible to anyone', tool: 'Tool: merge', missing: 'Error code: Not available', copy: 'Copy report text', success: 'Report text copied. Nothing was sent.', revision: 'Public build revision', lang: 'en' },
  { path: 'de/merge/', heading: 'Angaben zum Fehlerbericht prüfen', open: 'Fehlerbericht vorbereiten', close: 'Berichtsentwurf verwerfen', box: 'Berichtstext', warning: 'Öffentliche GitHub-Berichte sind für alle sichtbar', tool: 'Werkzeug: merge', missing: 'Fehlercode: Nicht verfügbar', copy: 'Berichtstext kopieren', success: 'Berichtstext kopiert. Es wurde nichts gesendet.', revision: 'Öffentlicher Build-Stand', lang: 'de' },
  { path: 'es/merge/', heading: 'Revisar los datos del informe de error', open: 'Preparar un informe de error', close: 'Descartar el borrador', box: 'Texto del informe', warning: 'Los informes públicos de GitHub son visibles para cualquiera', tool: 'Herramienta: merge', missing: 'Código de error: No disponible', copy: 'Copiar el texto del informe', success: 'Texto copiado. No se ha enviado nada.', revision: 'Revisión de la compilación pública', lang: 'es' },
] as const) {
  test('PT-IMP-008: local report review, copy and discard on ' + locale.path, async ({ page, baseURL }) => {
    const unexpected = await observe(page, baseURL!)
    await page.goto(locale.path)
    const trigger = page.getByRole('button', { name: locale.open, exact: true })
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByRole('textbox', { name: locale.box })).toHaveCount(0)
    expect(await readAudit(page)).toEqual([])
    await trigger.focus()
    await trigger.press('Enter')
    const panel = page.getByRole('region', { name: locale.heading })
    await expect(panel).toBeVisible()
    await expect(panel).toHaveAttribute('lang', locale.lang)
    await expect(panel).toContainText(locale.warning)
    // The form is in English in every locale: the helper explains the exact
    // field and leaves other required inputs for the user to enter manually.
    await expect(panel).toContainText('Reproduction steps using synthetic data')
    const box = panel.getByRole('textbox', { name: locale.box })
    const template = await box.inputValue()
    expect(template).toContain(locale.tool)
    expect(template).toContain(locale.missing)
    expect(template).toContain('\n1. \n')
    if (expectedRevision && /^[a-f0-9]{40}$/.test(expectedRevision)) expect(template).toContain(locale.revision + ': ' + expectedRevision)
    const link = panel.getByRole('link')
    await expect(link).toHaveAttribute('href', issueForm)
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(link).toHaveAttribute('referrerpolicy', 'no-referrer')
    await box.fill(' ')
    await expect(panel.getByRole('button', { name: locale.copy })).toBeDisabled()
    await box.fill(template + '\nOnly a synthetic example.')
    expect(await readAudit(page)).toEqual([])
    await panel.getByRole('button', { name: locale.copy }).press('Enter')
    await expect(panel.getByRole('status')).toHaveText(locale.success)
    expect(await readAudit(page)).toEqual([template + '\nOnly a synthetic example.'])
    await page.getByRole('button', { name: locale.close }).press('Enter')
    await expect(panel).toHaveCount(0)
    await trigger.press('Enter')
    await expect(panel.getByRole('textbox', { name: locale.box })).toHaveValue(template)
    expect(await readAudit(page)).toHaveLength(1)
    expect(unexpected).toEqual([])
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
  })
}

test('PT-IMP-008: actual merge failure carries only known error code; copy denial selects reviewed text', async ({ page, baseURL }) => {
  const unexpected = await observe(page, baseURL!)
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto('merge/')
  const buffer = await readFile('../fixtures/pdf/F-001-plain-text-3p.pdf')
  const picker = page.locator('input[type="file"]')
  await picker.setInputFiles([{ name: 'first.pdf', mimeType: 'application/pdf', buffer }, { name: 'second.pdf', mimeType: 'application/pdf', buffer }])
  await expect(page.locator('.file-row')).toHaveCount(2)
  await picker.setInputFiles({ name: secret + '.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\n' + secret + '\n%%EOF') })
  await expect(page.locator('.file-row')).toHaveCount(3)
  await page.getByRole('button', { name: 'Merge PDFs', exact: true }).click()
  const failure = page.getByRole('alert', { name: 'Something went wrong', exact: true })
  await expect(failure).toBeVisible()
  await failure.getByText('Error details', { exact: true }).click()
  const code = await failure.locator('code').textContent()
  expect(code).toMatch(/^E-(INPUT|CONFIG|PROC|OUT|SYS)-\d{2}$/)
  await page.getByRole('button', { name: 'Prepare a report for this error', exact: true }).press('Enter')
  const panel = page.getByRole('region', { name: 'Review bug-report details' })
  const box = panel.getByRole('textbox', { name: 'Report text' })
  const initial = await box.inputValue()
  expect(initial).toContain('Tool: merge')
  expect(initial).toContain('Error code: ' + code)
  expect(initial).not.toContain(secret)
  expect(initial).not.toContain('first.pdf')
  expect(initial).not.toContain('second.pdf')
  expect(initial).not.toContain('%PDF-1.7')
  expect(initial).toContain('document hashes, job identifiers')
  expect(await readAudit(page)).toEqual([])
  await box.fill(initial + '\nSynthetic reproducer only.')
  await page.evaluate(() => { window.supportCopyAudit.deny = true })
  await panel.getByRole('button', { name: 'Copy report text' }).press('Enter')
  await expect(panel.getByRole('status')).toContainText('Copy was unavailable.')
  await expect(box).toBeFocused()
  expect(await box.evaluate(element => {
    const input = element as HTMLTextAreaElement
    const rect = input.getBoundingClientRect()
    return input.selectionStart === 0 && input.selectionEnd === input.value.length && rect.left >= 0 && rect.right <= window.innerWidth
  })).toBe(true)
  expect(await readAudit(page)).toEqual([initial + '\nSynthetic reproducer only.'])
  await failure.getByRole('button', { name: 'Review settings', exact: true }).click()
  await expect(panel).toHaveCount(0)
  expect(unexpected).toEqual([])
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
})

test('PT-IMP-008: unavailable report editor does not discard the active workspace', async ({ page }) => {
  const manifest: Record<string, { file: string }> = JSON.parse(readFileSync('dist/.vite/manifest.json', 'utf8'))
  await page.route('**/' + manifest['src/components/SupportReportEditor.tsx'].file, route => route.abort('failed'))
  await page.goto('merge/')
  const buffer = await readFile('../fixtures/pdf/F-001-plain-text-3p.pdf')
  await page.locator('input[type="file"]').setInputFiles([{ name: 'first.pdf', mimeType: 'application/pdf', buffer }, { name: 'second.pdf', mimeType: 'application/pdf', buffer }])
  await expect(page.locator('.file-row')).toHaveCount(2)
  await page.getByRole('button', { name: 'Prepare a bug report', exact: true }).press('Enter')
  await expect(page.getByText('The report review could not open. Your tool remains available.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Discard report draft', exact: true }).press('Enter')
  await expect(page.locator('.file-row')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Merge PDFs', exact: true })).toBeEnabled()
})
