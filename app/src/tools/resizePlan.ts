import { parsePageRanges } from '../lib/pageRanges'
import { QUOTAS, toolError } from '../registry'
import { cropDisplaySize, type CropMargins, type CropPage } from './cropPlan'

export type ResizeOptions =
  | { kind: 'size'; width: number; height: number; policy: 'keep' | 'fit'; range?: string }
  | { kind: 'margins'; margins: CropMargins; range?: string }
  | { kind: 'blank'; width: number; height: number; after: number }

export type Placement = { left: number; bottom: number; width: number; height: number; factor: number }
export type ResizePage = { source?: number; geometry: CropPage; placement?: Placement }
export const MAX_PAGE_PT = 14_400

const invalid = (message: string) => toolError('E-CONFIG-01', message, 'fix-field')
const validSize = (n: number) => Number.isFinite(n) && n >= 1 && n <= MAX_PAGE_PT
const pageBox = (width: number, height: number): CropPage => ({ box: [0, 0, width, height], rotation: 0, userUnit: 1 })

export function makeResizePlan(source: readonly CropPage[], options: ResizeOptions): ResizePage[] {
  if (source.length < 1 || source.length > QUOTAS.maxPages) throw invalid('Choose a PDF with 1 to 300 pages.')
  if (options.kind !== 'margins' && (!validSize(options.width) || !validSize(options.height))) {
    throw invalid('Enter page dimensions from 1 to 14,400 pt.')
  }
  if (options.kind === 'blank') {
    if (source.length >= QUOTAS.maxPages) throw invalid('The new PDF would exceed the 300-page limit.')
    if (!Number.isInteger(options.after) || options.after < 0 || options.after > source.length) {
      throw invalid('Choose a valid position for the blank page.')
    }
    const result = source.map((geometry, index): ResizePage => ({ source: index + 1, geometry }))
    result.splice(options.after, 0, { geometry: pageBox(options.width, options.height) })
    return result
  }

  if (options.kind === 'margins') {
    const values = Object.values(options.margins)
    if (values.some(n => !Number.isFinite(n) || n < 0) || values.every(n => n === 0)) {
      throw invalid('Enter non-negative margins with at least one edge above zero.')
    }
  }
  const picked = options.range === undefined ? undefined : new Set(parsePageRanges(options.range, source.length).pages)
  return source.map((geometry, index): ResizePage => {
    const page = index + 1
    if (picked && !picked.has(page)) return { source: page, geometry }
    const original = cropDisplaySize(geometry)
    let w: number, h: number, left: number, bottom: number
    let factor = 1
    if (options.kind === 'margins') {
      const m = options.margins
      w = original.width + m.left + m.right
      h = original.height + m.bottom + m.top
      left = m.left; bottom = m.bottom
    } else {
      w = options.width; h = options.height
      if (options.policy === 'fit') factor = Math.min(w / original.width, h / original.height)
      else if (w < original.width - 1e-8 || h < original.height - 1e-8) {
        throw invalid(`Page ${page} cannot fit at its current size. Enlarge the canvas or choose Scale to fit.`)
      }
      left = Math.max(0, (w - original.width * factor) / 2)
      bottom = Math.max(0, (h - original.height * factor) / 2)
    }
    if (!validSize(w) || !validSize(h) || !Number.isFinite(factor) || factor <= 0) {
      throw invalid(`The output size of page ${page} must be 1 to 14,400 pt on both edges.`)
    }
    return {
      source: page,
      geometry: pageBox(w, h),
      placement: { width: original.width * factor, height: original.height * factor, left, bottom, factor },
    }
  })
}

/** Rotate the source crop rectangle upright, scale in physical points, then place it on the new canvas. */
export function resizeTransform(source: CropPage, placement: Placement): [number, number, number, number, number, number] {
  const [l, b, r, t] = source.box
  const s = source.userUnit * placement.factor
  const { left: x, bottom: y } = placement
  switch (source.rotation) {
    case 0: return [s, 0, 0, s, x - l * s, y - b * s]
    case 90: return [0, -s, s, 0, x - b * s, y + r * s]
    case 180: return [-s, 0, 0, -s, x + r * s, y + t * s]
    case 270: return [0, s, -s, 0, x + t * s, y - l * s]
    default: throw invalid('This PDF contains an unsupported page rotation.')
  }
}
