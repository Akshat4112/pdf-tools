import { describe, expect, it } from 'vitest'
import { changePageSelection, undoPageSelection } from '../components/screenPhase'

const empty = { current: '', previous: [] as string[], typing: false }
const edit = (state: typeof empty, value: string, typing = false) => changePageSelection(state, value, typing, Object.is)

describe('bulk page-selection history', () => {
  it('coalesces a typing session, separately undoing a later bulk action', () => {
    const typed = edit(edit(edit(empty, '5', true), '5, 2', true), '5, 2-3', true)
    expect(typed.previous).toEqual([''])
    const all = edit(typed, '1-8')
    const restored = undoPageSelection(all)
    expect(restored.current).toBe('5, 2-3')
    expect(restored.typing).toBe(false)
    expect(undoPageSelection(restored)).toEqual(empty)
  })

  it('does not create history for no-op buttons and keeps at most 20 snapshots', () => {
    expect(edit(empty, '')).toBe(empty)
    let selected = empty
    for (let i = 1; i <= 25; i++) selected = edit(selected, String(i))
    expect(selected.previous).toHaveLength(20)
    for (let i = 0; i < 20; i++) selected = undoPageSelection(selected)
    expect(selected.current).toBe('5')
    expect(undoPageSelection(selected)).toBe(selected)
  })
})
