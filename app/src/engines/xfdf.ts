/** Local, bounded single-valued XFDF fields subset. No document references or annotations. */
import type { AcroFormEdit, AcroFormField } from './acroform'
import { OVERLAY_SUPPORTED_CODEPOINTS } from '../assets/overlayCoverage'

const NS = 'http://ns.adobe.com/xfdf/'
const XML = 'http://www.w3.org/XML/1998/namespace'
const XMLNS = 'http://www.w3.org/2000/xmlns/'
export const MAX_XFDF_BYTES = 256 * 1024
const MAX_FIELDS = 300
const MAX_DEPTH = 12
const MAX_NAME = 500
const MAX_VALUE = 1000
const font = new Set<number>(OVERLAY_SUPPORTED_CODEPOINTS)
type Supported = Exclude<AcroFormField, { kind: 'unsupported' }>
type FieldValue = Supported['value']
export type XfdfEntry = { name: string; value: string }
export type Mapping = XfdfEntry & { status: string; edit?: AcroFormEdit }
const invalid = () => Error('Use a UTF-8 XFDF file containing only single-valued fields within the supported size limits.')
const forbidden = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFE\uFFFF]/u
const validName = (s: string) => Boolean(s.length && s.length <= MAX_NAME && !forbidden.test(s))
const validValue = (s: string) => s.length <= MAX_VALUE && !forbidden.test(s)
function validEntry(entry: XfdfEntry) {
  return validName(entry.name) && entry.name.split('.').every(part => validName(part)) && validValue(entry.value)
}
function children(node: Element): Element[] {
  for (const child of node.childNodes) {
    if (child.nodeType !== 1 && (child.nodeType !== 3 || child.textContent?.trim())) throw invalid()
  }
  return Array.from(node.children)
}
function checkAttributes(node: Element, field = false) {
  for (const attr of node.attributes) {
    if (attr.namespaceURI === XMLNS || (attr.namespaceURI === XML && attr.localName === 'space' && attr.value === 'preserve')) continue
    if (field && attr.namespaceURI === null && attr.name === 'name') continue
    throw invalid()
  }
}
function tag(node: Element, name: string) { return node.namespaceURI === NS && node.localName === name }

/** Keep duplicate entries so the mapping preview can report ambiguity rather than silently choose. */
export function parseXfdf(bytes: Uint8Array): XfdfEntry[] {
  if (!bytes.length || bytes.length > MAX_XFDF_BYTES) throw invalid()
  try {
    const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    // Reject declarations (DTD/entities, CDATA, comments) and processing instructions
    // other than an optional XML declaration before asking the platform XML parser.
    if (source.includes('<!') || source.replace(/^<\?xml\s+[^?]*\?>/, '').includes('<?')) throw invalid()
    const declaration = source.match(/^<\?xml\s+[^?]*\?>/)?.[0]
    if (declaration && /encoding\s*=/.test(declaration) && !/encoding\s*=\s*(['"])UTF-8\1/i.test(declaration)) throw invalid()
    const doc = new DOMParser().parseFromString(source, 'application/xml')
    const root = doc.documentElement
    if (!tag(root, 'xfdf') || doc.doctype || doc.getElementsByTagNameNS('*', 'parsererror').length) throw invalid()
    checkAttributes(root)
    const container = children(root)
    if (container.length !== 1 || !tag(container[0], 'fields')) throw invalid()
    checkAttributes(container[0])
    const entries: XfdfEntry[] = []
    let visited = 0
    function walk(node: Element, prefix: string, depth: number) {
      if (++visited > MAX_FIELDS * MAX_DEPTH || depth > MAX_DEPTH || !tag(node, 'field')) throw invalid()
      checkAttributes(node, true)
      const part = node.getAttribute('name') ?? ''
      if (!validName(part) || part.includes('.')) throw invalid()
      const name = prefix ? prefix + '.' + part : part
      if (!validName(name)) throw invalid()
      const content = children(node)
      if (!content.length) throw invalid()
      if (content.length === 1 && tag(content[0], 'value')) {
        const value = content[0]
        checkAttributes(value)
        if ([...value.childNodes].some(child => child.nodeType !== 3)) throw invalid()
        const entry = { name, value: value.textContent ?? '' }
        if (!validEntry(entry) || entries.length >= MAX_FIELDS) throw invalid()
        entries.push(entry)
      } else {
        for (const child of content) walk(child, name, depth + 1)
      }
    }
    for (const field of children(container[0])) walk(field, '', 1)
    if (!entries.length) throw invalid()
    return entries
  } catch { throw invalid() }
}

/** Match exact qualified names, skip all duplicates, never coerce unknown choices or overwrite read-only values. */
export function mapXfdf(entries: readonly XfdfEntry[], fields: readonly AcroFormField[], current: (field: Supported) => FieldValue): Mapping[] {
  const count = new Map<string, number>(), byName = new Map(fields.map(field => [field.name, field]))
  for (const entry of entries) count.set(entry.name, (count.get(entry.name) ?? 0) + 1)
  return entries.map(entry => {
    const reject = (status: string): Mapping => ({ ...entry, status })
    if (count.get(entry.name) !== 1) return reject('Duplicate value — skipped')
    const field = byName.get(entry.name)
    if (!field) return reject('No matching field — skipped')
    if (field.readOnly || field.kind === 'unsupported') return reject('Read-only or unsupported field — skipped')
    if (!validEntry(entry)) return reject('Unsupported text — skipped')
    let edit: AcroFormEdit
    if (field.kind === 'checkbox') {
      if (entry.value !== 'Off' && entry.value !== field.exportValue) return reject('Checkbox value does not match — skipped')
      edit = { name: field.name, kind: 'checkbox', value: entry.value !== 'Off' }
    } else if (field.kind === 'text') {
      if (entry.value.length > field.maxLength || [...entry.value].some(char => !font.has(char.codePointAt(0)!))) return reject('Text limit or unsupported characters — skipped')
      edit = { name: field.name, kind: 'text', value: entry.value }
    } else {
      if (!field.options.some(option => option.value === entry.value)) return reject('Choice does not match — skipped')
      edit = { name: field.name, kind: field.kind, value: entry.value }
    }
    if (edit.value === current(field)) return reject('Already matches')
    return { ...entry, status: 'Ready to apply', edit }
  })
}

type Branch = { value?: string; children: Map<string, Branch> }
const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

/** Construct data entries from supported editable controls only. */
export function exportEntries(fields: readonly AcroFormField[], current: (field: Supported) => FieldValue): XfdfEntry[] {
  return fields.flatMap(field => {
    if (field.readOnly || field.kind === 'unsupported') return []
    const raw = current(field)
    if (raw === null) return []
    const value = field.kind === 'checkbox' ? (raw ? field.exportValue : 'Off') : String(raw)
    if (field.kind === 'text' && (value.length > field.maxLength || [...value].some(char => !font.has(char.codePointAt(0)!)))) throw invalid()
    if ((field.kind === 'radio' || field.kind === 'dropdown') && !field.options.some(option => option.value === value)) throw invalid()
    return [{ name: field.name, value }]
  })
}

/** Pure bounded serializer, using nested qualified field names and XML escaping. */
export function serializeXfdf(entries: readonly XfdfEntry[]): Uint8Array {
  const root: Branch = { children: new Map() }
  if (!entries.length || entries.length > MAX_FIELDS) throw invalid()
  for (const entry of entries) {
    const parts = entry.name.split('.')
    if (!validEntry(entry) || parts.length > MAX_DEPTH) throw invalid()
    let node = root
    for (const part of parts) {
      if (node.value !== undefined) throw invalid()
      if (!node.children.has(part)) node.children.set(part, { children: new Map() })
      node = node.children.get(part)!
    }
    if (node.value !== undefined || node.children.size) throw invalid()
    node.value = entry.value
  }
  const encode = (node: Branch): string => [...node.children].map(([name, child]) =>
    '<field name="' + escapeXml(name) + '">' + (child.value === undefined ? encode(child) : '<value>' + escapeXml(child.value) + '</value>') + '</field>').join('')
  const bytes = new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8"?>\n<xfdf xmlns="' + NS + '" xml:space="preserve"><fields>' + encode(root) + '</fields></xfdf>')
  if (bytes.length > MAX_XFDF_BYTES) throw invalid()
  return bytes
}

/** Export only after independently parsing and verifying the exact XML. */
export function exportXfdf(fields: readonly AcroFormField[], current: (field: Supported) => FieldValue): Uint8Array {
  const entries = exportEntries(fields, current)
  const bytes = serializeXfdf(entries)
  const expected = new Map(entries.map(entry => [entry.name, entry.value]))
  const actual = parseXfdf(bytes)
  if (actual.length !== expected.size || actual.some(entry => expected.get(entry.name) !== entry.value)) throw invalid()
  return bytes
}
