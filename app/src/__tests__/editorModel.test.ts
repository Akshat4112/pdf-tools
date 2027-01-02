import { describe, expect, it } from 'vitest'
import type { PageGeometry } from '../editor/geometry'
import {
  applyEditorAction as act, createEditorState, hitTestEditorObject, validateEditorObject,
  type EditorObject, type TextObject,
} from '../editor/model'

const pages: readonly PageGeometry[] = [
  { view: [10, 20, 110, 220], userUnit: 2, rotation: 90 },
  { view: [0, 0, 50, 90], userUnit: 1, rotation: 0 },
]
const text = (id: string, pageNumber = 1): TextObject => ({
  kind: 'text', id, pageNumber, rect: { x: 4, y: 8, width: 20, height: 10 },
  opacity: 1, text: 'Editor test', fontSize: 9, color: '#AB00CD',
})
const stroke = {
  kind: 'freehand', id: 'm', pageNumber: 1, rect: { x: 4, y: 8, width: 20, height: 10 },
  opacity: 0.25, strokeWidth: 3, color: '#002244', points: [{ x: 0.1, y: 0.2 }, { x: 0.85, y: 0.6 }],
} as const satisfies EditorObject

describe('PDF editor state and undo/redo', () => {
  it('defaults to the trusted regular face, preserves bold through history and rejects unknown fonts', () => {
    const initial = act(createEditorState(pages), { type: 'add', object: text('font') })
    expect(initial.objects[0]).toMatchObject({ fontFace: 'regular' })
    const changed = act(initial, { type: 'update', object: { ...text('font'), fontFace: 'bold' } })
    expect(changed.objects[0]).toMatchObject({ fontFace: 'bold' })
    expect(act(changed, { type: 'undo' }).objects).toBe(initial.objects)
    expect(act(act(changed, { type: 'undo' }), { type: 'redo' }).objects).toBe(changed.objects)
    expect(() => validateEditorObject({ ...text('font'), fontFace: 'arbitrary-font' as never }, pages)).toThrow('supported editor font face')
  })

  it('retains a single selection without changing the saved document or history', () => {
    const initial = createEditorState(pages)
    const one = act(initial, { type: 'add', object: text('one') })
    const two = act(one, { type: 'add', object: text('two') })
    const selected = act(two, { type: 'select', id: 'one' })
    expect(initial.objects).toEqual([])
    expect(two.selection).toBe('two')
    expect(selected.selection).toBe('one')
    expect(selected.objects).toBe(two.objects)
    expect(selected.past).toBe(two.past)
    expect(hitTestEditorObject(selected, 1, { x: 10, y: 10 })).toBe('two')
    expect(hitTestEditorObject(selected, 1, { x: 100, y: 100 })).toBeNull()
  })

  it('validates moves and resizing in physical page coordinates and retains normalized paths', () => {
    const before = act(createEditorState(pages), { type: 'add', object: stroke })
    const moved = act(before, { type: 'move', id: 'm', pageNumber: 2, x: 12, y: 14 })
    const resized = act(moved, { type: 'resize', id: 'm', rect: { x: 12, y: 14, width: 35, height: 32 } })
    expect(resized.objects[0]).toMatchObject({
      pageNumber: 2, rect: { x: 12, y: 14, width: 35, height: 32 },
      strokeWidth: 3, points: stroke.points,
    })
    expect(act(resized, { type: 'undo' }).objects).toBe(moved.objects)
    expect(() => act(moved, { type: 'move', id: 'm', x: 31, y: 10 })).toThrow(RangeError)
    expect(() => act(moved, { type: 'resize', id: 'm', rect: { x: 0, y: 0, width: 5, height: -10 } })).toThrow(RangeError)
    expect(act(before, { type: 'update', object: { ...stroke } })).toBe(before)
  })

  it('reorders only the page-local stack and survives undo/redo', () => {
    const before = [text('back'), text('other', 2), text('front')].reduce(
      (s, object) => act(s, { type: 'add', object }), createEditorState(pages),
    )
    const reordered = act(before, { type: 'reorder', id: 'back', index: 1 })
    expect(reordered.objects.map(e => e.id)).toEqual(['front', 'other', 'back'])
    expect(hitTestEditorObject(reordered, 1, { x: 5, y: 8 })).toBe('back')
    const undone = act(reordered, { type: 'undo' })
    expect(undone.objects).toBe(before.objects)
    expect(act(undone, { type: 'redo' }).objects).toBe(reordered.objects)
    expect(() => act(before, { type: 'reorder', id: 'back', index: 2 })).toThrow(RangeError)
  })

  it('keeps bounded immutable history and discards redo on a new edit', () => {
    const initial = createEditorState(pages, 2)
    const one = act(initial, { type: 'add', object: text('one') })
    const two = act(one, { type: 'add', object: text('two') })
    const three = act(two, { type: 'add', object: text('three') })
    expect(three.past).toHaveLength(2)
    let undone = act(three, { type: 'undo' })
    expect(undone.objects).toBe(two.objects)
    expect(undone.selection).toBeNull()
    undone = act(undone, { type: 'undo' })
    expect(undone.objects).toBe(one.objects)
    expect(act(undone, { type: 'undo' })).toBe(undone)
    const removed = act(undone, { type: 'remove', id: 'one' })
    expect(removed.objects).toEqual([])
    expect(removed.future).toEqual([])
    expect(act(removed, { type: 'redo' })).toBe(removed)
  })

  it('copies caller-owned geometry and path arrays and refuses unsupported document content', () => {
    const input = { ...stroke, rect: { x: Number(stroke.rect.x), y: stroke.rect.y, width: stroke.rect.width, height: stroke.rect.height }, points: stroke.points.map(p => ({ x: Number(p.x), y: p.y })) }
    const raw = [{ view: [0, 0, 100, 100] as [number, number, number, number], userUnit: 1, rotation: 0 }]
    const initial = createEditorState(raw)
    const stored = act(initial, { type: 'add', object: input })
    raw[0].view[2] = 4
    input.points[0].x = 0.8
    input.rect.x = 2
    expect(stored.pages[0].view[2]).toBe(100)
    expect(stored.objects[0]).toEqual(stroke)
    expect(() => validateEditorObject({ ...stroke, points: [{ x: 1.1, y: 0 }, { x: 0, y: 1 }] }, pages)).toThrow(RangeError)
    expect(() => validateEditorObject({ ...stroke, strokeWidth: 75 }, pages)).toThrow(RangeError)
    expect(() => validateEditorObject({ ...text('a'), color: 'var(--theme)' }, pages)).toThrow(RangeError)
    expect(() => validateEditorObject({ ...text('b'), pageNumber: 0 }, pages)).toThrow(RangeError)
    expect(() => validateEditorObject({ ...text('c'), opacity: NaN }, pages)).toThrow(RangeError)
    expect(() => act(stored, { type: 'add', object: input })).toThrow(RangeError)
  })
})
