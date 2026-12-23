import { isEditorFontFace, type EditorFontFace } from './fontChoice'
import { pageSize, type PageGeometry, type PageView, type Point, type Rect } from './geometry'

type ObjectBase<K> = Readonly<{ kind: K; id: string; pageNumber: number; rect: Rect; opacity: number }>
type WithStroke = Readonly<{ color: string; strokeWidth: number }>
export type TextObject = ObjectBase<'text'> & Readonly<{ text: string; fontSize: number; color: string; fontFace?: EditorFontFace }>
export type ImageObject = ObjectBase<'image'> & Readonly<{ assetId: string }>
export type RectangleObject = ObjectBase<'rectangle'> & WithStroke & Readonly<{ fillColor?: string }>
export type EllipseObject = ObjectBase<'ellipse'> & WithStroke & Readonly<{ fillColor?: string }>
export type ArrowObject = ObjectBase<'arrow'> & WithStroke & Readonly<{ points: readonly [Point, Point] }>
export type HighlightObject = ObjectBase<'highlight'> & WithStroke
export type FreehandObject = ObjectBase<'freehand'> & WithStroke & Readonly<{ points: readonly Point[] }>
export type EditorObject = TextObject | ImageObject | RectangleObject | EllipseObject | ArrowObject | HighlightObject | FreehandObject
export type EditorObjects = readonly EditorObject[]

export type EditorState = Readonly<{
  pages: readonly PageGeometry[]
  /** Back-to-front paint order; reorder indices are always relative to the selected page. */
  objects: EditorObjects
  selection: string | null
  past: readonly EditorObjects[]
  future: readonly EditorObjects[]
  historyLimit: number
}>

export type EditorAction =
  | { type: 'add'; object: EditorObject }
  | { type: 'update'; object: EditorObject }
  | { type: 'select'; id: string | null }
  | { type: 'move'; id: string; x: number; y: number; pageNumber?: number }
  | { type: 'resize'; id: string; rect: Rect }
  | { type: 'reorder'; id: string; index: number }
  | { type: 'remove'; id: string }
  | { type: 'undo' }
  | { type: 'redo' }

export const EDITOR_LIMITS = Object.freeze({ pages: 300, objects: 500, history: 100, text: 2000, pathPoints: 512 })
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const COLOR = /^#[0-9a-f]{6}$/i
const invalid = (message: string): never => { throw new RangeError(message) }
const range = (x: number, min: number, max: number) => Number.isFinite(x) && x >= min && x <= max
const color = (value: string): string => {
  if (typeof value !== 'string' || !COLOR.test(value)) return invalid('Expected a six-digit RGB color.')
  return value.toLowerCase()
}
const idIsValid = (id: string) => typeof id === 'string' && ID.test(id)
function hasControlText(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const n = text.charCodeAt(i)
    // Keep Tab and Line Feed for plain multi-line text.
    if (n < 32 && n !== 9 && n !== 10 || n === 127) return true
  }
  return false
}

export function createEditorState(pages: readonly PageGeometry[], historyLimit = 50): EditorState {
  if (!Array.isArray(pages) || !pages.length || pages.length > EDITOR_LIMITS.pages) return invalid('Editor page count is out of range.')
  if (!Number.isInteger(historyLimit) || !range(historyLimit, 1, EDITOR_LIMITS.history)) {
    return invalid('Editor history limit is out of range.')
  }
  const cloned = Array.from(pages, (p): PageGeometry => {
    pageSize(p)
    const view = Object.freeze([...p.view]) as PageView
    return Object.freeze({ view, rotation: p.rotation, userUnit: p.userUnit })
  })
  return Object.freeze({
    pages: Object.freeze(cloned), objects: Object.freeze([]),
    selection: null, past: Object.freeze([]), future: Object.freeze([]), historyLimit,
  })
}

function checkedPage(pages: readonly PageGeometry[], pageNumber: number): PageGeometry {
  if (!Number.isInteger(pageNumber) || !range(pageNumber, 1, pages.length)) return invalid('Editor page number is out of range.')
  return pages[pageNumber - 1]
}

function cleanRect(rect: Rect, page: PageGeometry): Rect {
  const size = pageSize(page)
  if (!rect || !range(rect.x, 0, size.width) || !range(rect.y, 0, size.height)
      || !Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width <= 0 || rect.height <= 0
      || rect.x + rect.width > size.width || rect.y + rect.height > size.height) {
    return invalid('Editor object must fit inside the visible page.')
  }
  return Object.freeze({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })
}

function cleanPoints(points: readonly Point[], arrow: boolean): readonly Point[] {
  if (!Array.isArray(points) || points.length < 2 || points.length > EDITOR_LIMITS.pathPoints || (arrow && points.length !== 2)) {
    return invalid('Editor stroke point count is out of range.')
  }
  const cloned = Array.from(points, p => {
    if (!p || !range(p.x, 0, 1) || !range(p.y, 0, 1)) return invalid('Stroke coordinates must be normalized inside the object.')
    return Object.freeze({ x: p.x, y: p.y })
  })
  if (!cloned.some(p => p.x !== cloned[0].x || p.y !== cloned[0].y)) return invalid('A stroke needs at least two distinct points.')
  return Object.freeze(cloned)
}

export function validateEditorObject(object: EditorObject, pages: readonly PageGeometry[]): EditorObject {
  if (!object || !idIsValid(object.id)) return invalid('Invalid editor object ID.')
  const { id, pageNumber, opacity } = object
  if (!range(opacity, 0, 1) || opacity === 0) return invalid('Editor object opacity must be greater than zero and at most one.')
  const rect = cleanRect(object.rect, checkedPage(pages, pageNumber))
  const base = { id, pageNumber, opacity, rect }
  if (object.kind === 'text') {
    const fontFace = object.fontFace === undefined ? 'regular' : object.fontFace
    if (!isEditorFontFace(fontFace)) return invalid('Expected a supported editor font face.')
    if (typeof object.text !== 'string' || !object.text.trim() || object.text.length > EDITOR_LIMITS.text
        || hasControlText(object.text) || !range(object.fontSize, 1, 240)) {
      return invalid('Editor text or font size is out of range.')
    }
    return Object.freeze({ ...base, kind: 'text', text: object.text, fontSize: object.fontSize, fontFace, color: color(object.color) })
  }
  if (object.kind === 'image') {
    if (!idIsValid(object.assetId)) return invalid('Invalid editor image asset ID.')
    return Object.freeze({ ...base, kind: 'image', assetId: object.assetId })
  }
  if (!range(object.strokeWidth, 0.1, 72)) return invalid('Editor stroke width is out of range.')
  const stroke = { ...base, color: color(object.color), strokeWidth: object.strokeWidth }
  switch (object.kind) {
    case 'rectangle':
    case 'ellipse':
      return Object.freeze({ ...stroke, kind: object.kind, ...(object.fillColor !== undefined ? { fillColor: color(object.fillColor) } : {}) })
    case 'highlight':
      return Object.freeze({ ...stroke, kind: 'highlight' })
    case 'arrow':
      return Object.freeze({ ...stroke, kind: 'arrow', points: cleanPoints(object.points, true) as readonly [Point, Point] })
    case 'freehand':
      return Object.freeze({ ...stroke, kind: 'freehand', points: cleanPoints(object.points, false) })
    default:
      return invalid('Unknown editor object type.')
  }
}

function available(id: string | null, objects: EditorObjects): string | null {
  return id !== null && objects.some(o => o.id === id) ? id : null
}

function commit(state: EditorState, objects: EditorObject[], selection = state.selection): EditorState {
  const past = Object.freeze([...state.past, state.objects].slice(-state.historyLimit))
  return Object.freeze({ ...state, objects: Object.freeze(objects), selection: available(selection, objects), past, future: Object.freeze([]) })
}

function replace(state: EditorState, index: number, object: EditorObject): EditorState {
  if (JSON.stringify(state.objects[index]) === JSON.stringify(object)) return state
  const objects = [...state.objects]
  objects[index] = object
  return commit(state, objects)
}

function findObject(state: EditorState, id: string) {
  const index = state.objects.findIndex(o => o.id === id)
  if (index < 0) return invalid('Editor object does not exist.')
  return { index, object: state.objects[index] }
}

export function applyEditorAction(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'select':
      if (action.id !== null) findObject(state, action.id)
      return state.selection === action.id ? state : Object.freeze({ ...state, selection: action.id })
    case 'undo': {
      const objects = state.past.at(-1)
      if (!objects) return state
      return Object.freeze({
        ...state, objects, selection: available(state.selection, objects),
        past: Object.freeze(state.past.slice(0, -1)), future: Object.freeze([state.objects, ...state.future]),
      })
    }
    case 'redo': {
      const objects = state.future[0]
      if (!objects) return state
      return Object.freeze({
        ...state, objects, selection: available(state.selection, objects),
        past: Object.freeze([...state.past, state.objects].slice(-state.historyLimit)), future: Object.freeze(state.future.slice(1)),
      })
    }
    case 'add': {
      const object = validateEditorObject(action.object, state.pages)
      if (state.objects.length >= EDITOR_LIMITS.objects) return invalid('Editor object count is out of range.')
      if (state.objects.some(o => o.id === object.id)) return invalid('Editor object ID is already in use.')
      return commit(state, [...state.objects, object], object.id)
    }
    case 'update': {
      const candidate = validateEditorObject(action.object, state.pages)
      const { index, object } = findObject(state, candidate.id)
      if (candidate.kind !== object.kind) return invalid('An editor update cannot change the object type.')
      return replace(state, index, candidate)
    }
    case 'move': {
      const { index, object } = findObject(state, action.id)
      return replace(state, index, validateEditorObject({
        ...object, pageNumber: action.pageNumber ?? object.pageNumber,
        rect: { ...object.rect, x: action.x, y: action.y },
      }, state.pages))
    }
    case 'resize': {
      const { index, object } = findObject(state, action.id)
      return replace(state, index, validateEditorObject({ ...object, rect: action.rect }, state.pages))
    }
    case 'remove': {
      const { index } = findObject(state, action.id)
      return commit(state, state.objects.filter((_, n) => n !== index))
    }
    case 'reorder': {
      const { object } = findObject(state, action.id)
      const peers = state.objects.filter(o => o.pageNumber === object.pageNumber)
      if (!Number.isInteger(action.index) || !range(action.index, 0, peers.length - 1)) return invalid('Editor stack index is out of range.')
      const current = peers.indexOf(object)
      if (current === action.index) return state
      peers.splice(current, 1)
      peers.splice(action.index, 0, object)
      let index = 0
      return commit(state, state.objects.map(o => o.pageNumber === object.pageNumber ? peers[index++] : o))
    }
    default:
      return invalid('Unknown editor action.')
  }
}

/** Bounding-box hit test for an editor selection; higher objects on the page win. */
export function hitTestEditorObject(state: EditorState, pageNumber: number, point: Point): string | null {
  checkedPage(state.pages, pageNumber)
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return invalid('Invalid hit-test point.')
  for (let i = state.objects.length - 1; i >= 0; i--) {
    const { id, pageNumber: page, rect } = state.objects[i]
    if (page === pageNumber && range(point.x, rect.x, rect.x + rect.width)
        && range(point.y, rect.y, rect.y + rect.height)) return id
  }
  return null
}
