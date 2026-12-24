import { buildMixedEmbeddedImageCandidate } from '../../src/engines/mixedEmbeddedImageCandidate'

const input = document.getElementById('fixture') as HTMLInputElement
const limit = document.getElementById('limit') as HTMLInputElement
const run = document.getElementById('run') as HTMLButtonElement
const cancel = document.getElementById('cancel') as HTMLButtonElement
const status = document.getElementById('status')!, receipt = document.getElementById('receipt')!, output = document.getElementById('output')!
let active: AbortController | undefined, url: string | undefined
function clear() {
  if (url) URL.revokeObjectURL(url)
  url = undefined; output.replaceChildren(); receipt.textContent = ''
}
function stop() { active?.abort(); active = undefined; cancel.disabled = true; clear() }
input.addEventListener('change', () => { stop(); run.disabled = false; status.textContent = 'Choose a synthetic fixture.' })
cancel.addEventListener('click', () => { stop(); run.disabled = false; status.textContent = 'Cancelled. No ZIP prepared.' })
window.addEventListener('pagehide', stop)
run.addEventListener('click', () => {
  stop()
  const file = input.files?.[0]
  if (!file) { status.textContent = 'Choose a synthetic fixture.'; return }
  const controller = new AbortController(); active = controller
  run.disabled = true; cancel.disabled = false; status.textContent = 'Checking fixture…'
  const maxArchiveBytes = Number(limit.value)
  void (async () => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const result = await buildMixedEmbeddedImageCandidate({ displayName: file.name, bytes }, { signal: controller.signal, maxArchiveBytes, verifyJpegDecode: true })
      if (active !== controller || controller.signal.aborted) return
      if (result.kind === 'over-limit') { status.textContent = 'Over limit. No ZIP prepared.'; return }
      if (result.kind === 'empty') { status.textContent = 'No supported images. No ZIP prepared.'; return }
      status.textContent = `Complete: ${result.images.length} images; ${result.diagnostics.imageObjects - result.images.length} skipped.`
      receipt.textContent = `ZIP size: ${result.blob.size} bytes`
      url = URL.createObjectURL(result.blob)
      const download = document.createElement('a'); download.href = url; download.download = 'prototype-mixed-images.zip'; download.textContent = 'Download prototype ZIP'
      output.append(download)
    } catch { if (active === controller) status.textContent = controller.signal.aborted ? 'Cancelled. No ZIP prepared.' : 'Prototype unavailable. No ZIP prepared.' }
    finally { if (active === controller) { active = undefined; run.disabled = false; cancel.disabled = true } }
  })()
})
