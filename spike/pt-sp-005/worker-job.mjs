// Standalone OCR spike. A browser adapter must supply a synchronous handle to
// its native worker BEFORE the engine's async initialization finishes.
export function createWorkerJobOwner(timeoutMs) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    throw new RangeError('A bounded job timeout is required')
  }
  let active
  function cancel() {
    active?.stop(new DOMException('OCR cancelled', 'AbortError'))
  }
  async function run(allocate, recognize, publish) {
    if (![allocate, recognize, publish].every(fn => typeof fn === 'function')) {
      throw new TypeError('allocate, recognize and publish are required')
    }
    cancel()
    let handle, timer, stopped, disposed = false
    let rejectStop
    const interrupted = new Promise((_, reject) => { rejectStop = reject })
    function dispose() {
      if (disposed || !handle) return
      disposed = true
      handle.terminate()
    }
    const job = {
      stop(reason) {
        if (stopped) return
        stopped = reason
        rejectStop(reason)
        try { dispose() } catch { /* do not replace the cancellation outcome */ }
      },
    }
    active = job
    // Defer allocation so the race has installed a rejection handler before
    // any callback runs, and a synchronous cancel can avoid allocation at all.
    const work = Promise.resolve().then(async () => {
      if (stopped) throw stopped
      handle = allocate()
      if (stopped) {
        // A reentrant cancellation can happen inside the allocation callback.
        Promise.resolve(handle.ready).catch(() => {})
        throw stopped
      }
      const engine = await handle.ready
      if (stopped) throw stopped
      return recognize(engine)
    })
    timer = setTimeout(() => {
      job.stop(new DOMException('OCR deadline exceeded', 'TimeoutError'))
    }, timeoutMs)
    try {
      const result = await Promise.race([work, interrupted])
      if (stopped || active !== job) throw stopped ?? new DOMException('OCR replaced', 'AbortError')
      dispose()
      if (stopped || active !== job) throw stopped ?? new DOMException('OCR replaced', 'AbortError')
      // The caller must commit synchronously here, not publish separately after
      // awaiting run(). Deferred UI mutations need their own freshness gate.
      publish(result)
      return result
    } finally {
      clearTimeout(timer)
      if (active === job) active = undefined
      try { dispose() } catch { /* preserve the original outcome */ }
    }
  }
  return { run, cancel }
}
