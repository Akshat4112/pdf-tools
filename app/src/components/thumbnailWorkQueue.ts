type Work = (signal: AbortSignal) => Promise<void>
interface Entry {
  key: object
  work: Work
  controller: AbortController
}

/**
 * A shared queue for transient thumbnails. Cancelling queued work removes it
 * immediately; a running task keeps its slot until PDF.js has settled. The
 * same canvas can never be assigned to two renders at once.
 */
export class ThumbnailWorkQueue {
  private pending: Entry[] = []
  private running = new Set<object>()

  private readonly maxRunning: number

  constructor(maxRunning = 2) { this.maxRunning = maxRunning }

  request(key: object, work: Work): () => void {
    const entry = { key, work, controller: new AbortController() }
    this.pending.push(entry)
    this.drain()
    return () => {
      entry.controller.abort()
      const index = this.pending.indexOf(entry)
      if (index >= 0) this.pending.splice(index, 1)
      this.drain()
    }
  }

  private drain() {
    while (this.running.size < this.maxRunning) {
      const index = this.pending.findIndex(entry => !this.running.has(entry.key))
      if (index < 0) return
      const [entry] = this.pending.splice(index, 1)
      this.running.add(entry.key)
      void Promise.resolve()
        .then(() => { if (!entry.controller.signal.aborted) return entry.work(entry.controller.signal) })
        .catch(() => { /* the caller handles render errors */ })
        .finally(() => {
          this.running.delete(entry.key)
          this.drain()
        })
    }
  }
}

export const thumbnailWorkQueue = new ThumbnailWorkQueue()

/** Keep the accessible controls in the DOM; only raster work follows the viewport. */
let observer: IntersectionObserver | undefined
const visibilityHandlers = new Map<Element, (visible: boolean) => void>()

export function observeThumbnail(target: Element, setVisible: (visible: boolean) => void): () => void {
  if (typeof IntersectionObserver !== 'function') {
    // Older engines retain the existing bounded pagination, with the render queue.
    setVisible(true)
    return () => {}
  }
  observer ??= new IntersectionObserver(entries => {
    for (const entry of entries) visibilityHandlers.get(entry.target)?.(entry.isIntersecting)
  }, { rootMargin: '120px 24px' })
  visibilityHandlers.set(target, setVisible)
  observer.observe(target)
  return () => {
    visibilityHandlers.delete(target)
    observer?.unobserve(target)
    if (!visibilityHandlers.size) {
      observer?.disconnect()
      observer = undefined
    }
  }
}
