import {
  appendBezierCurve, clip, closePath, concatTransformationMatrix, endPath, fill, fillAndStroke, lineTo,
  LineCapStyle, LineJoinStyle, moveTo, popGraphicsState, pushGraphicsState, rectangle, setGraphicsState,
  setLineCap, setLineJoin, setLineWidth, setFillingRgbColor, setStrokingRgbColor, stroke,
  type PDFName, type PDFOperator, type PDFPage,
} from 'pdf-lib'
import { toolError } from '../registry'
import { pagePointToPdf, pageSize, type PageGeometry, type Point, type Rect } from './geometry'
import { EDITOR_LIMITS, type EditorObject } from './model'

export type EditorMarkKind = 'rectangle' | 'ellipse' | 'arrow' | 'highlight' | 'freehand'
export type EditorMark = Extract<EditorObject, { kind: EditorMarkKind }>

type PathCommand =
  | { readonly op: 'M' | 'L'; readonly x: number; readonly y: number }
  | { readonly op: 'C'; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly x: number; readonly y: number }
  | { readonly op: 'Z' }

export interface MarkPlan {
  readonly commands: readonly PathCommand[]
  readonly fill: string | null
  readonly stroke: string | null
  readonly strokeWidth: number
  readonly opacity: number
  readonly lineCap: 'round'
  readonly lineJoin: 'round'
}

export const MAX_EDITOR_PATH_POINTS = EDITOR_LIMITS.pathPoints
const KAPPA = 0.5522847498307936
const invalidMark = () => toolError('E-CONFIG-01', 'Choose a visible mark with valid bounds, points, color, line width and opacity.', 'fix-field')
const isColor = (color: unknown): color is string => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)
const move = (x: number, y: number): PathCommand => ({ op: 'M', x, y })
const line = (x: number, y: number): PathCommand => ({ op: 'L', x, y })
const curve = (x1: number, y1: number, x2: number, y2: number, x: number, y: number): PathCommand => ({ op: 'C', x1, y1, x2, y2, x, y })
const close: PathCommand = { op: 'Z' }

function rectanglePath({ x, y, width, height }: Rect): PathCommand[] {
  return [move(x, y), line(x + width, y), line(x + width, y + height), line(x, y + height), close]
}

function ellipsePath({ x, y, width, height }: Rect): PathCommand[] {
  const rx = width / 2, ry = height / 2, cx = x + rx, cy = y + ry, a = rx * KAPPA, b = ry * KAPPA
  return [
    move(cx + rx, cy),
    curve(cx + rx, cy + b, cx + a, cy + ry, cx, cy + ry),
    curve(cx - a, cy + ry, cx - rx, cy + b, cx - rx, cy),
    curve(cx - rx, cy - b, cx - a, cy - ry, cx, cy - ry),
    curve(cx + a, cy - ry, cx + rx, cy - b, cx + rx, cy), close,
  ]
}

function pointsInRect(points: readonly Point[], rect: Rect): Point[] {
  if (!Array.isArray(points) || points.length < 2 || points.length > MAX_EDITOR_PATH_POINTS) throw invalidMark()
  const absolute: Point[] = []
  for (const p of points) {
    if (!p || ![p.x, p.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) throw invalidMark()
    const next = { x: rect.x + p.x * rect.width, y: rect.y + p.y * rect.height }
    if (!absolute.length || next.x !== absolute.at(-1)!.x || next.y !== absolute.at(-1)!.y) absolute.push(next)
  }
  if (absolute.length < 2) throw invalidMark()
  return absolute
}

function arrowPath(start: Point, tip: Point, width: number): PathCommand[] {
  const dx = tip.x - start.x, dy = tip.y - start.y, length = Math.hypot(dx, dy)
  if (length <= 0) throw invalidMark()
  const ux = dx / length, uy = dy / length, back = Math.min(length / 3, Math.max(6, width * 3)), spread = back * 0.5
  const x = tip.x - ux * back, y = tip.y - uy * back
  return [
    move(start.x, start.y), line(tip.x, tip.y),
    move(x - uy * spread, y + ux * spread), line(tip.x, tip.y), line(x + uy * spread, y - ux * spread),
  ]
}

/** Pure physical-point paint geometry shared by SVG preview and PDF export. */
export function compileEditorMark(mark: EditorMark): MarkPlan {
  const { rect, color, opacity, strokeWidth } = mark
  if (
    !rect || ![rect.x, rect.y, rect.width, rect.height, rect.x + rect.width, rect.y + rect.height].every(Number.isFinite) ||
    rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0 ||
    !isColor(color) || !Number.isFinite(opacity) || opacity <= 0 || opacity > 1 ||
    !Number.isFinite(strokeWidth) || strokeWidth < 0.1 || strokeWidth > 72
  ) throw invalidMark()

  let commands: PathCommand[], fillColor: string | null = null, strokeColor: string | null = color
  switch (mark.kind) {
    case 'rectangle':
    case 'ellipse':
      commands = mark.kind === 'rectangle' ? rectanglePath(rect) : ellipsePath(rect)
      if (mark.fillColor !== undefined && !isColor(mark.fillColor)) throw invalidMark()
      fillColor = mark.fillColor ?? null
      break
    case 'highlight':
      commands = rectanglePath(rect)
      fillColor = color
      strokeColor = null
      break
    case 'arrow': {
      if (!Array.isArray(mark.points) || mark.points.length !== 2) throw invalidMark()
      const [start, tip] = pointsInRect(mark.points, rect)
      commands = arrowPath(start, tip, strokeWidth)
      break
    }
    case 'freehand': {
      const [start, ...points] = pointsInRect(mark.points, rect)
      commands = [move(start.x, start.y), ...points.map(p => line(p.x, p.y))]
      break
    }
    default:
      throw invalidMark()
  }
  return { commands, fill: fillColor, stroke: strokeColor, strokeWidth: strokeColor ? strokeWidth : 0, opacity, lineCap: 'round', lineJoin: 'round' }
}

/** SVG preview may use this path with MarkPlan paint properties and the page viewport transform. */
export function markPathData({ commands }: MarkPlan): string {
  return commands.map(c => {
    switch (c.op) {
      case 'Z': return 'Z'
      case 'C': return `C${c.x1} ${c.y1} ${c.x2} ${c.y2} ${c.x} ${c.y}`
      default: return `${c.op}${c.x} ${c.y}`
    }
  }).join(' ')
}

function pathOperator(c: PathCommand): PDFOperator {
  switch (c.op) {
    case 'M': return moveTo(c.x, c.y)
    case 'L': return lineTo(c.x, c.y)
    case 'C': return appendBezierCurve(c.x1, c.y1, c.x2, c.y2, c.x, c.y)
    case 'Z': return closePath()
  }
}

function rgbChannels(color: string): [number, number, number] {
  return [Number.parseInt(color.slice(1, 3), 16) / 255, Number.parseInt(color.slice(3, 5), 16) / 255, Number.parseInt(color.slice(5, 7), 16) / 255]
}

/** Draw the compiled physical-point path using the supplied graphics state. */
export function editorMarkPaintOperators(plan: MarkPlan, gs: PDFName): PDFOperator[] {
  const ops = [setGraphicsState(gs)]
  if (plan.stroke) ops.push(setStrokingRgbColor(...rgbChannels(plan.stroke)), setLineWidth(plan.strokeWidth), setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round))
  if (plan.fill) ops.push(setFillingRgbColor(...rgbChannels(plan.fill)))
  ops.push(...plan.commands.map(pathOperator), plan.fill ? (plan.stroke ? fillAndStroke() : fill()) : stroke())
  return ops
}

/**
 * Append one flattened page-content mark to the supplied writable page.
 * Call in editor z-order. The caller owns signature/encryption/source policies
 * and independent output verification. Passing explicit reader geometry
 * prevents guessing from a stale or differently clipped writer page box.
 */
export function paintEditorMark(page: PDFPage, geometry: PageGeometry, mark: EditorMark): void {
  const plan = compileEditorMark(mark), size = pageSize(geometry), { x, y, width, height } = mark.rect
  if (x + width > size.width + 1e-6 || y + height > size.height + 1e-6) throw invalidMark()
  const origin = pagePointToPdf(geometry, { x: 0, y: 0 })
  const dx = pagePointToPdf(geometry, { x: 1, y: 0 }), dy = pagePointToPdf(geometry, { x: 0, y: 1 })
  const gs = page.node.newExtGState('EditorMark', page.doc.context.obj({ Type: 'ExtGState', CA: plan.opacity, ca: plan.opacity, BM: 'Normal' }))
  const ops = [
    pushGraphicsState(),
    concatTransformationMatrix(dx.x - origin.x, dx.y - origin.y, dy.x - origin.x, dy.y - origin.y, origin.x, origin.y),
    rectangle(0, 0, size.width, size.height), clip(), endPath(),
    ...editorMarkPaintOperators(plan, gs), popGraphicsState(),
  ]
  page.pushOperators(...ops)
}
