import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib'

const OPEN = '@protect-test–R6-open-87'
const OWNER = '--protect-test–R6-owner-92'
const fixturePath = 'protect-tests/harness.html'

async function pdf(signed = false) {
  const doc = await PDFDocument.create()
  const text = await doc.embedFont(StandardFonts.Helvetica)
  doc.addPage().drawText('Synthetic local encryption fixture', { font: text })
  doc.addPage().drawText('Second page remains selectable', { font: text })
  if (signed) doc.catalog.set(PDFName.of('Perms'), doc.context.obj({}))
  return Buffer.from(await doc.save())
}

function qpdf(...args: string[]) {
  const run = spawnSync(process.env.PDF_TOOLS_QPDF_PATH || 'qpdf', args, { encoding: 'utf8' })
  if (run.error) throw new Error('Install native qpdf (or set PDF_TOOLS_QPDF_PATH) for independent readback.')
  return run
}

async function start(page: Page, input: Buffer) {
  await page.getByLabel('Source PDF').setInputFiles({ name: 'local-fixture.pdf', mimeType: 'application/pdf', buffer: input })
  await page.getByLabel('Open password').fill(OPEN)
  await page.getByLabel('Owner password').fill(OWNER)
}

test('produces an AES-256 download with separate working passwords, limits and no secret traffic', async ({ page }, info) => {
  const origin = 'http://127.0.0.1:4189'
  const requests: { url: string; method: string; body: string | null }[] = []
  const messages: string[] = []
  page.context().on('request', request => {
    requests.push({ url: request.url(), method: request.method(), body: request.postData() })
  })
  page.on('console', message => messages.push(message.text()))
  page.on('pageerror', error => messages.push(error.message))
  await page.goto(fixturePath)
  const input = await pdf()
  const paths = [info.outputPath('protected-1.pdf'), info.outputPath('protected-2.pdf')]
  for (const output of paths) {
    await start(page, input)
    await page.getByRole('button', { name: 'Protect PDF' }).click()
    await expect(page.getByRole('status')).toHaveText('Protected copy ready', { timeout: 30_000 })
    await expect(page.getByLabel('Open password')).toHaveValue('')
    await expect(page.getByLabel('Owner password')).toHaveValue('')
    const saved = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Download protected PDF' }).click()
    await (await saved).saveAs(output)
  }
  expect(readFileSync(paths[0]).equals(readFileSync(paths[1]))).toBe(false)
  const encryption = qpdf(`--password=${OPEN}`, '--show-encryption', paths[0])
  expect(encryption.status).toBe(0)
  expect(encryption.stdout).toMatch(/R\s*=\s*6/)
  expect(encryption.stdout).toMatch(/AESv3/)
  expect(encryption.stdout).toMatch(/supplied password is user password/i)
  expect(encryption.stdout).toMatch(/print low resolution: allowed/i)
  expect(encryption.stdout).toMatch(/print high resolution: not allowed/i)
  expect(encryption.stdout).toMatch(/extract for any purpose: not allowed/i)
  expect(encryption.stdout).toMatch(/modify anything: not allowed/i)
  expect(qpdf(`--password=${OWNER}`, '--show-encryption', paths[0]).stdout).toMatch(/supplied password is owner password/i)
  const checked = qpdf(`--password=${OPEN}`, '--check', paths[0])
  expect(checked.status).toBe(0)
  expect(qpdf(`--password=${OPEN}`, '--show-npages', paths[0]).stdout.trim()).toBe('2')
  expect(qpdf('--password=incorrect', '--check', paths[0]).status).not.toBe(0)
  expect(qpdf('--check', paths[0]).status).not.toBe(0)
  // qpdf is a separate native executable. Check preserved text with a second
  // parser, from its explicitly decrypted copy, not a string in the fixture DOM.
  const plain = info.outputPath('readback.pdf')
  expect(qpdf(`--password=${OPEN}`, '--decrypt', paths[0], plain).status).toBe(0)
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const loading = getDocument({ data: new Uint8Array(readFileSync(plain)), verbosity: 0, useSystemFonts: true })
  try {
    const doc = await loading.promise
    for (const [i, expected] of ['Synthetic local encryption fixture', 'Second page remains selectable'].entries()) {
      const content = await (await doc.getPage(i+1)).getTextContent()
      expect(content.items.map(item => 'str' in item ? item.str : '').join('')).toContain(expected)
    }
  } finally { await loading.destroy() }
  expect(requests.some(r => r.url.endsWith('.wasm'))).toBe(true)
  expect(requests.every(r => r.url.startsWith(origin + '/pdf-tools/') && r.method === 'GET' && r.body == null)).toBe(true)
  const observations = [...requests.map(r => decodeURIComponent(r.url)), ...messages].join('\n')
  for (const secret of [OPEN, OWNER, 'R6-open-87', 'R6-owner-92', 'local-fixture.pdf']) {
    expect(observations).not.toContain(secret)
  }
  expect(await page.evaluate(async () => ({
    stored: localStorage.length + sessionStorage.length + (await indexedDB.databases()).length + (await caches.keys()).length,
    cookies: document.cookie,
  }))).toEqual({ stored: 0, cookies: '' })
})

test('rejects signed, malformed, and already encrypted inputs without exposing a download', async ({ page }, info) => {
  await page.goto(fixturePath)
  const input = await pdf()
  await start(page, input)
  await page.getByRole('button', { name: 'Protect PDF' }).click()
  await expect(page.getByRole('status')).toHaveText('Protected copy ready')
  const output = info.outputPath('already-protected.pdf')
  const saved = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download protected PDF' }).click()
  await (await saved).saveAs(output)
  for (const bad of [await pdf(true), Buffer.from('%PDF-1.7\ntruncated'), readFileSync(output)]) {
    await start(page, bad)
    await page.getByRole('button', { name: 'Protect PDF' }).click()
    await expect(page.getByRole('status')).toHaveText('Protection refused')
    await expect(page.getByRole('link', { name: 'Download protected PDF' })).toBeHidden()
  }
})

test('cancel terminates an in-flight job before it can offer a download', async ({ page }) => {
  let release = () => {}
  let requested = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const atGate = new Promise<void>(resolve => { requested = resolve })
  await page.context().route('**/*.wasm', async route => {
    requested()
    await gate
    try { await route.abort() } catch { /* The worker might already have gone away. */ }
  })
  try {
    await page.goto(fixturePath)
    await start(page, await pdf())
    await page.getByRole('button', { name: 'Protect PDF' }).click()
    await atGate
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('status')).toHaveText('Canceled')
    await expect(page.getByRole('link', { name: 'Download protected PDF' })).toBeHidden()
    await expect(page.getByRole('button', { name: 'Protect PDF' })).toBeEnabled()
  } finally { release() }
})
