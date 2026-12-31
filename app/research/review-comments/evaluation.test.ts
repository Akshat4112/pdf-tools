import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { loadWritable } from '../../src/engines/pdflib'
import { exportReviewPlan, parseReviewPlan, exportSourceBoundReview, importSourceBoundReview, summarizeReviewPlan, REVIEW_LIMITS, type ReviewEntry, type ReviewPlan } from './reviewPlan'

// Fixed project-owned synthetic fixture only; no supplied path, file or document content.
const N = PDFName.of
const author = 'Synthetic reviewer'
const fixedTime = 'D:20260101000000Z'
const reader = fileURLToPath(new URL('./verify.py', import.meta.url))
const ids = ['review-root', 'review-reply', 'review-state', 'review-other'] as const
const sizes = [{ width: 320, height: 420 }, { width: 420, height: 320 }]
const fixedPlan: ReviewPlan = { version: 1, pages: sizes.length, pageSizes: sizes, entries: [
  { kind: 'note', id: ids[0], page: 0, x: 40, y: 240, author, contents: 'Please review – Grüße' },
  { kind: 'reply', id: ids[1], page: 0, x: 70, y: 240, author, contents: 'Reviewed the synthetic fixture', parentId: ids[0] },
  { kind: 'status', id: ids[2], page: 0, x: 100, y: 240, author, contents: 'Accepted in this probe', parentId: ids[0], state: 'Accepted' },
  { kind: 'note', id: ids[3], page: 1, x: 40, y: 240, author, contents: 'Separate note stays' },
] }
async function syntheticSource(prefix = "Synthetic review page") {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const [index, size] of sizes.entries()) {
    const page = doc.addPage([size.width, size.height])
    page.drawText(`${prefix} ${index + 1}`, { x: 25, y: 120, font, size: 12 })
  }
  return doc.save()
}
function addText(doc: PDFDocument, entry: ReviewEntry, parent?: PDFRef) {
  const { id, x, y, author, contents } = entry
  const page = doc.getPage(entry.page)
  const d = doc.context.obj({ Type: 'Annot', Subtype: 'Text', P: page.ref, Rect: [x, y, x + 20, y + 20], Name: 'Note', Open: false, F: 0,
    NM: PDFHexString.fromText(id), T: PDFHexString.fromText(author), Contents: PDFHexString.fromText(contents), M: PDFHexString.fromText(fixedTime) })
  if (entry.kind !== 'note') {
    if (!parent) throw new Error('Review parent was not created')
    d.set(N('IRT'), parent); d.set(N('RT'), N('R'))
  }
  if (entry.kind === 'status') { d.set(N('StateModel'), N('Review')); d.set(N('State'), N(entry.state)) }
  const ref = doc.context.register(d)
  let entries = page.node.lookupMaybe(N('Annots'), PDFArray)
  if (!entries) { entries = doc.context.obj([]); page.node.set(N('Annots'), entries) }
  entries.push(ref)
  return ref
}
async function scenario(state: "Accepted" | "Rejected" = "Accepted") {
  const original = await syntheticSource(), unchanged = original.slice()
  const doc = await loadWritable(original, { updateMetadata: false })
  expect(doc.getPageCount()).toBe(2)
  expect(doc.catalog.has(N('OpenAction'))).toBe(false)
  expect(doc.catalog.has(N('AA'))).toBe(false)
  for (const page of doc.getPages()) expect(page.node.lookupMaybe(N('Annots'), PDFArray)?.size() ?? 0).toBe(0)
  // Write only the re-imported, validated local research plan against this
  // selected fixed source, not a document-provided annotation graph.
  const candidate = structuredClone(fixedPlan)
  const candidateState = candidate.entries[2]
  if (candidateState.kind !== 'status') throw new Error('Expected fixed synthetic state')
  candidateState.state = state
  candidateState.contents = state + ' in this probe'
  const selectedCopy = original.slice()
  const envelope = await exportSourceBoundReview(candidate, original, sizes, true)
  const plan = await importSourceBoundReview(envelope, selectedCopy, doc.getPages().map(p => p.getSize()), true)
  const refs = new Map<string, PDFRef>()
  for (const entry of plan.entries) {
    refs.set(entry.id, addText(doc, entry, entry.kind === 'note' ? undefined : refs.get(entry.parentId)))
  }
  const reviewed = await doc.save({ updateFieldAppearances: false })
  // Reopen the serialized copy before removing the complete known synthetic thread.
  const removal = await loadWritable(reviewed, { updateMetadata: false })
  const page = removal.getPage(0), entries = page.node.lookup(N('Annots'), PDFArray)
  expect(entries.size()).toBe(3)
  for (let i = entries.size() - 1; i >= 0; i--) {
    const ref = entries.get(i)
    expect(ref).toBeInstanceOf(PDFRef)
    const annotation = removal.context.lookup(ref, PDFDict)
    expect(annotation.lookup(N('Subtype'), PDFName).asString()).toBe('/Text')
    const name = annotation.lookup(N('NM'), PDFHexString).decodeText()
    expect(name).toBe(ids[i]); entries.remove(i); removal.context.delete(ref as PDFRef)
  }
  page.node.delete(N('Annots'))
  const removed = await removal.save({ updateFieldAppearances: false })
  expect(original).toEqual(unchanged)
  return { original, reviewed, removed }
}

test('native synthetic review thread survives save/reopen, then explicit deletion retains the other note without flattening', async () => {
  const stages = await scenario()
  const input = JSON.stringify({ ...Object.fromEntries(Object.entries(stages).map(([key, bytes]) => [key, Buffer.from(bytes).toString('base64')])), state: "Accepted" })
  // Python reads only generated bytes over stdin, never a document path or external resource.
  const result = execFileSync('python3', [reader], { input, encoding: 'utf8', maxBuffer: 10_000 })
  expect(JSON.parse(result)).toEqual({ independentReader: 'PyMuPDF', stages: 3, pages: 2, nativeAnnotations: 4, threadDeleted: 3, unrelatedRetained: 1, unchangedPageContentPixels: true, noFlattenedMarks: true })
})

test('versioned plain-text interchange roundtrip and count-only summaries', () => {
  const exported = exportReviewPlan(fixedPlan, sizes)
  const imported = parseReviewPlan(exported, sizes)
  expect(imported).toEqual(fixedPlan)
  expect(exportReviewPlan(imported, sizes)).toBe(exported)
  const summary = summarizeReviewPlan(imported, sizes)
  expect(summary).toEqual({ pages: [
    { page: 0, notes: 1, replies: 1, accepted: 1, rejected: 0 },
    { page: 1, notes: 1, replies: 0, accepted: 0, rejected: 0 },
  ] })
  expect(JSON.stringify(summary)).not.toContain(author)
  expect(JSON.stringify(summary)).not.toContain(ids[0])
  expect(JSON.stringify(summary)).not.toContain('Grüße')
  const rejected = structuredClone(fixedPlan)
  const status = rejected.entries[2]
  if (status.kind !== 'status') throw new Error('Expected fixed status fixture')
  status.state = 'Rejected'
  expect(summarizeReviewPlan(rejected, sizes).pages[0]).toMatchObject({ accepted: 0, rejected: 1 })
})

test('interchange refuses ambiguous IDs, unknown data, unsafe geometry and unsupported reply graphs', () => {
  const [root, reply, status, other] = fixedPlan.entries
  const replace = (index: number, patch: Record<string, unknown>) => ({
    ...fixedPlan, entries: fixedPlan.entries.map((entry, i) => i === index ? { ...entry, ...patch } : entry),
  })
  const invalid = [
    null, [], {}, { ...fixedPlan, version: 2 }, { ...fixedPlan, pages: 1 }, { ...fixedPlan, sourceName: 'not-allowed.pdf' },
    replace(0, { action: 'not allowed' }), replace(0, { contents: '' }), replace(0, { contents: 'a'.repeat(REVIEW_LIMITS.contents + 1) }),
    replace(0, { author: 'multi\nline' }), replace(0, { contents: 'bad\u0000control' }), replace(0, { contents: '\uD800' }),
    replace(0, { id: 'outside/path' }), replace(0, { x: 301 }), replace(0, { y: -1 }), replace(0, { page: 2 }), replace(0, { x: 0.1 }),
    replace(1, { id: root.id }), replace(1, { parentId: 'missing' }), replace(1, { parentId: other.id }),
    replace(1, { parentId: reply.id }), replace(1, { page: 1 }), replace(2, { parentId: reply.id }), replace(2, { state: 'Unknown' }),
    { ...fixedPlan, entries: [root, reply, status, { ...status, id: 'second-status' }, other] },
    { ...fixedPlan, entries: Array.from({ length: REVIEW_LIMITS.items + 1 }, (_, i) => ({ ...root, id: 'note-' + i })) },
  ]
  for (const value of invalid) expect(() => parseReviewPlan(JSON.stringify(value), sizes)).toThrow('Review interchange outside this research scope.')
  expect(() => parseReviewPlan('invalid JSON', sizes)).toThrow()
  expect(() => parseReviewPlan(' '.repeat(REVIEW_LIMITS.bytes + 1), sizes)).toThrow()
  expect(() => parseReviewPlan(JSON.stringify(fixedPlan), [{ width: 319, height: 420 }])).toThrow()
  expect(() => parseReviewPlan(JSON.stringify(fixedPlan), [{ width: 321, height: 420 }, sizes[1]])).toThrow()
  expect(() => parseReviewPlan(JSON.stringify(fixedPlan), [{ width: -1, height: 420 }, sizes[1]])).toThrow()
  expect(() => exportReviewPlan({ ...fixedPlan, version: 2 } as unknown as ReviewPlan, sizes)).toThrow()
})

test('raw duplicate property names and ambiguous invisible or line separators are refused', () => {
  const exported = exportReviewPlan(fixedPlan, sizes)
  // JSON.parse alone would silently retain the last value (even escaped aliases).
  expect(() => parseReviewPlan(exported.replace('"version":1', '"version":2,"version":1'), sizes)).toThrow()
  expect(() => parseReviewPlan(exported.replace('"id":"review-root"', '"i\\u0064":"wrong-id","id":"review-root"'), sizes)).toThrow()
  expect(() => parseReviewPlan(exported.replace('"width":320', '"width":300,"width":320'), sizes)).toThrow()
  const changed = structuredClone(fixedPlan)
  const printable = 'A colon: and "quoted" words, backslash \\, braces {[]}, newline\nGrüße'
  changed.entries[0].contents = printable
  expect(parseReviewPlan(exportReviewPlan(changed, sizes), sizes).entries[0].contents).toBe(printable)
  for (const char of ['\u2028', '\u2029', '\u202e', '\u2066', '\u200b', '\u034f', '\uFEFF']) {
    changed.entries[0].contents = 'left' + char + 'right'
    expect(() => exportReviewPlan(changed, sizes)).toThrow()
    changed.entries[0].contents = printable
    changed.entries[0].author = 'left' + char + 'right'
    expect(() => exportReviewPlan(changed, sizes)).toThrow()
    changed.entries[0].author = author
  }
  expect(parseReviewPlan(' \n' + exported + '\t\r', sizes)).toEqual(fixedPlan)
})

test('source-bound explicit exchange accepts exact copy only, rejects different same-size document and v1', async () => {
  const a = await syntheticSource()
  const copy = a.slice()
  const b = await syntheticSource("Distinct synthetic page")
  const aDoc = await loadWritable(a, { updateMetadata: false })
  const bDoc = await loadWritable(b, { updateMetadata: false })
  const aSizes = aDoc.getPages().map(p => p.getSize())
  const bSizes = bDoc.getPages().map(p => p.getSize())
  expect(aSizes).toEqual(bSizes)
  expect(a).not.toEqual(b)
  const original = a.slice()
  const envelope = await exportSourceBoundReview(fixedPlan, a, aSizes, true)
  expect(JSON.parse(envelope)).toMatchObject({ version: 2, sourceSha256: expect.stringMatching(/^[0-9a-f]{64}$/) })
  expect(await importSourceBoundReview(envelope, copy, aSizes, true)).toEqual(fixedPlan)
  expect(await exportSourceBoundReview(fixedPlan, copy, aSizes, true)).toBe(envelope)
  await expect(importSourceBoundReview(envelope, b, bSizes, true)).rejects.toThrow()
  const altered = a.slice(); altered[altered.length - 1] ^= 1
  await expect(importSourceBoundReview(envelope, altered, aSizes, true)).rejects.toThrow()
  await expect(importSourceBoundReview(exportReviewPlan(fixedPlan, aSizes), a, aSizes, true)).rejects.toThrow()
  await expect(importSourceBoundReview(envelope, a, aSizes, false)).rejects.toThrow()
  await expect(exportSourceBoundReview(fixedPlan, a, aSizes, false)).rejects.toThrow()
  await expect(importSourceBoundReview(envelope.replace('"version":2', '"version":1,"version":2'), a, aSizes, true)).rejects.toThrow()
  await expect(importSourceBoundReview(envelope.replace('"sourceSha256":', '"extra":0,"sourceSha256":'), a, aSizes, true)).rejects.toThrow()
  await expect(importSourceBoundReview(envelope, new Uint8Array(REVIEW_LIMITS.sourceBytes + 1), aSizes, true)).rejects.toThrow()
  expect(a).toEqual(original)
})

test('native Rejected state survives independent save/reopen, then explicit deletion retains the separate note', async () => {
  const stages = await scenario("Rejected")
  const input = JSON.stringify({ ...Object.fromEntries(Object.entries(stages).map(([key, bytes]) => [key, Buffer.from(bytes).toString('base64')])), state: "Rejected" })
  const result = execFileSync('python3', [reader], { input, encoding: 'utf8', maxBuffer: 10_000 })
  expect(JSON.parse(result)).toEqual({ independentReader: 'PyMuPDF', stages: 3, pages: 2, nativeAnnotations: 4, threadDeleted: 3, unrelatedRetained: 1, unchangedPageContentPixels: true, noFlattenedMarks: true })
})
