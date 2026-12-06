import { QUOTAS, toolError } from '../registry'

export type StackCounts = readonly [fronts: number, backs: number]
type StackPage = { stack: 0 | 1; page: number; unmatched: boolean }

/** Reverse the back stack before pairing. Every page occurs once; surplus pages go last. */
export function planInterleave([fronts, backs]: StackCounts, reverseBacks: boolean): StackPage[] {
  const total = fronts + backs
  if (![fronts, backs].every(count => Number.isInteger(count) && count > 0)) {
    throw toolError('E-INPUT-05', 'Both scan stacks must contain at least one page.', 'focus-picker')
  }
  if (total > QUOTAS.maxPages) {
    throw toolError('E-INPUT-04', `The merged result would have ${total} pages; the current limit is ${QUOTAS.maxPages}.`, 'show-limits')
  }
  const plan: StackPage[] = []
  for (let i = 0; i < Math.max(fronts, backs); i++) {
    if (i < fronts) plan.push({ stack: 0, page: i + 1, unmatched: i >= backs })
    if (i < backs) plan.push({ stack: 1, page: reverseBacks ? backs - i : i + 1, unmatched: i >= fronts })
  }
  return plan
}

export async function inspectScanStacks(
  front: Uint8Array, back: Uint8Array, signal: AbortSignal,
): Promise<StackCounts> {
  const { openDocument } = await import('../engines/pdfjs')
  const count = async (data: Uint8Array) => {
    const doc = await openDocument(data, { signal, strict: true })
    try { return doc.numPages } finally { await doc.destroy() }
  }
  const counts = [await count(front), await count(back)] as const
  planInterleave(counts, false)
  return counts
}
