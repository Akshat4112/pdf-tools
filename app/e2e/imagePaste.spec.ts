import { execFileSync } from 'node:child_process'
import { expect, test, type Locator } from '@playwright/test'
import { png } from '../src/__tests__/imageFixtures'

type ClipboardFile = { name: string; type: string; bytes: number[] }
function paste(target: Locator, files: ClipboardFile[]) {
  return target.evaluate((node, files) => {
    const data = new DataTransfer()
    data.setData('text/plain', 'PRIVATE_CLIPBOARD_TEXT_NEVER_READ')
    for (const { name, type, bytes } of files) data.items.add(new File([new Uint8Array(bytes)], name, { type }))
    // Simulate the DOM event that the browser delivers after a user Paste action;
    // no actual system clipboard contents or browser permission are needed.
    return node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, files)
}
function sample(name: string, width: number, height: number): ClipboardFile {
  return { name, type: 'image/png', bytes: [...png(width, height)] }
}

test('user paste is scoped, private, validated, reorderable, downloadable and resettable', async ({ context, page, baseURL }) => {
  const unexpected: string[] = []
  const origin = new URL(baseURL!).origin
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url())
    if (['blob:', 'data:'].includes(url.protocol)) return route.fallback()
    if (url.origin === origin && url.pathname.startsWith('/pdf-tools/') && !url.search &&
        request.method() === 'GET' && request.postDataBuffer() === null) return route.fallback()
    unexpected.push('Unexpected request')
    return route.abort()
  })
  page.on('pageerror', () => unexpected.push('Page error'))
  await page.addInitScript(() => {
    const forbid = () => { throw new Error('The app must not read the system clipboard or clipboard text') }
    if (typeof Clipboard !== 'undefined') {
      Object.defineProperty(Clipboard.prototype, 'read', { value: forbid })
      Object.defineProperty(Clipboard.prototype, 'readText', { value: forbid })
    }
    DataTransfer.prototype.getData = forbid
    const writes: string[] = []
    Object.assign(window, { pasteTestWrites: writes })
    for (const key of ['setItem', 'removeItem', 'clear'] as const) {
      const original = Storage.prototype[key]
      Object.defineProperty(Storage.prototype, key, {
        value: function (this: Storage, ...args: string[]) {
          writes.push(key)
          return Reflect.apply(original, this, args)
        },
      })
    }
  })
  await page.goto('images-to-pdf/')
  const target = page.getByRole('group', { name: 'Paste a JPG or PNG image', exact: true })
  await target.focus()
  await expect(target).toBeFocused()
  expect(await paste(target, [])).toBe(true)
  await expect(page.getByRole('alert')).toContainText('Paste a copied JPG or PNG image')
  expect(await paste(target, [{ name: 'no.gif', type: 'image/gif', bytes: [71, 73, 70] }])).toBe(true)
  await expect(page.locator('.file-row')).toHaveCount(0)

  // Keep the existing file picker, and append clipboard images to its working selection.
  await page.locator('input[type=file]').setInputFiles({ name: 'picked.png', mimeType: 'image/png', buffer: Buffer.from(png(80, 40)) })
  await expect(page.locator('.file-row')).toHaveCount(1)
  await target.focus()
  expect(await paste(target, [
    sample('pasted-first.png', 120, 40), sample('pasted-second.png', 64, 40),
    { name: 'no.gif', type: 'image/gif', bytes: [71, 73, 70] },
  ])).toBe(false)
  await expect(page.getByRole('alert')).toContainText('Other clipboard files were ignored')
  await expect(page.locator('.file-row')).toHaveCount(3)
  await expect(page.getByRole('region', { name: 'File selection' }).getByText('pasted-first.png', { exact: true })).toBeVisible()

  const margin = page.getByLabel('Margins (points)')
  await margin.focus()
  expect(await paste(margin, [sample('not-in-settings.png', 80, 40)])).toBe(true)
  await expect(page.locator('.file-row')).toHaveCount(3)
  await page.getByRole('button', { name: 'Move earlier: pasted-first.png', exact: true }).click()
  await page.getByRole('combobox', { name: 'Page size', exact: true }).selectOption('original')
  await page.getByRole('combobox', { name: 'Original size DPI', exact: true }).selectOption('96')
  await margin.fill('0')
  await page.getByRole('button', { name: 'Create PDF', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^Download / }).click()])
  const filename = await download.path()
  expect(filename).toBeTruthy()
  execFileSync('python3', ['-c', `
import pymupdf, sys
doc = pymupdf.open(sys.argv[1])
assert len(doc) == 3
assert [tuple(p.rect)[2:] for p in doc] == [(90,30),(60,30),(48,30)]
for p in doc:
    image = p.get_pixmap()
    assert image.pixel(image.width//4,image.height//4) == (255,0,0)
    assert image.pixel(3*image.width//4,3*image.height//4) == (255,255,0)
`, filename!], { stdio: 'pipe' })
  await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await expect(page.getByText('No images selected yet.')).toBeVisible()
  await expect(page.locator('.file-row')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { pasteTestWrites: string[] }).pasteTestWrites)).toEqual([])
  expect(unexpected).toEqual([])
})

test('paste uses the existing file-count guard and its late read cannot resurrect cleared images', async ({ page }) => {
  await page.addInitScript(() => {
    const native = File.prototype.arrayBuffer
    const state = { reads: 0, pending: [] as Array<() => void> }
    Object.assign(window, { pasteTestState: state })
    File.prototype.arrayBuffer = function () {
      state.reads++
      if (this.name !== 'slow-paste.png') return native.call(this)
      return new Promise<ArrayBuffer>((resolve, reject) => {
        state.pending.push(() => { void native.call(this).then(resolve, reject) })
      })
    }
  })
  await page.goto('images-to-pdf/')
  const target = page.getByRole('group', { name: 'Paste a JPG or PNG image', exact: true })
  await target.focus()
  await paste(target, Array.from({ length: 301 }, (_, i) => ({ name: `image-${i}.png`, type: 'image/png', bytes: [0] })))
  await expect(page.getByRole('alert')).toContainText('Choose at most 300 files')
  expect(await page.evaluate(() => (window as unknown as { pasteTestState: { reads: number } }).pasteTestState.reads)).toBe(0)
  await page.locator('input[type=file]').setInputFiles({ name: 'picked.png', mimeType: 'image/png', buffer: Buffer.from(png()) })
  await expect(page.locator('.file-row')).toHaveCount(1)
  await target.focus()
  await paste(target, [sample('slow-paste.png', 80, 40)])
  await expect.poll(() => page.evaluate(() => (window as unknown as { pasteTestState: { pending: unknown[] } }).pasteTestState.pending.length)).toBe(1)
  await page.getByRole('button', { name: 'Clear files', exact: true }).click()
  await page.evaluate(() => {
    const state = (window as unknown as { pasteTestState: { pending: Array<() => void> } }).pasteTestState
    state.pending.splice(0).forEach(release => release())
  })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(page.getByText('No images selected yet.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create PDF', exact: true })).toBeDisabled()
})

test('Spanish clipboard paste keeps localized guidance and a downloadable PDF', async ({ page }) => {
  await page.goto('es/images-to-pdf/')
  const target = page.getByRole('group', { name: 'Pegar una imagen JPG o PNG', exact: true })
  await target.focus()
  await expect(target).toBeFocused()
  expect(await paste(target, [])).toBe(true)
  await expect(page.getByRole('alert')).toContainText('Pega una imagen JPG o PNG copiada')
  expect(await paste(target, [sample('imagen-pegada.png', 80, 40)])).toBe(false)
  await expect(page.locator('.file-name')).toHaveText('imagen-pegada.png')
  await page.getByRole('button', { name: 'Crear PDF', exact: true }).click()
  const pending = page.waitForEvent('download')
  await page.getByRole('region', { name: 'Resultados', exact: true }).getByRole('button', { name: /^Descargar / }).click()
  const file = await pending
  execFileSync('python3', ['-c', 'import sys, pymupdf; d=pymupdf.open(sys.argv[1]); assert len(d)==1 and len(d[0].get_images())==1', (await file.path())!])
})
