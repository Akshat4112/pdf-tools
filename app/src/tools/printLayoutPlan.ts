import { toolError } from '../registry'

export const PRINT_PAPERS = { a4: [210 * 72 / 25.4, 297 * 72 / 25.4], letter: [612, 792] } as const
export interface PrintOptions {
  perSheet: 2 | 4
  paper: keyof typeof PRINT_PAPERS
  landscape: boolean
  margin: number
}
export interface PrintPage { box: [number, number, number, number]; rotation: number }
export interface Placement { page: number; x: number; y: number; width: number; height: number; scale: number }
export interface PrintPlan { width: number; height: number; sheets: Placement[][] }

function geometry(page: PrintPage) {
  const [left, bottom, right, top] = page.box
  const w = right - left, h = top - bottom
  if (![left, bottom, right, top, w, h].every(Number.isFinite) || w <= 0 || h <= 0 || ![0, 90, 180, 270].includes(page.rotation)) {
    throw toolError('E-INPUT-03', 'A source page has unsupported geometry.', 'retry-file')
  }
  return page.rotation % 180 ? [h, w] : [w, h]
}

/** Top-to-bottom, left-to-right reading order. x/y are PDF coordinates; y rises. */
export function planPrintSheets(pages: readonly PrintPage[], options: PrintOptions): PrintPlan {
  const { perSheet, paper, landscape, margin } = options
  const stock = PRINT_PAPERS[paper]
  if (!stock || ![2, 4].includes(perSheet) || !Number.isFinite(margin) || margin < 0 || margin > 144) {
    throw toolError('E-CONFIG-01', 'Choose a supported paper size, two or four pages per sheet, and a margin from 0 to 144 pt.', 'fix-field')
  }
  const [width, height] = landscape ? [stock[1], stock[0]] : stock
  const columns = perSheet === 4 || landscape ? 2 : 1, rows = perSheet / columns
  const gap = 12
  const cellW = (width - 2 * margin - (columns - 1) * gap) / columns
  const cellH = (height - 2 * margin - (rows - 1) * gap) / rows
  const sheets: Placement[][] = []
  pages.forEach((source, i) => {
    const [w, h] = geometry(source)
    const scale = Math.min(cellW / w, cellH / h)
    const position = i % perSheet, column = position % columns, row = Math.floor(position / columns)
    const x = margin + column * (cellW + gap) + (cellW - w * scale) / 2
    const y = height - margin - (row + 1) * cellH - row * gap + (cellH - h * scale) / 2
    if (!position) sheets.push([])
    sheets[sheets.length - 1].push({ page: i + 1, x, y, width: w * scale, height: h * scale, scale })
  })
  return { width, height, sheets }
}

/** Maps the source CropBox to an origin-aligned upright display box. */
export function uprightMatrix({ box: [l, b, r, t], rotation }: PrintPage): [number, number, number, number, number, number] {
  switch (rotation) {
    case 90: return [0, -1, 1, 0, -b, r]
    case 180: return [-1, 0, 0, -1, r, t]
    case 270: return [0, 1, -1, 0, t, -l]
    default: return [1, 0, 0, 1, -l, -b]
  }
}
