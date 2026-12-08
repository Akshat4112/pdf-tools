import { describe, expect, it, vi } from 'vitest'
import type { PdfjsDocument, PdfjsPage } from '../engines/pdfjs'
import { COMPARE_LIMITS, comparePages, matchingPixels, nextChangedPage, previewScale } from '../tools/compareFlow'

describe('PDF comparison planning', () => {
  it('uses the same bounded scale for both pages of equal dimensions', () => {
    expect(previewScale({ width: 600, height: 800 })).toBe(1.5)
    expect(previewScale({ width: 10_000, height: 500 }) * 10_000).toBe(COMPARE_LIMITS.maxEdge)
    expect(() => previewScale({ width: Infinity, height: 10 })).toThrow(/invalid dimensions/)
    expect(() => previewScale({ width: 0, height: 10 })).toThrow(/invalid dimensions/)
  })

  it('compares exact visible samples without asserting document equivalence', () => {
    const bytes = (a: number[]) => new Uint8ClampedArray(a)
    expect(matchingPixels(bytes([0, 0, 0, 255]), bytes([0, 0, 0, 255]))).toBe(true)
    expect(matchingPixels(bytes([0, 0, 0, 255]), bytes([0, 0, 1, 255]))).toBe(false)
    expect(matchingPixels(bytes([0]), bytes([0, 0]))).toBe(false)
  })

  it('navigates change positions in either direction without wrapping', () => {
    const pages = ['same', 'changed', 'same', 'added'] as const
    expect(nextChangedPage(pages, 0, 1)).toBe(1)
    expect(nextChangedPage(pages, 1, 1)).toBe(3)
    expect(nextChangedPage(pages, 3, -1)).toBe(1)
    expect(nextChangedPage(pages, 3, 1)).toBeUndefined()
    expect(nextChangedPage(pages, 1, -1)).toBeUndefined()
  })

  it('detects size-only changes, reports added/missing positions and releases page handles', async () => {
    const doc = (width: number, numPages: number) => {
      const cleanup = vi.fn()
      const page = { getViewport: () => ({ width, height: 30 }), cleanup } as unknown as PdfjsPage
      return { numPages, getPage: vi.fn(async () => page), destroy: vi.fn(), cleanup }
    }
    const before = doc(20, 2), after = doc(21, 1)
    const progress = vi.fn()
    expect(await comparePages(before as PdfjsDocument, after as PdfjsDocument, new AbortController().signal, progress)).toEqual(['changed', 'removed'])
    expect(before.cleanup).toHaveBeenCalledOnce()
    expect(after.cleanup).toHaveBeenCalledOnce()
    expect(progress.mock.calls).toEqual([[0, 2], [1, 2], [2, 2]])
    expect(await comparePages(after as PdfjsDocument, before as PdfjsDocument, new AbortController().signal, vi.fn())).toEqual(['changed', 'added'])
  })
})
