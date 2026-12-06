import { describe, expect, it } from 'vitest'
import { ThumbnailWorkQueue, observeThumbnail } from '../components/thumbnailWorkQueue'

function gate() {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  return { release, pending }
}

describe('thumbnail resource scheduling', () => {
  it('limits concurrent work and drops cancelled offscreen entries before they start', async () => {
    const queue = new ThumbnailWorkQueue()
    const first = gate(), second = gate(), last = gate()
    const active: string[] = []
    let running = 0, peak = 0
    const run = (name: string, hold = Promise.resolve()) => async () => {
      active.push(name)
      peak = Math.max(peak, ++running)
      try { await hold } finally { running-- }
    }
    queue.request({}, run('one', first.pending))
    queue.request({}, run('two', second.pending))
    const cancel = queue.request({}, run('discarded'))
    queue.request({}, async () => { await run('last')(); last.release() })
    cancel()
    await Promise.resolve()
    expect(active).toEqual(['one', 'two'])
    first.release()
    await last.pending
    second.release()
    expect(active).toEqual(['one', 'two', 'last'])
    expect(peak).toBe(2)
  })

  it('aborts in-flight work and waits before reusing the same canvas', async () => {
    const queue = new ThumbnailWorkQueue()
    const old = gate(), done = gate()
    const canvas = {}, trace: string[] = []
    const cancel = queue.request(canvas, async signal => {
      trace.push('old started')
      signal.addEventListener('abort', () => trace.push('old aborted'), { once: true })
      await old.pending
      trace.push('old cleaned')
    })
    await Promise.resolve()
    cancel()
    queue.request(canvas, async () => { trace.push('new started'); done.release() })
    queue.request({}, async () => { trace.push('unrelated started') })
    await Promise.resolve()
    expect(trace).toEqual(['old started', 'old aborted', 'unrelated started'])
    old.release()
    await done.pending
    expect(trace.slice(-2)).toEqual(['old cleaned', 'new started'])
  })

  it('falls back to bounded eager groups without IntersectionObserver', () => {
    const visibility: boolean[] = []
    const dispose = observeThumbnail({} as Element, next => visibility.push(next))
    dispose()
    expect(visibility).toEqual([true])
  })
})
