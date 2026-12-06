/** CSS-pixel widget rectangles from the same PDF.js viewport used for rendering. */
export interface FormViewport {
  width: number
  height: number
  convertToViewportPoint(x: number, y: number): number[]
}

export interface FormWidget {
  id: string
  name: string
  tooltip: string
  left: number
  top: number
  width: number
  height: number
}

type WidgetAnnotation = {
  id?: unknown
  subtype?: unknown
  fieldName?: unknown
  alternativeText?: unknown
  rect?: unknown
  hidden?: unknown
  annotationFlags?: number
}

export function previewWidgets(records: readonly WidgetAnnotation[], viewport: FormViewport): FormWidget[] {
  return records.flatMap(annotation => {
    const { id, subtype, fieldName, alternativeText, rect, hidden, annotationFlags = 0 } = annotation
    // Invisible, Hidden and NoView are not interactive targets.
    if (subtype !== 'Widget' || hidden || annotationFlags & 35 || typeof id !== 'string'
      || typeof fieldName !== 'string' || !Array.isArray(rect) || rect.length !== 4
      || !rect.every(Number.isFinite)) return []
    const [x0, y0, x1, y1] = rect
    const points = [viewport.convertToViewportPoint(x0, y0), viewport.convertToViewportPoint(x1, y0),
      viewport.convertToViewportPoint(x1, y1), viewport.convertToViewportPoint(x0, y1)]
    if (points.some(point => !point.every(Number.isFinite))) return []
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y)
    const left = Math.max(0, Math.min(...xs)), right = Math.min(viewport.width, Math.max(...xs))
    const top = Math.max(0, Math.min(...ys)), bottom = Math.min(viewport.height, Math.max(...ys))
    if (right <= left || bottom <= top) return []
    return [{ id, name: fieldName, tooltip: typeof alternativeText === 'string' ? alternativeText : '',
      left: left / viewport.width, top: top / viewport.height,
      width: (right - left) / viewport.width, height: (bottom - top) / viewport.height }]
  })
}
