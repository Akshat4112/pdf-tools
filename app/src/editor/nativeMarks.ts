/** Editable native Square/Circle annotations for a strictly bounded, shape-only draft. */
import { concatTransformationMatrix, PDFHexString, PDFName, popGraphicsState, pushGraphicsState, type PDFPage } from 'pdf-lib'
import { toolError } from '../registry'
import { pagePointToPdf, pageRectToPdf, pageSize, type PageGeometry } from './geometry'
import { compileEditorMark, editorMarkPaintOperators } from './marks'
import type { EditorObject } from './model'

export type MarkOutput = 'flattened' | 'native-shapes'
export type NativeShape = Extract<EditorObject, { kind: 'rectangle' | 'ellipse' }>
export type NativeShapeReceipt = { subtype: 'Square' | 'Circle'; rect: readonly [number, number, number, number] }
export const NATIVE_SHAPE_ONLY = 'Editable annotation output supports only rectangles and ellipses. Remove other items or choose flattened marks.'
export const NATIVE_SHAPE_UNITS = 'Editable shapes currently require standard PDF page units (UserUnit 1). Choose flattened marks for this page.'
export const NATIVE_SHAPE_BOUNDS = 'Editable shapes need space for their full border inside the visible page. Move them inward, reduce line width, or choose flattened marks.'

export function isNativeShape(mark: EditorObject): mark is NativeShape {
  return mark.kind === 'rectangle' || mark.kind === 'ellipse'
}
export function nativeShapeReceipt(geometry: PageGeometry, shape: NativeShape): NativeShapeReceipt {
  if (geometry.userUnit !== 1) throw toolError('E-CONFIG-01', NATIVE_SHAPE_UNITS, 'fix-field')
  const plan = compileEditorMark(shape)
  const { x, y, width, height } = shape.rect
  const size = pageSize(geometry), pad = plan.strokeWidth / 2 + 1
  // A native appearance rectangle must include the complete stroked path.
  // Never silently clip it or expand outside the effective visible box.
  if (x < pad || y < pad || x + width + pad > size.width || y + height + pad > size.height) {
    throw toolError('E-CONFIG-01', NATIVE_SHAPE_BOUNDS, 'fix-field')
  }
  const expanded = pageRectToPdf(geometry, { x: x-pad, y: y-pad, width: width+2*pad, height: height+2*pad })
  return { subtype: shape.kind === 'rectangle' ? 'Square' : 'Circle',
    rect: [expanded.x, expanded.y, expanded.x+expanded.width, expanded.y+expanded.height] }
}
const rgb = (color: string) => [1,3,5].map(i => parseInt(color.slice(i,i+2),16)/255)

/** All geometry comes from the same pure MarkPlan as the flattened and SVG paths.
 * AP paints the exact shape, and the annotation dictionary also carries native
 * border/fill/opacity/inset data for readers that permit subsequent editing.
 */
export function paintNativeEditorShape(page: PDFPage, geometry: PageGeometry, mark: NativeShape): NativeShapeReceipt {
  const receipt = nativeShapeReceipt(geometry, mark)
  const plan = compileEditorMark(mark)
  const [x0,y0,x1,y1] = receipt.rect
  const origin = pagePointToPdf(geometry, { x: 0, y: 0 })
  const dx = pagePointToPdf(geometry, { x: 1, y: 0 })
  const dy = pagePointToPdf(geometry, { x: 0, y: 1 })
  const ctx = page.doc.context
  const gs = ctx.register(ctx.obj({ Type: 'ExtGState', CA: plan.opacity, ca: plan.opacity, BM: 'Normal' }))
  const appearance = ctx.register(ctx.formXObject([
    pushGraphicsState(),
    concatTransformationMatrix(dx.x-origin.x, dx.y-origin.y, dy.x-origin.x, dy.y-origin.y, origin.x-x0, origin.y-y0),
    ...editorMarkPaintOperators(plan, PDFName.of('EditorShape')),
    popGraphicsState(),
  ], { BBox: [0,0,x1-x0,y1-y0], Resources: { ExtGState: { EditorShape: gs } } }))
  const inset = (plan.strokeWidth / 2 + 1) / geometry.userUnit
  const annotation = ctx.register(ctx.obj({
    Type: 'Annot', Subtype: receipt.subtype, Rect: [...receipt.rect],
    F: 4, P: page.ref, NM: PDFHexString.fromText('editor-shape-' + mark.id),
    C: rgb(mark.color), ...(plan.fill ? { IC: rgb(plan.fill) } : {}),
    CA: plan.opacity,
    BS: { Type: 'Border', W: plan.strokeWidth / geometry.userUnit, S: 'S' },
    RD: [inset,inset,inset,inset],
    AP: { N: appearance },
  }))
  page.node.addAnnot(annotation)
  return receipt
}

/** Independent PDF.js metadata verification after serializing; no unplanned
 * annotations, actions, invisible annotations or appearance-less shapes. */
export function verifyNativeShapeReceipts(actual: readonly unknown[], expected: readonly NativeShapeReceipt[]) {
  if (actual.length !== expected.length) return false
  return actual.every((value, i) => {
    const a = value as { subtype?: unknown; rect?: unknown; hasAppearance?: unknown; annotationFlags?: unknown; url?: unknown; action?: unknown; actions?: unknown }
    const e = expected[i]
    return a && a.subtype === e.subtype && a.hasAppearance === true && a.annotationFlags === 4 &&
      !a.url && !a.action && !a.actions && Array.isArray(a.rect) && a.rect.length === 4 &&
      a.rect.every((n, k) => typeof n === 'number' && Math.abs(n-e.rect[k]) <= 0.001)
  })
}

/** Guard every input before writing. Native and flattened items cannot mix. */
export function validateNativeShapeDraft(objects: readonly EditorObject[], geometry: readonly PageGeometry[]) {
  if (!objects.length || objects.some(o => !isNativeShape(o))) throw toolError('E-CONFIG-01', NATIVE_SHAPE_ONLY, 'fix-field')
  return objects.map(object => {
    if (!isNativeShape(object) || !geometry[object.pageNumber-1]) throw toolError('E-CONFIG-01', NATIVE_SHAPE_ONLY, 'fix-field')
    return nativeShapeReceipt(geometry[object.pageNumber-1], object)
  })
}
