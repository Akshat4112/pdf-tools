import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { EditorMark } from '../editor/marks'
import type { EditorContentObject } from '../editor/content'
import { openDocument } from '../engines/pdfjs'
import { EDITOR_MARK_MODE, startEditorExport } from '../tools/editorFlow'

export async function syntheticEditorOriginal(annotate = false) {
  const d = await PDFDocument.create()
  const page = d.addPage([270, 320])
  page.setCropBox(30, 50, 180, 240)
  page.setRotation(degrees(90))
  page.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
  page.drawText('Existing original text', { x: 45, y: 145, size: 12 })
  d.addPage([270, 320]).drawText('Untouched second page', { x: 45, y: 145, size: 12 })
  if (annotate) d.getForm().createTextField('existing').addToPage(page, { x: 60, y: 120, width: 70, height: 30 })
  return d.save()
}

describe('new PDF editor copy', () => {
  it('exports bundled-font colored wrapped text and JPG/PNG with the original geometry and bytes untouched', async () => {
    const bytes = await syntheticEditorOriginal()
    const before = bytes.slice()
    const objects: EditorContentObject[] = [
      { id: 'text', pageNumber: 1, kind: 'text', opacity: 1, text: 'René wraps with explicit color', fontSize: 20,
        color: '#143a7c', rect: { x: 32, y: 28, width: 118, height: 140 } },
      { id: 'png', pageNumber: 1, kind: 'image', opacity: 1, assetId: 'diagram', rect: { x: 190, y: 60, width: 140, height: 95 } },
      { id: 'jpg', pageNumber: 1, kind: 'image', opacity: 1, assetId: 'photo', rect: { x: 190, y: 210, width: 140, height: 110 } },
    ]
    const assets = [
      { id: 'diagram', bytes: await readFile('../fixtures/images/F-013-diagram.png') },
      { id: 'photo', bytes: await readFile('../fixtures/images/F-007-photo.jpg') },
    ]
    const job = startEditorExport({ file: { displayName: 'content.pdf', bytes }, objects, assets })
    await job.completion
    expect(job.error?.message).toBeUndefined()
    const result = job.result!
    expect(result).toMatchObject({ verified: true, name: 'content-edited.pdf', expectedPages: 2 })
    expect(bytes).toEqual(before)
    const parsed = await openDocument(result.bytes, { strict: true })
    try {
      expect(parsed.numPages).toBe(2)
      const page = await parsed.getPage(1) as unknown as PDFPageProxy
      const text = (await page.getTextContent()).items.map(item => 'str' in item ? item.str : '').join(' ')
      expect(text.replace(/\s+/g, ' ')).toContain('René wraps with explicit color')
      expect(text).toContain('Existing original text')
      expect((await (await parsed.getPage(2)).getTextContent()).items.some(item => 'str' in item && item.str === 'Untouched second page')).toBe(true)
      expect(page.rotate).toBe(90)
      expect(page.view).toEqual([30, 50, 210, 290])
    } finally { await parsed.destroy() }
    const proof = process.env.PDF_EDITOR_EXPORT_PROOF_DIR
    if (proof) {
      await writeFile(join(proof, 'editor-original.pdf'), bytes)
      await writeFile(join(proof, 'editor-content.pdf'), result.bytes)
    }
  })

  it('flattens five visible marks across rotations and preserves the original document', async () => {
    const source = await PDFDocument.create()
    const rotations = [0, 90, 180, 270] as const
    for (const rotation of rotations) {
      const page = source.addPage([180, 160])
      page.setCropBox(26, 34, 126, 100)
      page.setRotation(degrees(rotation))
      page.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
      page.drawText('Selectable source text', { x: 43, y: 62, size: 7 })
    }
    const original = await source.save()
    const before = original.slice()
    const objects: EditorMark[] = rotations.flatMap((_, i) => {
      const common = { pageNumber: i + 1, opacity: 1, strokeWidth: 3 }
      return [
        { ...common, id: `rect-${i}`, kind: 'rectangle', rect: { x: 22, y: 20, width: 44, height: 30 }, fillColor: '#e02020', color: '#301711' },
        { ...common, id: `ellipse-${i}`, kind: 'ellipse', rect: { x: 95, y: 21, width: 48, height: 33 }, fillColor: '#00bba8', color: '#103030' },
        { ...common, id: `arrow-${i}`, kind: 'arrow', rect: { x: 30, y: 71, width: 66, height: 20 }, color: '#2020e0', points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }] },
        { ...common, id: `freehand-${i}`, kind: 'freehand', rect: { x: 122, y: 68, width: 68, height: 32 }, color: '#aa11bb', points: [{ x: 0, y: 0.5 }, { x: 0.5, y: 0 }, { x: 1, y: 1 }] },
        { ...common, id: `highlight-${i}`, kind: 'highlight', rect: { x: 26, y: 115, width: 100, height: 38 }, color: '#ffff00', opacity: 0.25 },
      ] satisfies EditorMark[]
    })
    expect(EDITOR_MARK_MODE).toBe('flattened')
    const job = startEditorExport({ file: { displayName: 'marks.pdf', bytes: original }, objects, assets: [] })
    await job.completion
    expect(job.error?.message).toBeUndefined()
    const result = job.result!
    expect(result).toMatchObject({ verified: true, expectedPages: 4 })
    expect(original).toEqual(before)
    const parsed = await openDocument(result.bytes, { strict: true })
    try {
      expect(parsed.numPages).toBe(4)
      for (const [i, rotation] of rotations.entries()) {
        const page = await parsed.getPage(i+1) as unknown as PDFPageProxy
        expect(page.rotate).toBe(rotation)
        expect(page.view).toEqual([26, 34, 152, 134])
        expect(page.userUnit).toBe(2)
        expect(await page.getAnnotations()).toHaveLength(0)
        expect((await page.getTextContent()).items.some(item => 'str' in item && item.str === 'Selectable source text')).toBe(true)
      }
    } finally { await parsed.destroy() }
    const proof = process.env.PDF_EDITOR_EXPORT_PROOF_DIR
    if (proof) {
      await writeFile(join(proof, 'editor-marks-original.pdf'), original)
      await writeFile(join(proof, 'editor-marks.pdf'), result.bytes)
    }
  })

  it('refuses annotated sources without revealing a result', async () => {
    const bytes = await syntheticEditorOriginal(true)
    const job = startEditorExport({ file: { displayName: 'annotated.pdf', bytes }, assets: [], objects: [
      { id: 'text', kind: 'text', pageNumber: 1, opacity: 1, text: 'Test', fontSize: 20, color: '#143a7c',
        rect: { x: 25, y: 30, width: 140, height: 50 } },
    ] })
    await job.completion
    expect(job.error?.message).toMatch(/annotations or form controls/)
    expect(job.result).toBeUndefined()
  })
})
