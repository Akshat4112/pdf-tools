/** Synthetic research orchestration only. No app entrypoint, persistence, network,
 * PDF admission, download UI or recognition-quality guarantee.
 */
import { assertOcrRasterSize, isOpaqueWhiteRaster } from '../pt-sp-005/opaque-white.mjs'
import { createWorkerJobOwner } from '../pt-sp-005/worker-job.mjs'
import { buildOcrTextExport } from './ocr-text-export.mjs'

export const OCR_EXPORT_LIMITS = Object.freeze({ pages: 8, totalPixels: 5_000_000, textBytes: 65_536 })
export const OCR_LANGUAGES = Object.freeze(['eng', 'deu'])

/** Validate declared shape before requesting/allocating a raster. */
export function validateOcrSelection(lang, selected) {
  if (!OCR_LANGUAGES.includes(lang)) throw new RangeError('Select exactly one local ENG or DEU pack')
  if (!Array.isArray(selected) || selected.length < 1 || selected.length > OCR_EXPORT_LIMITS.pages) {
    throw new RangeError('Selection outside OCR export page budget')
  }
  let pixels = 0
  const seen = new Set()
  return selected.map(row => {
    const { page, width, height } = row ?? {}
    if (!Number.isSafeInteger(page) || page < 1 || page > OCR_EXPORT_LIMITS.pages || seen.has(page)) {
      throw new RangeError('Invalid or duplicate selected page')
    }
    seen.add(page)
    assertOcrRasterSize(width, height)
    pixels += width * height
    if (pixels > OCR_EXPORT_LIMITS.totalPixels) throw new RangeError('Selection exceeds total raster budget')
    return Object.freeze({ page, width, height })
  })
}

/** Adapters are injected: a bounded, local render function, a synchronous
 * native-worker handle (ready, terminate), and recognizer. The coordinator
 * never sees arbitrary file/URL paths. Rendering must honor signal and release
 * app resources; the outer deadline prevents stale publication even if it
 * does not settle. All callbacks are synchronous and not reentrant.
 */
export function createOcrExportJob({ timeoutMs, clear, progress, publish }) {
  // Validate timeout up front using the existing owner contract.
  createWorkerJobOwner(timeoutMs)
  if (![clear, progress, publish].every(fn => typeof fn === 'function')) {
    throw new TypeError('Synchronous clear/progress/publish callbacks required')
  }
  let active
  function reset() {
    active?.stop(new DOMException('OCR cancelled', 'AbortError'))
    clear()
  }
  async function run({ lang, selected, renderRaster, allocate, recognize, reviewBelow }) {
    reset()
    if (![renderRaster, allocate, recognize].every(fn => typeof fn === 'function')) throw new TypeError('Local adapters required')
    const plan = validateOcrSelection(lang, selected)
    // An injected research threshold can be tested, but no default is used.
    if (reviewBelow !== undefined && (typeof reviewBelow !== 'number' || !Number.isFinite(reviewBelow) || reviewBelow < 0 || reviewBelow > 100)) throw new RangeError('Invalid review threshold')
    const controller = new AbortController()
    const owner = createWorkerJobOwner(timeoutMs)
    let rejectStop, stopped, timer
    const interrupted = new Promise((_, reject) => { rejectStop = reject })
    const job = {
      stop(reason) {
        if (stopped) return
        stopped = reason
        rejectStop(reason)
        controller.abort(reason)
        owner.cancel()
      },
    }
    active = job
    const fresh = () => {
      if (stopped || active !== job) throw stopped ?? new DOMException('OCR replaced', 'AbortError')
    }
    // Install the race before invoking adapters; no stale results can publish.
    const work = Promise.resolve().then(async () => {
      fresh()
      const results = []
      const encoder = new TextEncoder()
      let textBytes = 0
      for (const shape of plan) {
        fresh()
        let raster
        try {
          raster = await renderRaster(shape, controller.signal)
          fresh()
          if (!raster || raster.width !== shape.width || raster.height !== shape.height ||
              typeof raster.dispose !== 'function') throw new RangeError('Rendered raster differs from declared shape')
          const blank = isOpaqueWhiteRaster(shape.width, shape.height, raster.rgba)
          let recognized = { text: '', confidence: null }
          if (!blank) {
            // The native handle is available before its engine is ready; old
            // startup/recognition completion is never given to the caller.
            await owner.run(
              () => allocate(lang, raster, controller.signal),
              engine => recognize(engine, raster, controller.signal),
              result => { recognized = result },
            )
            fresh()
          }
          if (typeof recognized?.text !== 'string' || recognized.text.length > OCR_EXPORT_LIMITS.textBytes) {
            throw new RangeError('OCR output outside text budget')
          }
          textBytes += encoder.encode(recognized.text).byteLength
          if (textBytes > OCR_EXPORT_LIMITS.textBytes) throw new RangeError('OCR output outside text budget')
          results.push({ page: shape.page, text: recognized.text, confidence: recognized.confidence })
        } finally {
          // A render that resolves after cancellation still releases its
          // resource. A provider that never resolves owns its outstanding work.
          if (typeof raster?.dispose === 'function') raster.dispose()
        }
        fresh()
        progress({ completed: results.length, total: plan.length })
      }
      fresh()
      const result = buildOcrTextExport(plan.map(p => p.page), results, { reviewBelow })
      if (result.blob && result.blob.size > OCR_EXPORT_LIMITS.textBytes) throw new RangeError('Export exceeds text budget')
      return result
    })
    timer = setTimeout(() => job.stop(new DOMException('OCR export deadline exceeded', 'TimeoutError')), timeoutMs)
    try {
      const result = await Promise.race([work, interrupted])
      fresh()
      // One final result only: never publish partial selections, including a
      // cancel between pages. Entirely empty selections have no Blob.
      publish(result)
      return result
    } finally {
      clearTimeout(timer)
      if (active === job) active = undefined
      owner.cancel()
    }
  }
  return { run, cancel: reset, reset }
}
