/** Browser-local, page-preserving PDF outline and explicit link editing. */
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRef, PDFString } from 'pdf-lib'
import type { PDFDocument } from 'pdf-lib'
import { QUOTAS, toolError } from '../registry'
import { loadWritable } from './pdflib'

const N = PDFName.of
const MAX_ENTRIES = 1_000
const MAX_DEPTH = 24
const FIT_ARGS = { Fit: 0, FitB: 0, FitH: 1, FitV: 1, FitBH: 1, FitBV: 1, FitR: 4, XYZ: 3 } as const
type Fit = keyof typeof FIT_ARGS
export type NavigationTarget = { kind: 'page'; page: number; view: Fit; args: (number | null)[] } | { kind: 'url'; url: string }
export type LinkRect = [number, number, number, number] // unrotated PDF user-space x0, y0, x1, y1
export interface Bookmark { title: string; depth: number; target: NavigationTarget }
export interface EmbeddedLink { page: number; rect: LinkRect; target: NavigationTarget }
export interface DocumentNavigation { pageCount: number; bookmarks: Bookmark[]; links: EmbeddedLink[] }
export type NavigationEdit =
  | { kind: 'append-bookmark'; title: string; target: NavigationTarget }
  | { kind: 'edit-bookmark'; index: number; title: string; target?: NavigationTarget }
  | { kind: 'append-link'; link: EmbeddedLink }
  | { kind: 'retarget-link'; index: number; target: NavigationTarget }

const unsupported = () => toolError('E-CONFIG-01', 'This PDF contains unsupported bookmarks, links, or actions. Navigation edits are unavailable for this file.', 'retry-file')
const invalidEdit = () => toolError('E-CONFIG-01', 'Check the title, link area, and destination. Use an existing page or an absolute HTTP(S) URL.', 'fix-field')
const tooMany = () => toolError('E-INPUT-04', 'This PDF has too many bookmarks or annotations to edit safely.', 'reduce-scope')
const dict = (d: PDFDict, key: string) => d.lookup(N(key))
const titled = (s: string) => s.trim().length > 0 && s.length <= 512 && !Array.from(s).some(char => { const cp = char.charCodeAt(0); return cp < 32 || (cp >= 127 && cp <= 159) })
const size = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e8
const validRect = (r: number[]): r is LinkRect => r.length === 4 && r.every(size) && r[0] < r[2] && r[1] < r[3]
function isSafeUrl(url: string): boolean {
  // Do not hand URLs back to the browser as hrefs; this is a document output field only.
  if (url.length > 2048 || !/^https?:\/\//i.test(url) || /[^\x21-\x7e]|\\|%0[ad]|%00/i.test(url)) return false
  try {
    const parsed = new URL(url)
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      Boolean(parsed.hostname) && !parsed.username && !parsed.password &&
      /^https?:\/\/[^/@?#]+(?:[/?#]|$)/i.test(url)
  } catch { return false }
}
function targetValid(target: NavigationTarget, pages: number): boolean {
  if (target.kind === 'url') return isSafeUrl(target.url)
  return target.kind === 'page' && Number.isInteger(target.page) && target.page >= 1 && target.page <= pages &&
    Object.hasOwn(FIT_ARGS, target.view) && target.args.length === FIT_ARGS[target.view] &&
    target.args.every(arg => size(arg) || (arg === null && target.view !== 'FitR')) &&
    (target.view !== 'FitR' || validRect(target.args as number[])) &&
    (target.view !== 'XYZ' || target.args[2] === null || (target.args[2] ?? -1) >= 0)
}
function decode(s: unknown): string {
  if (!(s instanceof PDFString || s instanceof PDFHexString)) throw unsupported()
  return s.decodeText()
}
function refEquals(a: unknown, b: unknown): boolean {
  return a instanceof PDFRef && b instanceof PDFRef && a.tag === b.tag
}

interface NavigationScan {
  snapshot: DocumentNavigation
  bookmarkDicts: PDFDict[]
  linkDicts: PDFDict[]
  outline: PDFDict | undefined
  outlineRef: PDFRef | undefined
}
function scan(doc: PDFDocument): NavigationScan {
  const pages = doc.getPages()
  if (!pages.length || pages.length > QUOTAS.maxPages) throw toolError('E-INPUT-04', 'This PDF must contain between 1 and 300 pages.', 'show-limits')
  const pageByRef = new Map(pages.map((p, i) => [p.ref.tag, i + 1]))
  const catalogUri = dict(doc.catalog, 'URI')
  const parseTarget = (node: PDFDict): NavigationTarget => {
    if (node.has(N('AA'))) throw unsupported()
    let destination = dict(node, 'Dest')
    if (node.has(N('Dest')) && !destination) throw unsupported()
    if (node.has(N('A'))) {
      if (destination) throw unsupported()
      const action = dict(node, 'A')
      if (!(action instanceof PDFDict)) throw unsupported()
      const kind = dict(action, 'S')
      // Reject action chains and optional flags (e.g. /IsMap). No action is executed.
      const keys = action.keys()
      if (kind === N('URI') && keys.every(k => [N('S'), N('Type'), N('URI')].includes(k))) {
        if (catalogUri) throw unsupported() // Do not guess /Base or URI policies.
        const url = decode(dict(action, 'URI'))
        if (!isSafeUrl(url)) throw unsupported()
        return { kind: 'url', url }
      }
      if (kind !== N('GoTo') || !keys.every(k => [N('S'), N('Type'), N('D')].includes(k))) throw unsupported()
      destination = dict(action, 'D')
    }
    if (!(destination instanceof PDFArray)) throw unsupported() // No named/remote destinations.
    const ref = destination.get(0)
    const page = ref instanceof PDFRef ? pageByRef.get(ref.tag) : undefined
    const name = destination.lookup(1)
    if (!page || !(name instanceof PDFName) || destination.size() < 2 || destination.size() > 6) throw unsupported()
    const view = name.decodeText() as Fit
    const args = destination.asArray().slice(2).map((_, i) => {
      const arg = destination.lookup(i + 2)
      if (arg === PDFNull) return null
      if (!(arg instanceof PDFNumber)) throw unsupported()
      return arg.asNumber()
    })
    const target = { kind: 'page', page, view, args } as const
    if (!targetValid(target, pages.length)) throw unsupported()
    return target
  }

  const bookmarks: Bookmark[] = [], links: EmbeddedLink[] = []
  const bookmarkDicts: PDFDict[] = [], linkDicts: PDFDict[] = []
  const visited = new Set<string>()
  const outlineRaw = doc.catalog.get(N('Outlines'))
  const outline = doc.context.lookup(outlineRaw)
  if (outlineRaw && (!(outlineRaw instanceof PDFRef) || !(outline instanceof PDFDict))) throw unsupported()
  const walk = (parent: PDFDict, parentRef: PDFRef, depth: number) => {
    if (depth >= MAX_DEPTH) throw tooMany()
    let nodeRef = parent.get(N('First')), prev: PDFRef | undefined
    const last = parent.get(N('Last'))
    if (Boolean(nodeRef) !== Boolean(last)) throw unsupported()
    while (nodeRef !== undefined) {
      if (bookmarks.length >= MAX_ENTRIES) throw tooMany()
      if (!(nodeRef instanceof PDFRef) || visited.has(nodeRef.tag)) throw unsupported()
      visited.add(nodeRef.tag)
      const node = doc.context.lookup(nodeRef)
      if (!(node instanceof PDFDict) || !refEquals(node.get(N('Parent')), parentRef) ||
          (prev ? !refEquals(node.get(N('Prev')), prev) : node.has(N('Prev')))) throw unsupported()
      const title = decode(dict(node, 'Title'))
      if (!titled(title)) throw unsupported()
      bookmarks.push({ title, depth, target: parseTarget(node) }); bookmarkDicts.push(node)
      if (node.has(N('First')) || node.has(N('Last'))) walk(node, nodeRef, depth + 1)
      prev = nodeRef; nodeRef = node.get(N('Next'))
    }
    if (last && !refEquals(last, prev)) throw unsupported()
  }
  if (outline instanceof PDFDict && outlineRaw instanceof PDFRef) {
    visited.add(outlineRaw.tag)
    walk(outline, outlineRaw, 0)
  }
  // Reject aliased annotation dictionaries/arrays; editing a link must never change a
  // second invisible link on another page. Unrelated annotations are not rewritten.
  const seenLinkDict = new Set<PDFDict>(), seenAnnots = new Set<PDFArray>()
  let count = 0
  for (const [i, source] of pages.entries()) {
    const annotsRaw = source.node.get(N('Annots'))
    if (!annotsRaw) continue
    const annots = doc.context.lookup(annotsRaw)
    if (!(annots instanceof PDFArray) || seenAnnots.has(annots)) throw unsupported()
    seenAnnots.add(annots)
    count += annots.size()
    if (count > MAX_ENTRIES) throw tooMany()
    for (let j = 0; j < annots.size(); j++) {
      const annot = annots.lookup(j)
      if (!(annot instanceof PDFDict)) throw unsupported()
      const subtype = dict(annot, 'Subtype')
      if (!(subtype instanceof PDFName)) throw unsupported()
      if (subtype !== N('Link')) continue
      if (seenLinkDict.has(annot)) throw unsupported()
      seenLinkDict.add(annot)
      // Rectangles with quadrilateral geometry or presentation actions are out of scope.
      if (annot.has(N('QuadPoints')) || (annot.has(N('P')) && !refEquals(annot.get(N('P')), source.ref))) throw unsupported()
      const raw = dict(annot, 'Rect')
      if (!(raw instanceof PDFArray) || raw.size() !== 4) throw unsupported()
      const rect = raw.asArray().map((_, k) => {
        const val = raw.lookup(k)
        if (!(val instanceof PDFNumber)) throw unsupported()
        return val.asNumber()
      })
      if (!validRect(rect)) throw unsupported()
      links.push({ page: i + 1, rect, target: parseTarget(annot) }); linkDicts.push(annot)
    }
  }
  return { snapshot: { pageCount: pages.length, bookmarks, links }, bookmarkDicts, linkDicts,
    outline: outline instanceof PDFDict ? outline : undefined, outlineRef: outlineRaw instanceof PDFRef ? outlineRaw : undefined }
}

function ensureWritable(doc: PDFDocument): void {
  // pdf-lib saves a new copy, not an incremental update; do not invalidate certified content.
  const uneditable = () => toolError('E-CONFIG-01', 'Use an unsigned PDF without XFA forms or automatic document actions to edit bookmarks or links.', 'retry-file')
  const hasSignature = (obj: PDFDict) => obj.has(N('ByteRange')) || obj.has(N('XFA')) ||
    dict(obj, 'Type') === N('Sig') || dict(obj, 'Type') === N('DocTimeStamp') || dict(obj, 'FT') === N('Sig')
  if (['Perms', 'OpenAction', 'AA'].some(key => doc.catalog.has(N(key))) ||
      doc.context.enumerateIndirectObjects().some(([, obj]) => obj instanceof PDFDict && hasSignature(obj))) throw uneditable()
  const names = dict(doc.catalog, 'Names')
  if (names instanceof PDFDict && names.has(N('JavaScript'))) throw uneditable()
  // Signature widgets/values can be embedded as direct dictionaries inside AcroForm.
  const form = dict(doc.catalog, 'AcroForm')
  if (!form) return
  if (!(form instanceof PDFDict) || hasSignature(form) || Number(dict(form, 'SigFlags')?.toString()) > 0) throw uneditable()
  const seen = new Set<PDFDict>()
  const inspectFields = (fields: unknown, depth: number) => {
    if (!(fields instanceof PDFArray) || depth >= MAX_DEPTH || fields.size() > MAX_ENTRIES) throw uneditable()
    for (let i = 0; i < fields.size(); i++) {
      const field = fields.lookup(i)
      if (!(field instanceof PDFDict) || seen.has(field) || seen.size >= MAX_ENTRIES || hasSignature(field)) throw uneditable()
      seen.add(field)
      const val = dict(field, 'V')
      if (val instanceof PDFDict && hasSignature(val)) throw uneditable()
      if (field.has(N('Kids'))) inspectFields(dict(field, 'Kids'), depth + 1)
    }
  }
  inspectFields(dict(form, 'Fields'), 0)
}

function writeTarget(node: PDFDict, doc: PDFDocument, target: NavigationTarget): void {
  node.delete(N('A')); node.delete(N('Dest'))
  if (target.kind === 'page') {
    node.set(N('Dest'), doc.context.obj([doc.getPage(target.page - 1).ref, N(target.view), ...target.args]))
  } else {
    // ISO 32000 URI values are byte strings, not BOM-prefixed text strings. The
    // ASCII-only validation above makes this byte encoding exact, even for parentheses.
    const hex = Array.from(target.url, ch => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('')
    node.set(N('A'), doc.context.obj({ S: N('URI'), URI: PDFHexString.of(hex) }))
  }
}

export async function inspectPdfNavigation(bytes: Uint8Array): Promise<DocumentNavigation> {
  const doc = await loadWritable(bytes, { updateMetadata: false })
  return scan(doc).snapshot
}

export async function editPdfNavigation(bytes: Uint8Array, request: NavigationEdit): Promise<{ bytes: Uint8Array; navigation: DocumentNavigation }> {
  // A caller can keep editing controls while the lazy adapter starts; lock the request.
  const edit = structuredClone(request)
  const doc = await loadWritable(bytes, { updateMetadata: false })
  ensureWritable(doc)
  const initial = scan(doc)
  const wanted = initial.snapshot
  const canonicalTarget = (target: NavigationTarget): NavigationTarget => {
    if (!targetValid(target, wanted.pageCount) || (target.kind === 'url' && doc.catalog.has(N('URI')))) throw invalidEdit()
    return target.kind === 'url' ? { kind: 'url', url: target.url } :
      { kind: 'page', page: target.page, view: target.view, args: target.args.map(arg => Object.is(arg, -0) ? 0 : arg) }
  }
  if (edit.kind === 'edit-bookmark') {
    const old = wanted.bookmarks[edit.index]
    if (!old || !titled(edit.title)) throw invalidEdit()
    const node = initial.bookmarkDicts[edit.index]
    node.set(N('Title'), PDFHexString.fromText(edit.title))
    old.title = edit.title
    if (edit.target) { old.target = canonicalTarget(edit.target); writeTarget(node, doc, old.target) }
  } else if (edit.kind === 'append-bookmark') {
    if (!titled(edit.title)) throw invalidEdit()
    const target = canonicalTarget(edit.target)
    const outline = initial.outline ?? doc.context.obj({ Type: 'Outlines', Count: 0 })
    const parentRef = initial.outlineRef ?? doc.context.register(outline)
    const contents = doc.context.obj({ Title: PDFHexString.fromText(edit.title), Parent: parentRef })
    const ref = doc.context.register(contents)
    // Existing hierarchy, collapsed/expanded states and styles stay untouched.
    const oldLast = outline.get(N('Last')), count = dict(outline, 'Count')
    if (oldLast) {
      if (!(oldLast instanceof PDFRef) || !(count instanceof PDFNumber) || !Number.isInteger(count.asNumber()) ||
          count.asNumber() < 1 || count.asNumber() > wanted.bookmarks.length) throw unsupported()
      doc.context.lookup(oldLast, PDFDict).set(N('Next'), ref)
      contents.set(N('Prev'), oldLast)
    } else outline.set(N('First'), ref)
    outline.set(N('Last'), ref)
    outline.set(N('Count'), PDFNumber.of(oldLast && count instanceof PDFNumber ? count.asNumber() + 1 : 1))
    doc.catalog.set(N('Outlines'), parentRef)
    writeTarget(contents, doc, target)
    wanted.bookmarks.push({ title: edit.title, depth: 0, target })
  } else if (edit.kind === 'retarget-link') {
    const old = wanted.links[edit.index]
    if (!old) throw invalidEdit()
    old.target = canonicalTarget(edit.target)
    writeTarget(initial.linkDicts[edit.index], doc, old.target)
  } else if (edit.kind === 'append-link') {
    const { page, rect } = edit.link
    const target = canonicalTarget(edit.link.target)
    if (!Number.isInteger(page) || page < 1 || page > wanted.pageCount || !validRect(rect)) throw invalidEdit()
    const owner = doc.getPage(page - 1), { x, y, width, height } = owner.getCropBox(), media = owner.getMediaBox()
    if (rect[0] < Math.max(x, media.x) || rect[1] < Math.max(y, media.y) ||
        rect[2] > Math.min(x + width, media.x + media.width) || rect[3] > Math.min(y + height, media.y + media.height)) throw invalidEdit()
    const contents = doc.context.obj({ Type: 'Annot', Subtype: 'Link', P: owner.ref, Rect: rect, Border: [0, 0, 0] })
    writeTarget(contents, doc, target)
    const annots = owner.node.lookupMaybe(N('Annots'), PDFArray) ?? doc.context.obj([])
    annots.push(doc.context.register(contents))
    if (!owner.node.has(N('Annots'))) owner.node.set(N('Annots'), annots)
    const next = wanted.links.findIndex(link => link.page > page)
    wanted.links.splice(next < 0 ? wanted.links.length : next, 0, { page, rect, target })
  } else throw invalidEdit()

  const output = await doc.save({ updateFieldAppearances: false })
  if (output.length > QUOTAS.maxInputBytes) throw toolError('E-PROC-02', 'The edited copy exceeds the current output limit.', 'reduce-scope')
  const navigation = await inspectPdfNavigation(output)
  if (JSON.stringify(navigation) !== JSON.stringify(wanted)) throw toolError('E-OUT-01', 'The edited copy did not pass navigation verification.', 'retry-job')
  return { bytes: output, navigation }
}
