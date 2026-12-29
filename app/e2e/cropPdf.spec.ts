import { test, expect, type Page } from '@playwright/test'
import { PDFDocument, PDFName, degrees, rgb } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function cropFixture() {
  const pdf = await PDFDocument.create()
  const rotated = pdf.addPage([280, 330])
  rotated.setMediaBox(-10, -20, 280, 330)
  rotated.setCropBox(30, 50, 180, 240)
  rotated.setRotation(degrees(90))
  for (let x = 35; x <= 190; x += 35) {
    for (let y = 55; y <= 275; y += 28) {
      rotated.drawRectangle({ x, y, width: 18, height: 20, color: rgb(x / 200, y / 280, x / 400) })
    }
  }
  rotated.drawText('Recoverable hidden margin', { x: 70, y: 58, size: 9 })
  const unselected = pdf.addPage([90, 110])
  unselected.setCropBox(11, 12, 65, 80)
  unselected.drawText('Unchanged', { x: 15, y: 40, size: 9 })
  return Buffer.from(await pdf.save())
}

async function exerciseRotatedCrop(page: Page, waitForSecondPreview: boolean) {
  await page.goto('./')
  await page.getByRole('searchbox').fill('Crop PDF')
  await page.getByRole('link', { name: /Crop PDF/ }).last().click()
  await expect(page).toHaveURL(/\/crop\/?$/)
  const source = await cropFixture()
  await page.locator('input[type=file]').setInputFiles({ name: 'offset.pdf', mimeType: 'application/pdf', buffer: source })
  await expect(page.getByText('Preview ready', { exact: true })).toBeVisible()
  await expect(page.getByText('Cropping is not redaction.', { exact: true })).toBeVisible()
  const apply = page.getByRole('button', { name: 'Crop PDF', exact: true })
  await expect(apply).toBeDisabled()
  await page.getByLabel('Left margin (pt)').fill('65')
  await expect(page.getByText(/less than 1 pt.*page 2/)).toBeVisible()
  await expect(apply).toBeDisabled()
  await page.getByLabel('Pages to crop').selectOption('selected')
  await page.getByLabel('Page ranges').fill('3')
  await expect(page.getByText(/Range '3' is not valid/)).toBeVisible()
  await page.getByLabel('Page ranges').fill('1')
  for (const [label, value] of [['Top', '15'], ['Right', '20'], ['Bottom', '25'], ['Left', '30']]) {
    await page.getByLabel(`${label} margin (pt)`).fill(value)
  }
  await expect(page.getByText(/190 × 140 pt visible/)).toBeVisible()
  const outline = page.locator('.crop-preview-outline')
  await expect(outline).toBeVisible()
  await expect(outline).toHaveCSS('left', /^\d/)
  const fraction = await outline.evaluate(el => el.getBoundingClientRect().width / el.parentElement!.getBoundingClientRect().width)
  expect(fraction).toBeCloseTo(190 / 240, 2)
  await page.getByLabel('Preview page').selectOption('2')
  await expect(page.getByText(/not selected and stays 65 × 80 pt visible/)).toBeVisible()
  await expect(outline).toHaveCount(0)
  // Counterfactual control only. Keep the existing quick-apply case unchanged.
  if (waitForSecondPreview) await expect(page.getByText('Preview ready', { exact: true })).toBeVisible()

  const dir = await mkdtemp(join(tmpdir(), 'pdf-crop-'))
  try {
    // Diagnostic-only instrumentation for this authored synthetic fixture.
    // Preserve the quick-apply path and the original Download acceptance assertion.
    // Record bounded phase/click/progress/error-code evidence, never DOM text,
    // PDF bytes, filenames, screenshots, traces, or external requests.
    await page.evaluate(() => {
      const timeline: Array<{ phase: string; preview: string; progress: number | null; errorCode: string | null; applyClicks: number }> = []
      let applyClicks = 0
      const collect = () => {
        const phase = document.querySelector('.state-panel.is-processing') ? 'processing'
          : document.querySelector('.state-panel.is-result') ? 'result'
          : document.querySelector('.state-panel.is-error') ? 'failed'
          : document.querySelector('.state-panel.is-cancelled') ? 'cancelled'
          : document.querySelector('.state-panel.is-preview') ? 'configure' : 'no-panel'
        const previewNode = document.querySelector('.crop-preview-frame')?.nextElementSibling
        const previewText = previewNode?.textContent?.trim()
        const preview = !previewNode ? 'absent'
          : previewText === 'Preview ready' ? 'ready'
          : previewText === 'Rendering preview…' ? 'rendering' : 'unavailable'
        const rawProgress = document.querySelector('.state-panel.is-processing [role="progressbar"]')?.getAttribute('aria-valuenow')
        const rawCode = document.querySelector('.state-panel.is-error code')?.textContent?.trim()
        const snapshot = {
          phase,
          preview,
          progress: rawProgress && /^\d{1,3}$/.test(rawProgress) ? Number(rawProgress) : null,
          errorCode: rawCode && /^E-[A-Z]+-\d{2}$/.test(rawCode) ? rawCode : null,
          applyClicks,
        }
        if (timeline.length === 0 || JSON.stringify(timeline.at(-1)) !== JSON.stringify(snapshot)) {
          if (timeline.length < 24) timeline.push(snapshot)
          else timeline[23] = snapshot
        }
      }
      const onClick = (event: Event) => {
        const button = event.target instanceof Element ? event.target.closest('button') : null
        if (button?.textContent?.trim() === 'Crop PDF') { applyClicks++; collect() }
      }
      document.addEventListener('click', onClick, true)
      const observer = new MutationObserver(collect)
      observer.observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class', 'aria-valuenow'] })
      collect()
      const carrier = globalThis as typeof globalThis & {
        __ptCropSyntheticDiagnostic?: { collect(): unknown; cleanup(): void }
      }
      carrier.__ptCropSyntheticDiagnostic = {
        collect() { collect(); return { applyClicks, timeline } },
        cleanup() {
          document.removeEventListener('click', onClick, true)
          observer.disconnect()
          delete carrier.__ptCropSyntheticDiagnostic
        },
      }
    })
    const downloadButton = page.getByRole('button', { name: /^Download / })
    try {
      await apply.click()
      await expect(downloadButton).toBeVisible()
    } catch (error) {
      const diagnostic = await page.evaluate(() => {
        const carrier = globalThis as typeof globalThis & {
          __ptCropSyntheticDiagnostic?: { collect(): unknown }
        }
        return carrier.__ptCropSyntheticDiagnostic?.collect() ?? { unavailable: true }
      }).catch(() => ({ unavailable: true }))
      console.info('PT synthetic crop phase diagnostic:', JSON.stringify(diagnostic))
      throw error
    } finally {
      await page.evaluate(() => {
        const carrier = globalThis as typeof globalThis & {
          __ptCropSyntheticDiagnostic?: { cleanup(): void }
        }
        carrier.__ptCropSyntheticDiagnostic?.cleanup()
      }).catch(() => {})
    }
    // A real click must reach a connected download anchor without leaving
    // temporary links in the workspace. Do not intercept or synthesize downloads.
    await page.evaluate(() => {
      document.body.dataset.cropDownloadClicks = '0'
      document.addEventListener('click', event => {
        if (event.target instanceof HTMLAnchorElement && event.target.download === 'offset-cropped.pdf' && event.target.isConnected) {
          document.body.dataset.cropDownloadClicks = String(Number(document.body.dataset.cropDownloadClicks) + 1)
        }
      }, { capture: true })
    })
    const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()])
    expect(download.suggestedFilename()).toBe('offset-cropped.pdf')
    await writeFile(join(dir, 'source.pdf'), source)
    await download.saveAs(join(dir, 'out.pdf'))
    await expect(page.locator('body')).toHaveAttribute('data-crop-download-clicks', '1')
    await expect(page.locator('a[download="offset-cropped.pdf"]')).toHaveCount(0)
    const [repeated] = await Promise.all([page.waitForEvent('download'), downloadButton.click()])
    expect(repeated.suggestedFilename()).toBe('offset-cropped.pdf')
    await repeated.saveAs(join(dir, 'repeat.pdf'))
    expect(await readFile(join(dir, 'repeat.pdf'))).toEqual(await readFile(join(dir, 'out.pdf')))
    await expect(page.locator('body')).toHaveAttribute('data-crop-download-clicks', '2')
    await expect(page.locator('a[download="offset-cropped.pdf"]')).toHaveCount(0)
    execFileSync('python3', ['-c', `
import pymupdf, sys
original = pymupdf.open(sys.argv[1])
output = pymupdf.open(sys.argv[2])
assert len(output) == len(original) == 2
assert output[0].rotation == original[0].rotation == 90
assert output[0].mediabox == original[0].mediabox
assert (output[0].rect.width, output[0].rect.height) == (190, 140), output[0].rect
assert output[1].cropbox == original[1].cropbox
assert output[1].get_pixmap().samples == original[1].get_pixmap().samples
whole = original[0].get_pixmap()
cropped = output[0].get_pixmap()
for x in range(3, cropped.width - 3, 5):
    for y in range(3, cropped.height - 3, 7):
        assert cropped.pixel(x, y) == whole.pixel(x + 30, y + 15), (x, y)
# Crop hides the fixture marker without deleting it. Restoring the original
# visible area in the independent reader must recover the text.
marker = 'Recoverable hidden margin'
assert marker in original[0].get_text()
assert marker not in output[0].get_text()
assert output[0].read_contents() == original[0].read_contents()
output[0].set_cropbox(original[0].cropbox)
assert marker in output[0].get_text()
`, join(dir, 'source.pdf'), join(dir, 'out.pdf')], { stdio: 'pipe' })
  } finally { await rm(dir, { recursive: true, force: true }) }
  await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await expect(page.locator('.file-row,canvas')).toHaveCount(0)
  await expect(apply).toBeDisabled()
}

test('rotated and offset source crop previews and downloads the same visible area', async ({ page }) => {
  await exerciseRotatedCrop(page, false)
})

test('rotated and offset source crop downloads after the second preview settles (diagnostic control)', async ({ page }) => {
  await exerciseRotatedCrop(page, true)
})

test('Crop PDF rejects signed-marked inputs without exposing a result', async ({ page }) => {
  await page.goto('crop/')
  const signedMarker = await PDFDocument.create()
  signedMarker.addPage()
  // Synthetic signature flag only; no real user data, certificate or signature.
  signedMarker.catalog.set(PDFName.of('AcroForm'), signedMarker.context.obj({ Fields: [], SigFlags: 1 }))
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetic-signature-indicator.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await signedMarker.save()),
  })
  await expect(page.getByRole('alert')).toContainText('digital signature indicator')
  await expect(page.getByRole('button', { name: 'Crop PDF', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
})

test('Crop PDF rejects a PDF above the page limit without loading a preview', async ({ page }) => {
  await page.goto('crop/')
  const oversized = await PDFDocument.create()
  for (let i = 0; i < 301; i++) oversized.addPage([72, 72])
  await page.locator('input[type=file]').setInputFiles({
    name: 'over-page-limit.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await oversized.save()),
  })
  await expect(page.getByRole('alert')).toContainText('limit is 300')
  await expect(page.getByRole('button', { name: 'Crop PDF', exact: true })).toBeDisabled()
  await expect(page.locator('canvas')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
})
