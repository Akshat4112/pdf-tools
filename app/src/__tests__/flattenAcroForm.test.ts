import { readFile } from 'node:fs/promises'
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFName, PDFNumber, PDFStream, degrees } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import type { AcroFormEdit } from '../engines/acroform'
import { flattenAcroForm, flattenStandaloneMarkup, hasStandaloneMarkup } from '../engines/flattenAcroForm'
import { openDocument } from '../engines/pdfjs'

const n = PDFName.of
async function fixture(change?: (pdf: PDFDocument) => void) {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([340, 360]), second = pdf.addPage([400, 440])
  page.drawText('Unchanged page text', { x: 25, y: 318, size: 14 })
  second.setCropBox(20, 40, 350, 390)
  second.setRotation(degrees(90))
  const form = pdf.getForm(), text = form.createTextField('person.name')
  text.setText('Visible name')
  text.addToPage(page, { x: 26, y: 260, width: 140, height: 23, borderWidth: 0 })
  text.addToPage(second, { x: 70, y: 230, width: 120, height: 25, borderWidth: 0 })
  const check = form.createCheckBox('person.consent')
  check.addToPage(page, { x: 26, y: 215, width: 16, height: 16 })
  check.check()
  const radio = form.createRadioGroup('person.choice')
  radio.addOptionToPage('alpha', page, { x: 26, y: 170, width: 16, height: 16 })
  radio.addOptionToPage('beta', page, { x: 85, y: 170, width: 16, height: 16 })
  radio.select('beta')
  const dropdown = form.createDropdown('person.place')
  dropdown.addOptions(['Stuttgart', 'Dresden'])
  dropdown.select('Stuttgart')
  dropdown.addToPage(page, { x: 26, y: 125, width: 140, height: 25 })
  change?.(pdf)
  return pdf.save({ updateFieldAppearances: false })
}
const wrap = (bytes: Uint8Array) => ({ bytes, displayName: 'Synthetic-form.pdf' })
const firstWidget = (doc: PDFDocument) => doc.getForm().getTextField('person.name').acroField.getWidgets()[0]
const edits: AcroFormEdit[] = [
  { name: 'person.name', kind: 'text', value: 'Rösa Weiß' },
  { name: 'person.consent', kind: 'checkbox', value: false },
  { name: 'person.choice', kind: 'radio', value: 'alpha' },
  { name: 'person.place', kind: 'dropdown', value: 'Dresden' },
]

describe('browser-local visual form flatten foundation', () => {
  it('moves all four normal appearance types to page content in a fresh copy', async () => {
    const input = await fixture(), before = input.slice()
    const out = await flattenAcroForm(wrap(input), edits)
    expect(input).toEqual(before)
    expect(out).toMatchObject({ verified: true, expectedPages: 2, name: 'Synthetic-form-flattened.pdf' })
    const reread = await PDFDocument.load(out.bytes)
    expect(reread.catalog.has(n('AcroForm'))).toBe(false)
    expect(reread.getPage(1).getRotation().angle).toBe(90)
    expect(reread.getPage(1).getCropBox()).toEqual({ x: 20, y: 40, width: 350, height: 390 })
    expect(reread.context.enumerateIndirectObjects().filter(([, obj]) =>
      obj instanceof PDFDict && obj.get(n('Subtype')) === n('Widget'))).toHaveLength(0)
    for (const [i, expected] of [[0, 5], [1, 1]] as const) {
      const dict = reread.getPage(i).node.normalizedEntries().XObject
      expect(dict.entries().filter(([key, ref]) => key.decodeText().includes('FlattenedForm')
        && reread.context.lookup(ref) instanceof PDFStream)).toHaveLength(expected)
    }
    const reader = await openDocument(out.bytes, { strict: true })
    try {
      const first = await (await reader.getPage(1)).getTextContent()
      const second = await (await reader.getPage(2)).getTextContent()
      expect(first.items.map(i => i.str).join(' ')).toContain('Unchanged page text')
      expect(first.items.map(i => i.str).join(' ')).toContain('Rösa Weiß')
      expect(first.items.map(i => i.str).join(' ')).toContain('Dresden')
      expect(second.items.map(i => i.str).join(' ')).toContain('Rösa Weiß')
    } finally { await reader.destroy() }
  })

  it('keeps already-filled values and maps an explicit transformed appearance BBox', async () => {
    const out = await flattenAcroForm(wrap(await fixture(doc => {
      const widget = firstWidget(doc).dict
      const ap = widget.lookup(n('AP'), PDFDict).lookup(n('N'), PDFStream)
      // Nonzero origin and a 90° appearance matrix have to be accounted for,
      // not approximated by a position-only translation.
      ap.dict.set(n('Matrix'), doc.context.obj([0, 1, -1, 0, 12, 8]))
    })))
    expect(out.verified).toBe(true)
    const reader = await openDocument(out.bytes, { strict: true })
    try {
      const text = (await (await reader.getPage(1)).getTextContent()).items.map(i => i.str).join(' ')
      expect(text).toContain('Visible name')
      expect(text).toContain('Stuttgart')
    } finally { await reader.destroy() }
  })

  it('rejects unknown, hidden, inconsistent and incomplete appearances transactionally', async () => {
    const cases: Array<(doc: PDFDocument) => void> = [
      doc => { firstWidget(doc).dict.delete(n('AP')) },
      doc => { firstWidget(doc).dict.set(n('F'), PDFNumber.of(36)) },
      doc => { firstWidget(doc).dict.set(n('F'), PDFNumber.of(0)) },
      doc => { doc.getForm().getCheckBox('person.consent').acroField.getWidgets()[0].setAppearanceState(n('Off')) },
      doc => { doc.getForm().getTextField('person.name').enableMultiline() },
      doc => {
        const first = doc.getPage(0)
        first.node.normalizedEntries().Annots!.remove(0)
      },
      doc => {
        firstWidget(doc).dict.set(n('Rect'), doc.context.obj([20, 20, 30, 20]))
      },
    ]
    for (const change of cases) {
      const input = await fixture(change), bytes = input.slice()
      await expect(flattenAcroForm(wrap(input))).rejects.toMatchObject({ code: 'E-CONFIG-01' })
      expect(input).toEqual(bytes)
    }
  })

  it('rejects when other annotations or external references would be lost', async () => {
    const others: Array<(doc: PDFDocument) => void> = [
      doc => {
        const note = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [40, 40, 70, 70] }))
        doc.getPage(0).node.addAnnot(note)
      },
      doc => {
        const ref = doc.getPage(0).node.lookup(n('Annots'), PDFArray).get(0)
        doc.catalog.set(n('OtherReference'), ref)
      },
    ]
    for (const change of others) {
      await expect(flattenAcroForm(wrap(await fixture(change)))).rejects.toMatchObject({ code: 'E-CONFIG-01' })
    }
  })

  it('rejects the repository encrypted fixture without offering a copy', async () => {
    const encrypted = new Uint8Array(await readFile(new URL('../../../fixtures/pdf/F-010-encrypted-aes256.pdf', import.meta.url)))
    await expect(flattenAcroForm(wrap(encrypted))).rejects.toMatchObject({ code: 'E-INPUT-02' })
  })

  it('keeps base AcroForm guards for XFA, rerender-dependent forms and signatures', async () => {
    for (const mutate of [
      (pdf: PDFDocument) => pdf.getForm().acroForm.dict.set(n('XFA'), pdf.context.obj([])),
      (pdf: PDFDocument) => pdf.getForm().acroForm.dict.set(n('NeedAppearances'), PDFBool.True),
      (pdf: PDFDocument) => pdf.getForm().acroForm.dict.set(n('SigFlags'), PDFNumber.of(3)),
      (pdf: PDFDocument) => pdf.catalog.set(n('Perms'), pdf.context.obj({})),
    ]) {
      await expect(flattenAcroForm(wrap(await fixture(mutate)))).rejects.toMatchObject({ code: 'E-CONFIG-01' })
    }
  })
})

describe('flattening existing standalone markup', () => {
  function mark(doc: PDFDocument, subtype = 'Square') {
    const page = doc.getPage(0)
    const normal = doc.context.register(doc.context.flateStream('0 0 1 RG 2 w 1 1 28 18 re S\n', {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 30, 20], Matrix: [1, 0, 0, 1, 4, 8], Resources: {},
    }))
    const annotation = doc.context.obj({
      Type: 'Annot', Subtype: subtype, Rect: [180, 95, 240, 135], F: 4, AP: { N: normal },
    })
    const ref = doc.context.register(annotation)
    page.node.addAnnot(ref)
    return { ref, annotation, normal }
  }

  it('flattens only marked pages and leaves shared content/resources untouched elsewhere', async () => {
    const doc = await PDFDocument.create()
    const first = doc.addPage([340, 310]), second = doc.addPage([340, 310])
    first.drawText('Shared text', { x: 25, y: 170, size: 12 })
    const { ref } = mark(doc)
    const contents = doc.context.register(first.node.Contents()!)
    const resources = doc.context.register(first.node.Resources()!)
    for (const page of [first, second]) {
      page.node.set(n('Contents'), contents)
      page.node.set(n('Resources'), resources)
    }
    const input = await doc.save({ updateFieldAppearances: false }), original = input.slice()
    const out = await flattenStandaloneMarkup(wrap(input))
    expect(input).toEqual(original)
    expect(out).toMatchObject({ verified: true, expectedPages: 2 })
    const copy = await PDFDocument.load(out.bytes)
    expect(copy.catalog.has(n('AcroForm'))).toBe(false)
    expect(copy.getPage(0).node.has(n('Annots'))).toBe(false)
    expect(copy.context.lookup(ref)).toBeUndefined()
    const firstObjects = copy.getPage(0).node.normalizedEntries().XObject
    const secondObjects = copy.getPage(1).node.normalizedEntries().XObject
    expect(firstObjects.keys().some(key => key.decodeText().includes('FlattenedMarkup'))).toBe(true)
    expect(secondObjects.keys()).toHaveLength(0)
    expect(copy.getPage(0).node.Contents()).not.toBe(copy.getPage(1).node.Contents())
  })

  it('refuses partial, hidden, dynamic, linked and non-appearance markup instead of silently removing it', async () => {
    const scenarios: Array<(doc: PDFDocument, d: PDFDict) => void> = [
      (_, d) => d.set(n('Subtype'), n('Link')),
      (_, d) => d.set(n('Subtype'), n('Redact')),
      (_, d) => d.set(n('Subtype'), n('Highlight')),
      (_, d) => d.set(n('F'), PDFNumber.of(32)),
      (_, d) => d.delete(n('AP')),
      (doc, d) => d.set(n('Rect'), doc.context.obj([-1, 20, 40, 40])),
      (doc, d) => d.set(n('AA'), doc.context.obj({})),
      (doc, d) => d.set(n('Popup'), doc.context.register(doc.context.obj({}))),
      doc => doc.catalog.set(n('OtherReference'), doc.getPage(0).node.Annots()!.get(0)),
    ]
    for (const mutate of scenarios) {
      const doc = await PDFDocument.create()
      doc.addPage([340, 310])
      const { annotation } = mark(doc)
      mutate(doc, annotation)
      const input = await doc.save({ updateFieldAppearances: false }), original = input.slice()
      expect(await hasStandaloneMarkup(wrap(input))).toBe(true)
      await expect(flattenStandaloneMarkup(wrap(input))).rejects.toMatchObject({ code: 'E-CONFIG-01' })
      expect(input).toEqual(original)
    }
  })
})
