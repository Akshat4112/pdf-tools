/** Canonical editor coordinates: top-left physical points in the visible box, before intrinsic rotation. */
export type Point = Readonly<{ x: number; y: number }>
export type Rect = Readonly<{ x: number; y: number; width: number; height: number }>
export type PageView = readonly [left: number, bottom: number, right: number, top: number]
export type PageGeometry = Readonly<{ view: PageView; rotation: number; userUnit: number }>
export type Viewport = Readonly<{ scale: number; offset?: Point }>
export type Size = Readonly<{ width: number; height: number }>
type Rotation = 0 | 90 | 180 | 270

const invalid = (message: string): never => { throw new RangeError(message) }
const finite = (...n: number[]) => n.every(Number.isFinite)
const origin: Point = Object.freeze({ x: 0, y: 0 })

function validRotation(rotation: number): Rotation {
  if (!Number.isSafeInteger(rotation) || rotation % 90 !== 0) return invalid('Expected a PDF rotation in 90-degree steps.')
  return ((rotation % 360 + 360) % 360) as Rotation
}

/** Use PDF.js page.view: the effective CropBox/MediaBox intersection in default PDF units. */
export function pageSize(page: PageGeometry): Size {
  const view = page?.view
  if (!Array.isArray(view) || view.length !== 4 || !finite(...view)
      || !Number.isFinite(page.userUnit) || page.userUnit <= 0) {
    return invalid('Invalid visible PDF page geometry.')
  }
  validRotation(page.rotation)
  const width = (view[2] - view[0]) * page.userUnit
  const height = (view[3] - view[1]) * page.userUnit
  if (!finite(width, height) || width <= 0 || height <= 0) return invalid('Invalid physical PDF page size.')
  return { width, height }
}

function validPoint(point: Point): Point {
  if (!point || !finite(point.x, point.y)) return invalid('A point needs finite coordinates.')
  return point
}

function validRect(rect: Rect): Rect {
  if (!rect || !finite(rect.x, rect.y, rect.width, rect.height, rect.x + rect.width, rect.y + rect.height)
      || rect.width <= 0 || rect.height <= 0) return invalid('A rectangle needs finite coordinates and positive size.')
  return rect
}

function viewSettings(view: Viewport): { scale: number; offset: Point } {
  if (!view || !Number.isFinite(view.scale) || view.scale <= 0) return invalid('Viewport scale must be positive.')
  return { scale: view.scale, offset: validPoint(view.offset ?? origin) }
}

export function viewportSize(page: PageGeometry, viewport: Viewport): Size {
  const physical = pageSize(page)
  const { scale } = viewSettings(viewport)
  const rotation = validRotation(page.rotation)
  const swap = rotation === 90 || rotation === 270
  const width = (swap ? physical.height : physical.width) * scale
  const height = (swap ? physical.width : physical.height) * scale
  if (!finite(width, height) || width <= 0 || height <= 0) return invalid('Viewport dimensions are out of range.')
  return { width, height }
}

export function pagePointToPdf(page: PageGeometry, point: Point): Point {
  pageSize(page)
  const { x, y } = validPoint(point)
  return validPoint({ x: page.view[0] + x / page.userUnit, y: page.view[3] - y / page.userUnit })
}

export function pdfPointToPage(page: PageGeometry, point: Point): Point {
  pageSize(page)
  const { x, y } = validPoint(point)
  return validPoint({ x: (x - page.view[0]) * page.userUnit, y: (page.view[3] - y) * page.userUnit })
}

function orient(point: Point, size: Size, r: Rotation): Point {
  switch (r) {
    case 0: return point
    case 90: return { x: size.height - point.y, y: point.x }
    case 180: return { x: size.width - point.x, y: size.height - point.y }
    case 270: return { x: point.y, y: size.width - point.x }
  }
}

function unorient(point: Point, size: Size, r: Rotation): Point {
  switch (r) {
    case 0: return point
    case 90: return { x: point.y, y: size.height - point.x }
    case 180: return { x: size.width - point.x, y: size.height - point.y }
    case 270: return { x: size.width - point.y, y: point.x }
  }
}

export function pagePointToViewport(page: PageGeometry, point: Point, viewport: Viewport): Point {
  const size = pageSize(page)
  const { scale, offset } = viewSettings(viewport)
  const placed = orient(validPoint(point), size, validRotation(page.rotation))
  return validPoint({ x: placed.x * scale + offset.x, y: placed.y * scale + offset.y })
}

export function viewportPointToPage(page: PageGeometry, point: Point, viewport: Viewport): Point {
  const size = pageSize(page)
  const { scale, offset } = viewSettings(viewport)
  const { x, y } = validPoint(point)
  return validPoint(unorient({ x: (x - offset.x) / scale, y: (y - offset.y) / scale }, size, validRotation(page.rotation)))
}

function mapRect(rect: Rect, map: (point: Point) => Point): Rect {
  const { x, y, width, height } = validRect(rect)
  const corners = [
    map({ x, y }), map({ x: x + width, y }), map({ x, y: y + height }), map({ x: x + width, y: y + height }),
  ]
  const xs = corners.map(p => p.x), ys = corners.map(p => p.y)
  const left = Math.min(...xs), topOrBottom = Math.min(...ys)
  return validRect({ x: left, y: topOrBottom, width: Math.max(...xs) - left, height: Math.max(...ys) - topOrBottom })
}

/** Returns lower-left x/y plus width/height in default PDF units, for a writer. */
export function pageRectToPdf(page: PageGeometry, rect: Rect): Rect {
  return mapRect(rect, p => pagePointToPdf(page, p))
}

export function pdfRectToPage(page: PageGeometry, rect: Rect): Rect {
  return mapRect(rect, p => pdfPointToPage(page, p))
}

export function pageRectToViewport(page: PageGeometry, rect: Rect, viewport: Viewport): Rect {
  return mapRect(rect, p => pagePointToViewport(page, p, viewport))
}

export function viewportRectToPage(page: PageGeometry, rect: Rect, viewport: Viewport): Rect {
  return mapRect(rect, p => viewportPointToPage(page, p, viewport))
}
