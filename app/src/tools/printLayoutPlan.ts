import { toolError } from '../registry'

export const PRINT_PAPERS = { a4: [210 * 72 / 25.4, 297 * 72 / 25.4], letter: [612, 792] } as const
export interface BookletOptions { binding: 'left' | 'right'; flip: 'short' | 'long' }
export interface PrintOptions {
  perSheet: 2 | 4
  paper: keyof typeof PRINT_PAPERS
  landscape: boolean
  margin: number
  booklet?: BookletOptions
}
export interface PrintPage { box: [number, number, number, number]; rotation: number }
export interface Placement { page: number | null; x: number; y: number; width: number; height: number; scale: number; rotation?: 180 }
export interface PrintPlan { width: number; height: number; sheets: Placement[][]; booklet?: BookletOptions & { physicalSheets: number; paddedPages: number } }

function geometry(page: PrintPage) {
  const [left, bottom, right, top] = page.box
  const w = right - left, h = top - bottom
  if (![left, bottom, right, top, w, h].every(Number.isFinite) || w <= 0 || h <= 0 || ![0, 90, 180, 270].includes(page.rotation)) {
    throw toolError('E-INPUT-03', 'A source page has unsupported geometry.', 'retry-file')
  }
  return page.rotation % 180 ? [h, w] : [w, h]
}

/** Turn the entire printed back side 180° for the alternate duplex edge (never mirror letters). */
export function rotatePrintSide(slots: readonly Placement[], width: number, height: number): Placement[] {
  return slots.map(slot => ({...slot, x: width - slot.x - slot.width, y: height - slot.y - slot.height,
    rotation: slot.rotation === 180 ? undefined : 180 as const})).sort((a,b) => a.x-b.x)
}

/** Ordinary mode is top-to-bottom, left-to-right. Booklet mode emits alternating
 * landscape fronts/backs in outer-to-inner order, with padded blanks at the end
 * of the logical reading sequence. x/y are PDF coordinates; y rises. */
export function planPrintSheets(pages: readonly PrintPage[], options: PrintOptions): PrintPlan {
  const { perSheet, paper, landscape, margin, booklet } = options
  const stock = Object.hasOwn(PRINT_PAPERS,paper) ? PRINT_PAPERS[paper] : undefined
  if (!stock || ![2, 4].includes(perSheet) || !Number.isFinite(margin) || margin < 0 || margin > 144) {
    throw toolError('E-CONFIG-01', 'Choose a supported paper size, two or four pages per sheet, and a margin from 0 to 144 pt.', 'fix-field')
  }
  if (booklet && (perSheet !== 2 || !['left','right'].includes(booklet.binding) || !['short','long'].includes(booklet.flip))) {
    throw toolError('E-CONFIG-01', 'Choose supported booklet binding and duplex flip-edge settings.', 'fix-field')
  }
  if (booklet && !pages.length) throw toolError('E-INPUT-03', 'The PDF has no readable pages.', 'retry-file')
  const horizontal = Boolean(booklet) || landscape
  const [width, height] = horizontal ? [stock[1], stock[0]] : stock
  const columns = perSheet === 4 || horizontal ? 2 : 1, rows = perSheet / columns
  const gap = 12
  const cellW = (width - 2 * margin - (columns - 1) * gap) / columns
  const cellH = (height - 2 * margin - (rows - 1) * gap) / rows
  function place(page: number | null, position: number): Placement {
    const [w,h] = page === null ? [cellW,cellH] : geometry(pages[page-1])
    const scale = Math.min(cellW / w, cellH / h)
    const column = position % columns, row = Math.floor(position / columns)
    const x = margin + column * (cellW + gap) + (cellW - w * scale) / 2
    const y = height - margin - (row + 1) * cellH - row * gap + (cellH - h * scale) / 2
    return { page, x, y, width: w * scale, height: h * scale, scale }
  }
  const sheets: Placement[][] = []
  if (booklet) {
    const paddedPages = Math.ceil(pages.length/4)*4
    const physicalSheets = paddedPages/4
    const spread = (a:number,b:number) => (booklet.binding === 'left' ? [a,b] : [b,a])
      .map((n,i) => place(n <= pages.length ? n : null, i))
    for (let i=0;i<physicalSheets;i++) {
      sheets.push(spread(paddedPages-2*i,1+2*i))
      const back = spread(2+2*i,paddedPages-1-2*i)
      sheets.push(booklet.flip === 'long' ? rotatePrintSide(back,width,height) : back)
    }
    return { width, height, sheets, booklet:{...booklet,physicalSheets,paddedPages} }
  }
  pages.forEach((_, i) => {
    const position = i % perSheet
    if (!position) sheets.push([])
    sheets[sheets.length - 1].push(place(i+1,position))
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
