import { test, expect } from '@playwright/test'
import { PDFDocument, PDFName, degrees, rgb } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Diagnostic-only: opt-in in the bounded workflow. The baseline uses the
// existing test without any browser hook. Do not merge this instrumentation.
const captureCropTiming = process.env.CROP_QA_DIAGNOSTIC === '1'

type PreviewState = 'ready' | 'rendering' | 'other'
type Phase = 'configure' | 'processing' | 'result' | 'failed' | 'cancelled' | 'other'
type Snap = {phase: Phase;preview: PreviewState;progress: number|null;errorCode: string|null;downloadPresent: boolean}
type InputEventSample = {kind: 'pointerdown'|'pointerup'|'click'|'click-bubble';target: 'apply'|'other-button'|'canvas'|'other';trusted: boolean;preview: PreviewState;applyDisabled: boolean|null;applyTop: number|null;applyHeight: number|null;clientY: number|null;ms: number}
type CropProbe = {armed: boolean;started: number;errors:number;rejections:number;inputs: InputEventSample[];transitions:(Snap&{ms:number})[]}
type CropProbeWindow = Window & { __cropQaProbe?: CropProbe }

async function installCropProbe(page: import('@playwright/test').Page) {
  // Synthetic-only observation; no network, extra input, timeout, retry,
  // preview wait, or result changes. Arm before React's page-2 change handler.
  await page.addInitScript(() => {
    const probe: CropProbe = {armed:false,started:0,errors:0,rejections:0,inputs:[],transitions:[]}
    ;(window as CropProbeWindow).__cropQaProbe=probe
    const previewState=():PreviewState=>{
      const status=Array.from(document.querySelectorAll('section[aria-label="Crop preview"] p[role="status"]'))
      if(status.some(node=>node.textContent==='Preview ready'))return 'ready'
      if(status.some(node=>node.textContent==='Rendering preview…'))return 'rendering'
      return 'other'
    }
    const snapshot=():Snap=>{
      const panel=document.querySelector('.state-panel')
      const phase:Phase=panel?.classList.contains('is-preview')?'configure':panel?.classList.contains('is-processing')?'processing':
        panel?.classList.contains('is-result')?'result':panel?.classList.contains('is-error')?'failed':
        panel?.classList.contains('is-cancelled')?'cancelled':'other'
      const raw=panel?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')
      const value=raw==null?NaN:Number(raw)
      const code=panel?.querySelector('.error-details code')?.textContent??''
      return {phase,preview:previewState(),progress:Number.isFinite(value)&&value>=0&&value<=100?value:null,
        errorCode:/^E-[A-Z]+-\d{2}$/.test(code)?code:null,downloadPresent:Boolean(panel?.querySelector('button.btn-download'))}
    }
    const elapsed=()=>Math.min(60_000,Math.max(0,Math.round(performance.now()-probe.started)))
    function record(){
      if(!probe.armed||probe.transitions.length>=24)return
      const next=snapshot(),last=probe.transitions.at(-1)
      if(!last||next.phase!==last.phase||next.preview!==last.preview||next.progress!==last.progress||
          next.errorCode!==last.errorCode||next.downloadPresent!==last.downloadPresent)probe.transitions.push({...next,ms:elapsed()})
    }
    const observer=new MutationObserver(record)
    document.addEventListener('change',event=>{
      const select=event.target
      if(probe.armed||!(select instanceof HTMLSelectElement)||select.value!=='2'||!select.closest('label')?.textContent?.trim().startsWith('Preview page'))return
      probe.armed=true;probe.started=performance.now();record()
      // Observe only allowlisted phase/progress values, never document text or bytes.
      observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','aria-valuenow']})
    },{capture:true})
    function sample(kind:InputEventSample['kind'],event:Event){
      if(!probe.armed||probe.inputs.length>=12||!(event.target instanceof Element))return
      const button=event.target.closest('button'),apply=document.querySelector<HTMLButtonElement>('.state-panel.is-preview button.btn-primary')
      // Record the actual target even if a layout shift sends the click elsewhere.
      const target=button&&(button===apply||button.textContent?.trim()==='Crop PDF'&&Boolean(button.closest('.state-panel.is-preview')))?'apply':button?'other-button':event.target.closest('canvas')?'canvas':'other'
      const rect=apply?.getBoundingClientRect()
      const y=event instanceof MouseEvent?Math.round(event.clientY):null
      probe.inputs.push({kind,target,trusted:event.isTrusted,preview:previewState(),applyDisabled:apply?.disabled??null,
        applyTop:rect?Math.round(rect.top):null,applyHeight:rect?Math.round(rect.height):null,clientY:y,ms:elapsed()})
      record()
    }
    for(const kind of ['pointerdown','pointerup','click'] as const)document.addEventListener(kind,event=>sample(kind,event),{capture:true})
    document.addEventListener('click',event=>sample('click-bubble',event))
    window.addEventListener('error',()=>{if(probe.armed)probe.errors=Math.min(20,probe.errors+1)})
    window.addEventListener('unhandledrejection',()=>{if(probe.armed)probe.rejections=Math.min(20,probe.rejections+1)})
  })
}

async function emitCropProbe(page: import('@playwright/test').Page, outcome: 'passed' | 'failed',project:string) {
  try {
    const evidence = await page.evaluate(() => (window as CropProbeWindow).__cropQaProbe??null)
    console.log('CROP_QA_DIAGNOSTIC ' + JSON.stringify({ outcome, project, probe:evidence }))
  } catch {
    // Diagnostic failure must not replace the real assertion failure.
    console.log('CROP_QA_DIAGNOSTIC ' + JSON.stringify({ outcome, project, unavailable: true }))
  }
}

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

test('rotated and offset source crop previews and downloads the same visible area', async ({ page },testInfo) => {
  if (captureCropTiming) await installCropProbe(page)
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

  const dir = await mkdtemp(join(tmpdir(), 'pdf-crop-'))
  try {
    await apply.click()
    const downloadButton = page.getByRole('button', { name: /^Download / })
    await expect(downloadButton).toBeVisible()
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
  } catch (error) {
    if (captureCropTiming) await emitCropProbe(page, 'failed',testInfo.project.name)
    throw error
  } finally { await rm(dir, { recursive: true, force: true }) }
  await page.getByRole('button', { name: 'Start over', exact: true }).click()
  await expect(page.locator('.file-row,canvas')).toHaveCount(0)
  await expect(apply).toBeDisabled()
  if (captureCropTiming) await emitCropProbe(page, 'passed',testInfo.project.name)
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
