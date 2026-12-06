import { useCallback, useState } from 'react'
import type { JobState } from '../jobs/orchestrator'

/** Job phase -> which panel to show (the tool screens' switch). */
export type ScreenPhase = 'configure' | 'preview' | 'processing' | 'result' | 'failed' | 'cancelled'

export function phaseFromJobState(state: JobState | null): ScreenPhase | 'configure' {
  switch (state) {
    case 'running':
    case 'queued':
      return 'processing'
    case 'done':
      return 'result'
    case 'failed':
      return 'failed'
    case 'cancelled':
      return 'cancelled'
    default:
      return 'configure'
  }
}

// Keep selection history in this existing lazy workspace chunk.
const MAX_SELECTION_UNDOS = 20

interface SelectionHistory<T> {
  current: T
  previous: T[]
  typing: boolean
}

export function changePageSelection<T>(state: SelectionHistory<T>, current: T, typing: boolean, equal: (a: T, b: T) => boolean): SelectionHistory<T> {
  if (equal(current, state.current)) return !typing && state.typing ? { ...state, typing: false } : state
  const previous = typing && state.typing ? state.previous : [...state.previous, state.current].slice(-MAX_SELECTION_UNDOS)
  return { current, previous, typing }
}

export function undoPageSelection<T>(state: SelectionHistory<T>): SelectionHistory<T> {
  if (state.previous.length === 0) return state
  return { current: state.previous[state.previous.length - 1], previous: state.previous.slice(0, -1), typing: false }
}

/** Snapshots contain only the selection, never the source PDF or the output plan. */
export function usePageSelectionHistory<T>(initial: T, equal: (a: T, b: T) => boolean = Object.is) {
  const [history, setHistory] = useState<SelectionHistory<T>>({ current: initial, previous: [], typing: false })
  const reset = useCallback((current: T) => setHistory({ current, previous: [], typing: false }), [])
  return {
    selection: history.current,
    undoCount: history.previous.length,
    change: (update: (current: T) => T, typing = false) => setHistory(state => changePageSelection(state, update(state.current), typing, equal)),
    endTyping: () => setHistory(state => state.typing ? { ...state, typing: false } : state),
    undo: () => setHistory(undoPageSelection),
    reset,
  }
}
