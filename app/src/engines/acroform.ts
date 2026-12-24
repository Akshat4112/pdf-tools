/** Browser-local AcroForm writing foundation (PT-EDIT-005); no UI entry point. */
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFField, PDFFont, PDFRadioGroup, PDFTextField, PDFWidgetAnnotation } from 'pdf-lib'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { QUOTAS, toolError } from '../registry'
import { readableOutputStem } from '../security/fileNames'
import { validateFile } from '../validation/validate'
import { openDocument } from './pdfjs'
import { loadWritable } from './pdflib'

type FileInput = { bytes: Uint8Array; displayName: string }
type Choice = { value: string; label: string }

export type AcroFormField = { name: string; readOnly: boolean } & (
  | { kind: 'text'; value: string; maxLength: number }
  | { kind: 'checkbox'; value: boolean; exportValue: string }
  | { kind: 'radio' | 'dropdown'; value: string | null; options: Choice[] }
  | { kind: 'unsupported' }
)

export type AcroFormEdit = { name: string } & (
  | { kind: 'text'; value: string }
  | { kind: 'checkbox'; value: boolean }
  | { kind: 'radio' | 'dropdown'; value: string }
)

type Supported = Exclude<AcroFormField, { kind: 'unsupported' }>
type WritableField = PDFTextField | PDFCheckBox | PDFRadioGroup | PDFDropdown
type PdfLib = typeof import('pdf-lib')
type Reader = Awaited<ReturnType<typeof openDocument>> &
  Pick<PDFDocumentProxy, 'getMetadata' | 'getSignatures' | 'hasJSActions' | 'getFieldObjects'>
type FieldReadback = { type: string; value: unknown; exportValues?: string }
type ExpectedField = { type: string; value: string | boolean; widgetCount: number }

const MAX_TEXT = 1000
const MAX_FIELDS = 300
const MAX_WIDGETS = 600
const UNSUPPORTED = 'This PDF does not contain a supported, unsigned standard AcroForm. XFA, signatures and scripted forms are not supported.'
const invalidForm = () => toolError('E-CONFIG-01', UNSUPPORTED, 'retry-file')
const invalidEdit = (message: string) => toolError('E-CONFIG-01', message, 'fix-field')
const invalidOutput = () => toolError('E-OUT-01', 'The filled PDF did not pass independent form verification.', 'retry-job')

async function openForm(file: FileInput) {
  const validated = validateFile(file.displayName, file.bytes, 'pdf')
  const lib = await import('pdf-lib')
  const doc = await loadWritable(file.bytes, { updateMetadata: false })
  const { PDFName, PDFDict, PDFArray, PDFNumber, PDFBool, PDFSignature } = lib
  const key = PDFName.of
  if (doc.getPageCount() < 1 || doc.getPageCount() > QUOTAS.maxPages) {
    throw toolError('E-INPUT-04', 'This PDF does not meet the current page count limits.', 'show-limits')
  }
  try {
    const acro = doc.catalog.lookupMaybe(key('AcroForm'), PDFDict)
    // getForm() would silently delete XFA, including hybrid forms; check first.
    if (!acro || acro.has(key('XFA')) || doc.catalog.has(key('Perms')) || acro.has(key('CO'))
      || (acro.has(key('SigFlags')) && acro.lookup(key('SigFlags'), PDFNumber).asNumber() !== 0)
      || (acro.has(key('NeedAppearances')) && acro.lookup(key('NeedAppearances'), PDFBool).asBoolean())) {
      throw invalidForm()
    }
    const rootFields = acro.lookupMaybe(key('Fields'), PDFArray)
    if (!rootFields || !rootFields.size() || rootFields.size() > MAX_FIELDS) throw invalidForm()
    const fields = doc.getForm().getFields()
    if (!fields.length || fields.length > MAX_FIELDS || fields.some(field => field instanceof PDFSignature)) throw invalidForm()
    let widgetCount = 0
    const names = new Set<string>()
    const entries = fields.map(field => {
      const name = field.getName()
      if (!name || names.has(name)) throw invalidForm()
      names.add(name)
      const widgets = field.acroField.getWidgets()
      widgetCount += widgets.length
      if (widgetCount > MAX_WIDGETS || [field.acroField.dict, ...widgets.map(widget => widget.dict)]
        .some(dict => dict.has(key('A')) || dict.has(key('AA')))) throw invalidForm()
      const described = describeField(field, name, lib)
      return { described, field }
    })
    return { doc, acro, lib, entries, displayName: validated.displayName }
  } catch {
    // Don't expose parser exceptions or document-controlled strings.
    throw invalidForm()
  }
}

function describeField(field: PDFField, name: string, lib: PdfLib): AcroFormField {
  const { PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFDict, PDFName, PDFStream } = lib
  const readOnly = field.isReadOnly()
  const widgets = field.acroField.getWidgets()
  const base = { name, readOnly }
  const unsupported: AcroFormField = { name, kind: 'unsupported', readOnly: true }
  if (!widgets.length || widgets.some(w => {
    const { x, y, width, height } = w.getRectangle()
    // Invisible, Hidden or NoView cannot display reliably after export.
    return !(width > 0 && height > 0 && [x,y,width,height].every(Number.isFinite)) || (w.getFlags() & (1 | 2 | 32)) !== 0
  })) return unsupported
  if (field instanceof PDFTextField && !field.isMultiline() && !field.isPassword()
      && !field.isFileSelector() && !field.isCombed() && !field.isRichFormatted()) {
    return { ...base, kind: 'text', value: field.getText() ?? '', maxLength: Math.min(MAX_TEXT, field.getMaxLength() ?? MAX_TEXT) }
  }
  if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
    const off = PDFName.of('Off')
    const on = widgets.map(widget => {
      const state = widget.getOnValue()
      const normal = widget.getAppearances()?.normal
      return state && state !== off && normal instanceof PDFDict
        && normal.lookupMaybe(state, PDFStream) && normal.lookupMaybe(off, PDFStream) ? state : undefined
    })
    if (on.some(state => !state)) return unsupported
    if (field instanceof PDFCheckBox) {
      return on.every(state => state === on[0]) && on[0] ? { ...base, kind: 'checkbox', value: field.isChecked(), exportValue: on[0].decodeText() } : unsupported
    }
    const options = field.getOptions()
    return options.length === widgets.length && new Set(on).size === on.length && new Set(options).size === options.length
      ? { ...base, kind: 'radio', value: field.getSelected() ?? null, options: options.map(value => ({ value, label:value })) }
      : unsupported
  }
  if (field instanceof PDFDropdown && !field.isEditable() && !field.isMultiselect()) {
    const options = field.acroField.getOptions().map(({ value, display }) =>
      ({ value: value.decodeText(), label: (display ?? value).decodeText() }))
    const values = field.getSelected()
    return options.length && new Set(options.map(option => option.value)).size === options.length && values.length <= 1
      ? { ...base, kind: 'dropdown', value: values[0] ?? null, options }
      : unsupported
  }
  return unsupported
}

async function sourceReader(file: FileInput, pages: number): Promise<void> {
  const reader = await openDocument(file.bytes, { strict: true, quiet: true }) as Reader
  try {
    const [metadata, signatures, scripts] = await Promise.all([
      reader.getMetadata(), reader.getSignatures(), reader.hasJSActions(),
    ])
    const info = metadata.info as Record<string, unknown>
    if (reader.numPages !== pages || info.EncryptFilterName !== null
        || info.IsSignaturesPresent !== false || signatures?.length || scripts !== false) throw invalidForm()
  } catch { throw invalidForm() }
  finally { await reader.destroy() }
}

/** Inspect original values and choices without installing actions or rendering HTML. */
export async function inspectAcroForm(file: FileInput): Promise<AcroFormField[]> {
  const { doc, entries } = await openForm(file)
  await sourceReader(file, doc.getPageCount())
  return entries.map(({ described }) => described)
}

function hasRoom(widget: PDFWidgetAnnotation, font: PDFFont, value: string) {
  const { width, height } = widget.getRectangle()
  const angle = widget.getAppearanceCharacteristics()?.getRotation() ?? 0
  if (!Number.isFinite(angle) || angle % 90 !== 0) return false
  const swap = Math.abs(angle % 180) === 90
  const border = widget.getBorderStyle()?.getWidth() ?? 0
  const w = (swap ? height : width) - 2 * (1 + border)
  const h = (swap ? width : height) - 2 * (1 + border)
  return w > 0 && h > 0 && font.widthOfTextAtSize(value, 6) <= w && font.heightAtSize(6) <= h
}

async function embedAppearanceFont(doc: PDFDocument, acro: PDFDict, lib: PdfLib): Promise<PDFFont> {
  const { PDFName, PDFDict } = lib
  const key = PDFName.of
  let dr: PDFDict, fonts: PDFDict
  try {
    // Dictionaries can also be referenced elsewhere in the source. Copy before
    // changing the AcroForm defaults; leave existing fonts and page assets alone.
    dr = acro.lookupMaybe(key('DR'), PDFDict)?.clone() ?? doc.context.obj({})
    fonts = dr.lookupMaybe(key('Font'), PDFDict)?.clone() ?? doc.context.obj({})
  } catch { throw invalidForm() }
  let resource = 'PDFToolsAcroForm'
  for (let suffix = 1; fonts.has(key(resource)); suffix++) {
    if (suffix > MAX_FIELDS) throw invalidEdit('No independent font resource is available in this form.')
    resource = `PDFToolsAcroForm${suffix}`
  }
  try {
    const [{ default: fontkit }, { OVERLAY_FONT_BASE64 }] = await Promise.all([
      import('@pdf-lib/fontkit'), import('../assets/overlayFont'),
    ])
    doc.registerFontkit(fontkit)
    // The distributed font is already small; keep its full shipped repertoire so
    // the resulting editable controls are not limited to today's typed glyphs.
    const bytes = Uint8Array.from(atob(OVERLAY_FONT_BASE64), char => char.charCodeAt(0))
    // The PDF encoder's ToUnicode table maps single characters. Optional
    // shaping (for example fi -> one glyph) can make a correctly displayed
    // answer extract as different text after its appearance is flattened.
    const embedded = await doc.embedFont(bytes, {
      subset: false, features: { liga: false },
    })
    fonts.set(key(resource), embedded.ref)
    dr.set(key('Font'), fonts)
    acro.set(key('DR'), dr)
    // pdf-lib addresses a font in /AP and /DA with PDFFont.name. Override only
    // that resource key on this view, not the embedded font program's name.
    return new Proxy(embedded, {
      get(target, property, receiver) {
        return property === 'name' ? resource : Reflect.get(target, property, receiver)
      },
    })
  } catch { throw toolError('E-PROC-01', 'The form appearance font could not be prepared.', 'retry-job') }
}

async function confirmOutput(bytes: Uint8Array, pages: number, expected: Map<string, ExpectedField>) {
  let reader: Reader | undefined
  try {
    reader = await openDocument(bytes, { strict: true, quiet: true }) as Reader
    const fields = await reader.getFieldObjects()
    if (reader.numPages !== pages) throw invalidOutput()
    for (const [name, { type, value, widgetCount }] of expected) {
      const records = fields?.get(name) as FieldReadback[] | undefined
      // PDF.js also returns the non-widget parent as a blank-type record.
      const widgets = records?.filter(record => record.type !== '')
      if (widgets?.length !== widgetCount || !widgets.every(widget => widget.type === type
        && (type === 'checkbox' ? widget.value === (value ? widget.exportValues : 'Off') : widget.value === value))) {
        throw invalidOutput()
      }
    }
  } catch { throw invalidOutput() }
  finally { await reader?.destroy() }
}

/** Apply only explicit edits and produce a verified, independently readable PDF copy. */
export async function fillAcroForm(file: FileInput, edits: readonly AcroFormEdit[]): Promise<VerifiedOutput> {
  if (!edits.length || edits.length > MAX_FIELDS) throw invalidEdit('Choose at least one supported field to change.')
  const { doc, acro, lib, entries, displayName } = await openForm(file)
  const pages = doc.getPageCount()
  await sourceReader(file, pages)
  const byName = new Map(entries.map(({ described, field }) => [described.name, { described, field }]))
  const expected = new Map<string, ExpectedField>()
  const font = edits.some(edit => edit.kind === 'text' || edit.kind === 'dropdown')
    ? await embedAppearanceFont(doc, acro, lib) : undefined
  const supported = new Set(font?.getCharacterSet())
  for (const edit of edits) {
    const entry = byName.get(edit.name)
    if (!entry || entry.described.kind === 'unsupported' || entry.described.readOnly
      || entry.described.kind !== edit.kind || expected.has(edit.name)) {
      throw invalidEdit('Use one edit per supported, writable form field.')
    }
    const field = entry.field as WritableField
    const described = entry.described as Supported
    const widgetCount = field.acroField.getWidgets().length
    if (edit.kind === 'checkbox' && field instanceof lib.PDFCheckBox && typeof edit.value === 'boolean') {
      if (edit.value) field.check()
      else field.uncheck()
      expected.set(edit.name, { type: 'checkbox', value: edit.value, widgetCount })
      continue
    }
    if (edit.kind === 'radio' && field instanceof lib.PDFRadioGroup && field.getOptions().includes(edit.value)) {
      field.select(edit.value)
      expected.set(edit.name, { type: 'radiobutton', value: edit.value, widgetCount })
      continue
    }
    if (typeof edit.value !== 'string' || (edit.kind !== 'text' && edit.kind !== 'dropdown') || !font) {
      throw invalidEdit('Choose a listed option or enter a supported text value.')
    }
    const choice = described.kind === 'dropdown' ? described.options.find(option => option.value === edit.value) : undefined
    if (described.kind === 'dropdown' && !choice) throw invalidEdit('Choose an option from the form’s dropdown list.')
    const appearance = choice?.label ?? edit.value
    if (appearance.length > (described.kind === 'text' ? described.maxLength : MAX_TEXT) || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(appearance)) {
      throw invalidEdit('Use a single line of text within the field’s length limit.')
    }
    if (Array.from(appearance).some(char => !supported.has(char.codePointAt(0)!))) {
      throw invalidEdit('Some characters are not supported by the bundled form font.')
    }
    if (field.acroField.getWidgets().some(widget => !hasRoom(widget, font, appearance))) {
      throw invalidEdit('The value is too large to display in the form field.')
    }
    // Ask the standard provider to fit the embedded font to each widget
    // instead of inheriting a fixed size intended for the original font/value.
    // Append a final Tf operator so the provider retains the document's color.
    const widgets = field.acroField.getWidgets()
    for (const widget of widgets) {
      widget.setDefaultAppearance(`${widget.getDefaultAppearance() ?? field.acroField.getDefaultAppearance() ?? ''}\n/${font.name} 0 Tf`)
    }
    try {
      if (field instanceof lib.PDFTextField) {
        field.setText(edit.value)
        field.updateAppearances(font)
        expected.set(edit.name, { type: 'text', value: edit.value, widgetCount })
      } else if (field instanceof lib.PDFDropdown) {
        // pdf-lib builds the appearance from the display text, while the
        // persisted /V must be the export value for paired /Opt entries.
        field.select(appearance)
        field.updateAppearances(font)
        field.acroField.dict.set(lib.PDFName.of('V'), lib.PDFHexString.fromText(edit.value))
        expected.set(edit.name, { type: 'combobox', value: edit.value, widgetCount })
      } else throw invalidOutput()
      // The writer puts each widget's rendered color and size in its own /DA.
      // Set an editable auto-sized /DA on the field as well (some readers only
      // consult the field). Its font key points to the same /DR font as /AP.
      const rendered = widgets[0].getDefaultAppearance() ?? ''
      field.acroField.setDefaultAppearance(`${rendered.slice(0, rendered.lastIndexOf('\n') + 1)}/${font.name} 0 Tf`)
    } catch { throw invalidOutput() }
  }
  let bytes: Uint8Array
  try {
    // Do not regenerate, flatten, or erase appearances on untouched fields.
    bytes = await doc.save({ updateFieldAppearances: false })
  } catch { throw invalidOutput() }
  await confirmOutput(bytes, pages, expected)
  return verifyOutput({ name: `${readableOutputStem(displayName, 'document')}-filled.pdf`, mimeType: 'application/pdf', bytes, expectedPages: pages })
}
