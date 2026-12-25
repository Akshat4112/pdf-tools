import { PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startEditorExport } from '../tools/editorFlow'
import type { NativeShape } from '../editor/nativeMarks'
import { openDocument } from '../engines/pdfjs'
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'

async function source(annotated = false, userUnit = 1) {
  const d = await PDFDocument.create()
  const page = d.addPage([300,400])
  page.drawText('Selectable source', { x: 30, y: 380, size: 12 })
  const rotated = d.addPage([300,340])
  rotated.setCropBox(30,50,180,240)
  rotated.setRotation(degrees(90))
  rotated.node.set(PDFName.of('UserUnit'), PDFNumber.of(userUnit))
  rotated.drawText('Rotated source', { x: 60, y: 145, size: 12 })
  d.addPage([300,400]).drawText('Untouched control', { x: 20,y:150,size:12 })
  if (annotated) d.getForm().createTextField('existing').addToPage(page,{ x:30,y:20,width:40,height:30 })
  return d.save()
}
const objects: NativeShape[] = [
  { id: 'rect1', pageNumber: 1, kind: 'rectangle', rect: { x: 32,y:45,width:100,height:75 }, opacity: .55, strokeWidth: 6, color: '#1820a0', fillColor: '#90e1a0' },
  { id: 'circle1', pageNumber: 1, kind: 'ellipse', rect: { x: 170,y:140,width:80,height:95 }, opacity: .5, strokeWidth: 7, color: '#e02020' },
  { id: 'rect2', pageNumber: 2, kind: 'rectangle', rect: { x: 32,y:52,width:100,height:75 }, opacity: .55, strokeWidth: 6, color: '#1820a0', fillColor: '#90e1a0' },
  { id: 'circle2', pageNumber: 2, kind: 'ellipse', rect: { x: 130,y:145,width:35,height:60 }, opacity: .5, strokeWidth: 7, color: '#e02020' },
]

describe('native editor shapes', () => {
  it('creates only Square/Circle appearances for the explicit mode; geometry and default flattened output preserved', async () => {
    const bytes = await source()
    const before = bytes.slice()
    const request = { file: { displayName: 'shape.pdf', bytes }, objects, assets: [] }
    const native = startEditorExport({ ...request, markOutput: 'native-shapes' })
    const flat = startEditorExport(request)
    await Promise.all([native.completion, flat.completion])
    expect(native.error?.message).toBeUndefined()
    expect(flat.error?.message).toBeUndefined()
    expect(native.result?.verified).toBe(true)
    expect(flat.result?.verified).toBe(true)
    expect(bytes).toEqual(before)
    for (const [result, count] of [[native.result!, 2], [flat.result!, 0]] as const) {
      const pdf = await openDocument(result.bytes, { strict: true })
      try {
        expect(pdf.numPages).toBe(3)
        for (let n=1;n<=3;n++) {
          const page = await pdf.getPage(n) as unknown as PDFPageProxy
          const marks = await page.getAnnotations()
          expect(marks).toHaveLength(n===3 ? 0 : count)
          if (n<3 && count) expect(marks.map((m: {subtype: string; hasAppearance: boolean})=>[m.subtype,m.hasAppearance])).toEqual([['Square',true],['Circle',true]])
        }
      } finally { await pdf.destroy() }
    }
    const proof = process.env.PDF_EDITOR_NATIVE_PROOF_DIR
    if (proof) {
      await writeFile(join(proof,'original.pdf'),bytes)
      await writeFile(join(proof,'native.pdf'),native.result!.bytes)
      await writeFile(join(proof,'flat.pdf'),flat.result!.bytes)
    }
  })

  it('refuses mixed content, shapes clipped at the visible edge, unknown output and signed/annotated inputs', async () => {
    const bytes = await source()
    const signedIndicator = await PDFDocument.load(bytes)
    signedIndicator.catalog.set(PDFName.of('Perms'), signedIndicator.context.obj({}))
    const signedBytes = await signedIndicator.save()
    const request = { file: { displayName: 'shape.pdf', bytes }, assets: [], objects, markOutput: 'native-shapes' as const }
    for (const input of [
      { ...request, objects: [...objects, { id:'highlight',pageNumber:1,kind:'highlight' as const,rect:{x:10,y:15,width:30,height:30},opacity:.2,color:'#abcdef',strokeWidth:1 }] },
      { ...request, objects: [{ ...objects[0], rect: { x:0,y:0,width:40,height:50 } }] },
      { ...request, markOutput: 'unknown' as never },
      { ...request, file: { displayName: 'annotated.pdf', bytes: await source(true) } },
      { ...request, file: { displayName: 'nonstandard-units.pdf', bytes: await source(false,2) } },
      { ...request, file: { displayName: 'signature-indicator.pdf', bytes: signedBytes } },
    ]) {
      const job = startEditorExport(input)
      await job.completion
      expect(job.result).toBeUndefined()
      expect(job.error?.code).toBe('E-CONFIG-01')
    }
    const sign = startEditorExport(request, {}, 'sign-pdf')
    await sign.completion
    expect(sign.result).toBeUndefined()
    expect(sign.error?.code).toBe('E-CONFIG-01')
  })
})
