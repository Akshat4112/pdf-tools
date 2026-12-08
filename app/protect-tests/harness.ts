import { protectPdf } from '../src/engines/qpdf/protect'
import { CancelledError } from '../src/jobs/orchestrator'

const source = document.querySelector<HTMLInputElement>('#source')!
const openPassword = document.querySelector<HTMLInputElement>('#open-password')!
const ownerPassword = document.querySelector<HTMLInputElement>('#owner-password')!
const run = document.querySelector<HTMLButtonElement>('#run')!
const cancel = document.querySelector<HTMLButtonElement>('#cancel')!
const download = document.querySelector<HTMLAnchorElement>('#download')!
const status = document.querySelector<HTMLElement>('[role=status]')!
let job: AbortController | undefined
const reset = () => {
  if (download.href.startsWith('blob:')) URL.revokeObjectURL(download.href)
  download.removeAttribute('href')
  download.hidden = true
}

source.addEventListener('change', reset)
cancel.addEventListener('click', () => job?.abort())
run.addEventListener('click', async () => {
  reset()
  const file = source.files?.[0]
  if (!file) return
  const settings = { openPassword: openPassword.value, ownerPassword: ownerPassword.value,
    permissions: { print: 'low', modify: 'none', extract: false } as const }
  openPassword.value = ownerPassword.value = ''
  const active = job = new AbortController()
  run.disabled = source.disabled = true
  cancel.disabled = false
  status.textContent = 'Encrypting'
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const output = await protectPdf(bytes, settings, active.signal)
    download.href = URL.createObjectURL(new Blob([output], { type: 'application/pdf' }))
    download.hidden = false
    status.textContent = 'Protected copy ready'
  } catch (error) {
    status.textContent = error instanceof CancelledError ? 'Canceled' : 'Protection refused'
  } finally {
    settings.openPassword = settings.ownerPassword = ''
    job = undefined
    run.disabled = source.disabled = false
    cancel.disabled = true
  }
})
window.addEventListener('pagehide', () => { job?.abort(); reset() }, { once: true })
