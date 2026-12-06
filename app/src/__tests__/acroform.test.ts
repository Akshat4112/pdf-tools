import { readFile } from 'node:fs/promises'
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFStream, rgb } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { fillAcroForm, inspectAcroForm, type AcroFormEdit } from '../engines/acroform'
import { openDocument } from '../engines/pdfjs'

const n = PDFName.of
async function fixture(modify?: (pdf: PDFDocument) => void) {
  const pdf = await PDFDocument.create()
  pdf.setTitle('Synthetic AcroForm')
  const page = pdf.addPage([400, 440])
  const second = pdf.addPage([440, 400])
  page.drawText('Untouched body', { x: 30, y: 390, size: 12 })
  const form = pdf.getForm()
  const name = form.createTextField('person.name')
  name.setMaxLength(30)
  name.setText('Original')
  name.addToPage(page, { x: 30, y: 340, width: 215, height: 23, textColor: rgb(0,0,0) })
  name.addToPage(second, { x: 30, y: 340, width: 225, height: 23 })
  const check = form.createCheckBox('person.accept')
  check.addToPage(page, { x: 30, y: 295, width: 20, height: 20 })
  // Real-world checkboxes can use a non-Yes appearance state.
  const widget = check.acroField.getWidgets()[0]
  const normal = widget.getAppearances()!.normal as PDFDict
  const on = widget.getOnValue()!
  normal.set(n('OnAccepted'), normal.get(on)!)
  normal.delete(on)
  check.uncheck()
  const radio = form.createRadioGroup('person.delivery')
  radio.addOptionToPage('digital', page, { x: 30, y: 240, width: 20, height: 20 })
  radio.addOptionToPage('printed', page, { x: 75, y: 240, width: 20, height: 20 })
  radio.select('digital')
  const dropdown = form.createDropdown('person.city')
  dropdown.acroField.setOptions([
    { value: PDFHexString.fromText('st'), display: PDFHexString.fromText('Stuttgart') },
    { value: PDFHexString.fromText('mu'), display: PDFHexString.fromText('München') },
  ])
  dropdown.select('Stuttgart')
  dropdown.addToPage(page, { x: 30, y: 180, width: 170, height: 25 })
  dropdown.acroField.dict.set(n('V'), PDFHexString.fromText('st'))
  const keep = form.createTextField('person.keep')
  keep.setText('Preserve me')
  keep.addToPage(page, { x: 30, y: 130, width: 160, height: 25 })
  keep.enableReadOnly()
  const nameHidden = form.createTextField('person.special')
  nameHidden.enableMultiline()
  nameHidden.addToPage(page, { x: 30, y: 75, width: 160, height: 35 })
  modify?.(pdf)
  return await pdf.save({ updateFieldAppearances: false })
}
const wrap = (bytes: Uint8Array) => ({ bytes, displayName: 'Synthetic-intake.pdf' })
const edits = [
  { name: 'person.name', kind: 'text', value: 'Rösa Weiß – €' },
  { name: 'person.accept', kind: 'checkbox', value: true },
  { name: 'person.delivery', kind: 'radio', value: 'printed' },
  { name: 'person.city', kind: 'dropdown', value: 'mu' },
] satisfies AcroFormEdit[]
const nameEdit = (value: string): AcroFormEdit => ({ name:'person.name',kind:'text',value })
const normalStream = (dict: PDFDict) => dict.lookup(n('AP'), PDFDict).lookup(n('N'), PDFStream)
const normalAppearance = (dict: PDFDict) => normalStream(dict).getContents()
function defaultFonts(pdf: PDFDocument) {
  return pdf.getForm().acroForm.dict.lookup(n('DR'), PDFDict).lookup(n('Font'), PDFDict)
}
function confirmEmbeddedFont(pdf: PDFDocument, resource: string, names: string[]) {
  const fonts = defaultFonts(pdf)
  const font = fonts.lookup(n(resource), PDFDict)
  expect(font.get(n('Subtype'))).toBe(n('Type0'))
  const descendant = font.lookup(n('DescendantFonts'), PDFArray).lookup(0, PDFDict)
  const descriptor = descendant.lookup(n('FontDescriptor'), PDFDict)
  const program = descriptor.lookupMaybe(n('FontFile2'), PDFStream) ?? descriptor.lookup(n('FontFile3'), PDFStream)
  expect(program.getContents().length).toBeGreaterThan(1000)
  for (const name of names) {
    const field = pdf.getForm().getField(name).acroField
    expect(field.getDefaultAppearance()).toContain(`/${resource} 0 Tf`)
    for (const widget of field.getWidgets()) {
      expect(widget.getDefaultAppearance()).toContain(`/${resource} `)
      expect(normalStream(widget.dict).dict.lookup(n('Resources'), PDFDict)
        .lookup(n('Font'), PDFDict).get(n(resource))).toBe(fonts.get(n(resource)))
    }
  }
}
const read = async (data: Uint8Array) => await PDFDocument.load(data, { updateMetadata: false })

describe('browser-local AcroForm writing', () => {
  it('inspects standard controls, options, read-only fields and unsupported variants', async () => {
    const input = await fixture(), before = input.slice()
    const result = await inspectAcroForm(wrap(input))
    expect(result).toEqual([
      { name:'person.name',kind:'text',value:'Original',maxLength:30,readOnly:false },
      { name:'person.accept',kind:'checkbox',value:false,readOnly:false },
      { name:'person.delivery',kind:'radio',value:'digital',options:[{value:'digital',label:'digital'},{value:'printed',label:'printed'}],readOnly:false },
      { name:'person.city',kind:'dropdown',value:'st',options:[{value:'st',label:'Stuttgart'},{value:'mu',label:'München'}],readOnly:false },
      { name:'person.keep',kind:'text',value:'Preserve me',maxLength:1000,readOnly:true },
      { name:'person.special',kind:'unsupported',readOnly:true },
    ])
    expect(input).toEqual(before)
  })

  it('fills all four controls in a fresh copy, updates widget appearances, and keeps untouched appearance bytes', async () => {
    const input = await fixture(), before = input.slice()
    const saved = await fillAcroForm(wrap(input), edits)
    expect(saved).toMatchObject({ name:'Synthetic-intake-filled.pdf', mimeType:'application/pdf', verified:true, expectedPages:2 })
    expect(saved.bytes.buffer).not.toBe(input.buffer)
    expect(input).toEqual(before)
    const result = await read(saved.bytes)
    const form = result.getForm(), original = (await read(input)).getForm()
    expect(result.getTitle()).toBe('Synthetic AcroForm')
    confirmEmbeddedFont(result, 'PDFToolsAcroForm', ['person.name', 'person.city'])
    expect(form.getTextField('person.name').getText()).toBe('Rösa Weiß – €')
    const afterWidgets = form.getTextField('person.name').acroField.getWidgets()
    expect(afterWidgets).toHaveLength(2)
    for (let i=0; i<afterWidgets.length; i++) {
      expect(normalAppearance(afterWidgets[i].dict)).not.toEqual(normalAppearance(original.getTextField('person.name').acroField.getWidgets()[i].dict))
    }
    const check = form.getCheckBox('person.accept')
    expect(check.isChecked()).toBe(true)
    expect(check.acroField.getWidgets()[0].getAppearanceState()?.decodeText()).toBe('OnAccepted')
    const radio = form.getRadioGroup('person.delivery')
    expect(radio.getSelected()).toBe('printed')
    expect(radio.acroField.getWidgets().map(widget => widget.getAppearanceState()?.decodeText())).toEqual(['Off', '1'])
    expect(form.getDropdown('person.city').getSelected()).toEqual(['mu'])
    expect(form.getDropdown('person.city').getOptions()).toEqual(['Stuttgart', 'München'])
    expect(form.getTextField('person.keep').getText()).toBe('Preserve me')
    expect(normalAppearance(form.getTextField('person.keep').acroField.getWidgets()[0].dict))
      .toEqual(normalAppearance(original.getTextField('person.keep').acroField.getWidgets()[0].dict))

    const reader = await openDocument(saved.bytes, {strict:true,quiet:true}) as Awaited<ReturnType<typeof openDocument>> & Pick<PDFDocumentProxy, 'getFieldObjects'>
    try {
      expect(reader.numPages).toBe(2)
      const all = await reader.getFieldObjects()
      expect(all?.get('person.name')?.filter(item => (item as {type:string}).type !== '')).toEqual([
        expect.objectContaining({type:'text',value:'Rösa Weiß – €'}),
        expect.objectContaining({type:'text',value:'Rösa Weiß – €'}),
      ])
      expect(all?.get('person.accept')?.filter(item => (item as {type:string}).type !== '')).toEqual([expect.objectContaining({type:'checkbox',value:'OnAccepted'})])
      expect(all?.get('person.city')?.filter(item => (item as {type:string}).type !== '')).toEqual([expect.objectContaining({type:'combobox',value:'mu'})])
      expect((await (await reader.getPage(1)).getTextContent()).items).toContainEqual(expect.objectContaining({str:'Untouched body'}))
    } finally { await reader.destroy() }
  })

  it('allows clearing text and unchecking a checked checkbox explicitly', async () => {
    const first = await fillAcroForm(wrap(await fixture()), edits)
    const saved = await fillAcroForm(wrap(first.bytes), [
      nameEdit(''), { name:'person.accept',kind:'checkbox',value:false },
    ])
    const form = (await read(saved.bytes)).getForm()
    expect(form.getTextField('person.name').getText() ?? '').toBe('')
    expect(form.getCheckBox('person.accept').isChecked()).toBe(false)
    expect(form.getRadioGroup('person.delivery').getSelected()).toBe('printed')
  })

  it('retains existing default fonts and uses a separate embedded resource on name collision', async () => {
    const input = await fixture(pdf => {
      const acro = pdf.getForm().acroForm.dict
      const fonts = pdf.context.obj({ PDFToolsAcroForm: pdf.context.obj({ Type:'Font', Subtype:'Type1', BaseFont:'Courier' }) })
      acro.set(n('DR'), pdf.context.obj({ Font:fonts }))
    })
    const saved = await fillAcroForm(wrap(input), [nameEdit('Accented café')])
    const result = await read(saved.bytes)
    expect(defaultFonts(result).lookup(n('PDFToolsAcroForm'), PDFDict).get(n('BaseFont'))).toBe(n('Courier'))
    confirmEmbeddedFont(result, 'PDFToolsAcroForm1', ['person.name'])
  })

  it('fails atomically on invalid names, edit types, duplicates, unsupported layouts, values and glyphs', async () => {
    const input = await fixture(), before = input.slice()
    const cases: AcroFormEdit[][] = [
      [], [edits[0], edits[0]], [nameEdit('one\ntwo')], [nameEdit('x'.repeat(31))], [nameEdit('नाम')],
      [{ ...nameEdit('read-only'), name:'person.keep' }],
      [{ ...nameEdit('unsupported multiline'), name:'person.special' }],
      [{ ...nameEdit('unknown'), name:'not-exist' }],
      [{ name:'person.name',kind:'checkbox',value:true }],
      [{ name:'person.city',kind:'dropdown',value:'München' }],
      [{ name:'person.delivery',kind:'radio',value:'wrong' }],
    ]
    for (const bad of cases) await expect(fillAcroForm(wrap(input), bad)).rejects.toMatchObject({ code:'E-CONFIG-01' })
    expect(input).toEqual(before)
  })

  it('refuses XFA, encrypted PDFs, signature indicators, JavaScript and viewer-dependent appearance requests', async () => {
    const modes = [
      (pdf: PDFDocument) => pdf.getForm().acroForm.dict.set(n('XFA'), pdf.context.register(pdf.context.stream('<xfa/>'))),
      (pdf: PDFDocument) => pdf.getForm().acroForm.dict.set(n('SigFlags'),PDFNumber.of(3)),
      (pdf: PDFDocument) => pdf.catalog.set(n('Perms'), pdf.context.obj({})),
      (pdf: PDFDocument) => pdf.addJavaScript('synthetic-action', 'var synthetic = 0;'),
      (pdf: PDFDocument) => pdf.getForm().acroForm.dict.set(n('NeedAppearances'),PDFBool.True),
      (pdf: PDFDocument) => {
        const signature = pdf.context.register(pdf.context.obj({ FT:'Sig', T:PDFHexString.fromText('sign'), V:pdf.context.obj({Type:'Sig'}) }))
        pdf.getForm().acroForm.normalizedEntries().Fields.push(signature)
      },
    ]
    for (const mode of modes) await expect(fillAcroForm(wrap(await fixture(mode)), edits)).rejects.toMatchObject({code:'E-CONFIG-01'})
    const locked = new Uint8Array(await readFile('../fixtures/pdf/F-010-encrypted-aes256.pdf'))
    await expect(fillAcroForm(wrap(locked), edits)).rejects.toMatchObject({code:'E-INPUT-02'})
  })
})
