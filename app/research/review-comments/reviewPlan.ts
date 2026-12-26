/** Research-only, bounded text interchange for selected project-generated pages.
 * A matching page count/size does not identify a document. This module is not
 * PDF annotation admission, a parser for third-party annotation graphs, or a
 * production import format. The original source must be chosen by the reviewer.
 */
export const REVIEW_LIMITS = { bytes: 32_768, items: 24, pages: 8, author: 80, contents: 500, extent: 20, points: 1_440 } as const
export type PageSize = { width: number; height: number }
type Common = { id: string; page: number; x: number; y: number; author: string; contents: string }
export type ReviewEntry = Common & (
  | { kind: 'note' }
  | { kind: 'reply'; parentId: string }
  | { kind: 'status'; parentId: string; state: 'Accepted' | 'Rejected' }
)
export type ReviewPlan = { version: 1; pages: number; pageSizes: PageSize[]; entries: ReviewEntry[] }
const fail = (): never => { throw new Error('Review interchange outside this research scope.') }

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return fail()
  return value as Record<string, unknown>
}
function exact(row: Record<string, unknown>, keys: readonly string[]) {
  if (Object.keys(row).length !== keys.length || keys.some(k => !Object.hasOwn(row, k))) fail()
}
function natural(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fail()
}
function identifier(value: unknown): string {
  return typeof value === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(value) ? value : fail()
}
function label(value: unknown, limit: number, multiline: boolean): string {
  if (typeof value !== 'string' || value.length > limit || value.trim().length === 0) return fail()
  // Keep the text inert and printable, allowing a newline only for note contents.
  for (const char of value) {
    const code = char.codePointAt(0)!
    if ((code < 32 && !(multiline && code === 10)) || (code >= 127 && code <= 159) || (code >= 0xd800 && code <= 0xdfff) || /[\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/u.test(char)) return fail()
  }
  return value
}
function pageGeometry(sizes: readonly PageSize[]) {
  if (!Array.isArray(sizes) || sizes.length < 1 || sizes.length > REVIEW_LIMITS.pages) return fail()
  for (const p of sizes) {
    if (!p || ![p.width, p.height].every(n => Number.isSafeInteger(n) && n >= REVIEW_LIMITS.extent && n <= REVIEW_LIMITS.points)) fail()
  }
}

/** JSON.parse establishes grammar first. Scan its original string tokens to
 * refuse duplicate object keys before trusting that parse's last-value-wins
 * interpretation (including differently escaped equivalent key spellings).
 * Quoted contents are skipped as a unit; colon inside a string is never a key.
 */
function rejectDuplicateKeys(source: string) {
  const parents: (Set<string> | null)[] = []
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (char === '{' || char === '[') {
      parents.push(char === '{' ? new Set() : null)
      if (parents.length > 8) fail()
    } else if (char === '}' || char === ']') {
      parents.pop()
    } else if (char === '"') {
      const start = i
      for (i++; i < source.length && source[i] !== '"'; i++) {
        if (source[i] === '\\') i++ // JSON grammar was checked; skip escaped char
      }
      let next = i + 1
      while (next < source.length && /[\x20\t\r\n]/.test(source[next])) next++
      if (source[next] === ':') {
        const keys = parents.at(-1), key = JSON.parse(source.slice(start, i + 1)) as string
        if (!keys || keys.has(key)) return fail()
        keys.add(key)
      }
    }
  }
}

/** Accept only explicit, versioned JSON text, never arbitrary PDF object data. */
export function parseReviewPlan(source: string, sizes: readonly PageSize[]): ReviewPlan {
  pageGeometry(sizes)
  if (typeof source !== 'string' || source.length > REVIEW_LIMITS.bytes || new TextEncoder().encode(source).length > REVIEW_LIMITS.bytes) return fail()
  let raw: unknown
  try { raw = JSON.parse(source) } catch { return fail() }
  rejectDuplicateKeys(source)
  const plan = record(raw)
  exact(plan, ['version', 'pages', 'pageSizes', 'entries'])
  if (plan.version !== 1 || plan.pages !== sizes.length || !Array.isArray(plan.pageSizes) || plan.pageSizes.length !== sizes.length || !Array.isArray(plan.entries) || plan.entries.length > REVIEW_LIMITS.items) return fail()
  for (const [index, rawSize] of plan.pageSizes.entries()) {
    const shape = record(rawSize)
    exact(shape, ['width', 'height'])
    if (shape.width !== sizes[index].width || shape.height !== sizes[index].height) return fail()
  }
  const entries: ReviewEntry[] = [], seen = new Map<string, ReviewEntry>(), statusParents = new Set<string>()
  const keys = ['kind', 'id', 'page', 'x', 'y', 'author', 'contents']
  for (const item of plan.entries) {
    const row = record(item), kind = row.kind
    if (kind !== 'note' && kind !== 'reply' && kind !== 'status') return fail()
    exact(row, kind === 'note' ? keys : kind === 'reply' ? [...keys, 'parentId'] : [...keys, 'parentId', 'state'])
    const id = identifier(row.id), page = natural(row.page), x = natural(row.x), y = natural(row.y)
    const size = sizes[page]
    if (seen.has(id) || !size || x + REVIEW_LIMITS.extent > size.width || y + REVIEW_LIMITS.extent > size.height) return fail()
    const common = { id, page, x, y, author: label(row.author, REVIEW_LIMITS.author, false), contents: label(row.contents, REVIEW_LIMITS.contents, true) }
    let entry: ReviewEntry
    if (kind === 'note') entry = { ...common, kind }
    else {
      const parentId = identifier(row.parentId), parent = seen.get(parentId)
      // Only a preceding same-page root note can own a reply/status. No
      // unresolved links, chains, cycles, or implicit page remapping.
      if (!parent || parent.kind !== 'note' || parent.page !== page) return fail()
      if (kind === 'reply') entry = { ...common, kind, parentId }
      else {
        const state = row.state
        if ((state !== 'Accepted' && state !== 'Rejected') || statusParents.has(parentId)) return fail()
        statusParents.add(parentId)
        entry = { ...common, kind, parentId, state }
      }
    }
    entries.push(entry); seen.set(id, entry)
  }
  return { version: 1, pages: sizes.length, pageSizes: sizes.map(({ width, height }) => ({ width, height })), entries }
}

/** Explicit local text representation; no filenames, paths, PDF bytes, or document metadata (only declared page geometry). */
export function exportReviewPlan(plan: ReviewPlan, sizes: readonly PageSize[]): string {
  const serialized = JSON.stringify(parseReviewPlan(JSON.stringify(plan), sizes))
  parseReviewPlan(serialized, sizes)
  return serialized
}

/** Revalidate and count records only. No note text, author, ids or hashes in summary. */
export function summarizeReviewPlan(plan: ReviewPlan, sizes: readonly PageSize[]) {
  const clean = parseReviewPlan(JSON.stringify(plan), sizes)
  const pages = Array.from({ length: clean.pages }, (_, page) => ({ page, notes: 0, replies: 0, accepted: 0, rejected: 0 }))
  for (const item of clean.entries) {
    const p = pages[item.page]
    if (item.kind === 'note') p.notes++
    else if (item.kind === 'reply') p.replies++
    else if (item.state === 'Accepted') p.accepted++
    else p.rejected++
  }
  return { pages }
}
