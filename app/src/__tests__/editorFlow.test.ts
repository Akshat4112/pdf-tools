import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import type { EditorContentObject } from '../editor/content'
import { openDocument } from '../engines/pdfjs'
import { startEditorExport } from '../tools/editorFlow'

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
      const page = await parsed.getPage(1)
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
