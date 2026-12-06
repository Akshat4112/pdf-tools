import { parsePageRanges } from '../lib/pageRanges'
import { toolError } from '../registry'

export type Box = [left: number, bottom: number, right: number, top: number]
export interface CropMargins { top: number; right: number; bottom: number; left: number }
export interface CropPage { box: Box; rotation: number; userUnit: number }
export interface CropPlan {
  selected: Set<number>
  margins: CropMargins
  pages: CropPage[]
}

export const NO_MARGINS: CropMargins = { top: 0, right: 0, bottom: 0, left: 0 }

function displaySize(page: CropPage) {
  const [x0, y0, x1, y1] = page.box
  const w = (x1 - x0) * page.userUnit, h = (y1 - y0) * page.userUnit
  return page.rotation === 90 || page.rotation === 270 ? { width: h, height: w } : { width: w, height: h }
}
export { displaySize as cropDisplaySize }

/** Inset the already-visible box in viewer order, not unrotated PDF-axis order. */
export function insetCropPage(page: CropPage, margins: CropMargins, index: number): CropPage {
  const { top, right, bottom, left } = margins
  const { width, height } = displaySize(page)
  if (width - left - right < 1 || height - top - bottom < 1) {
    throw toolError('E-CONFIG-01', `The margins leave less than 1 pt of visible page on page ${index + 1}.`, 'fix-field')
  }
  let xMin: number, xMax: number, yMin: number, yMax: number
  switch (page.rotation) {
    case 0: [xMin, xMax, yMin, yMax] = [left, right, bottom, top]; break
    case 90: [xMin, xMax, yMin, yMax] = [top, bottom, left, right]; break
    case 180: [xMin, xMax, yMin, yMax] = [right, left, top, bottom]; break
    case 270: [xMin, xMax, yMin, yMax] = [bottom, top, right, left]; break
    default: throw toolError('E-CONFIG-01', 'This PDF has an unsupported page rotation.', 'retry-file')
  }
  const [x0, y0, x1, y1] = page.box, unit = page.userUnit
  return { ...page, box: [x0 + xMin / unit, y0 + yMin / unit, x1 - xMax / unit, y1 - yMax / unit] }
}

export function makeCropPlan(source: readonly CropPage[], margins: CropMargins, pagesExpr?: string): CropPlan {
  if (Object.values(margins).some(value => !Number.isFinite(value) || value < 0)) {
    throw toolError('E-CONFIG-01', 'Enter a finite, non-negative margin for all four edges.', 'fix-field')
  }
  if (Object.values(margins).every(value => value === 0)) {
    throw toolError('E-CONFIG-01', 'Enter at least one margin above zero.', 'fix-field')
  }
  const selected = new Set(pagesExpr === undefined ? source.map((_, i) => i + 1) : parsePageRanges(pagesExpr, source.length).pages)
  return { selected, margins, pages: source.map((page, i) => selected.has(i + 1) ? insetCropPage(page, margins, i) : page) }
}
