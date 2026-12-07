import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PDFDocument, PDFName, PDFNumber, degrees, rgb } from 'pdf-lib'
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { compileEditorMark, markPathData, paintEditorMark, MAX_EDITOR_PATH_POINTS, type EditorMark } from '../editor/marks'
import { openDocument } from '../engines/pdfjs'

const view = [26, 34, 152, 134] as const
const mark = { id: 'm', pageNumber: 1, opacity: 1, color: '#231199', strokeWidth: 3 } as const
const rect = { x: 10, y: 12, width: 40, height: 30 }

const syntheticMarks: readonly EditorMark[] = [
  { ...mark, kind: 'rectangle', rect: { x: 22, y: 20, width: 44, height: 30 }, fillColor: '#e02020', color: '#301711' },
  { ...mark, kind: 'ellipse', rect: { x: 95, y: 21, width: 48, height: 33 }, fillColor: '#00bba8', color: '#103030' },
  { ...mark, kind: 'arrow', rect: { x: 30, y: 71, width: 66, height: 20 }, color: '#2020e0', points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }] },
  { ...mark, kind: 'freehand', rect: { x: 122, y: 68, width: 68, height: 32 }, color: '#aa11bb', points: [{ x: 0, y: 0.5 }, { x: 0.5, y: 0 }, { x: 1, y: 1 }] },
  { ...mark, kind: 'highlight', rect: { x: 26, y: 115, width: 100, height: 38 }, color: '#ffff00', opacity: 0.25 },
]

describe('page-local editor mark paint', () => {
  it('uses the same absolute rounded-stroke path and fill-only highlight in preview and PDF', () => {
    const r = compileEditorMark({ ...mark, kind: 'rectangle', rect, fillColor: '#aa0000' })
    expect(markPathData(r)).toBe('M10 12 L50 12 L50 42 L10 42 Z')
    expect(r).toMatchObject({ fill: '#aa0000', stroke: '#231199', strokeWidth: 3, lineCap: 'round', lineJoin: 'round' })
    const ellipse = compileEditorMark({ ...mark, kind: 'ellipse', rect })
    expect(ellipse.commands.map(command => command.op)).toEqual(['M', 'C', 'C', 'C', 'C', 'Z'])
    const highlight = compileEditorMark({ ...mark, kind: 'highlight', rect, opacity: 0.3 })
    expect(highlight).toMatchObject({ fill: '#231199', stroke: null, strokeWidth: 0, opacity: 0.3 })
    expect(markPathData(highlight)).toBe(markPathData(r))
  })

  it('maps normalized points in the object rect and scales arrowhead to the physical length', () => {
    const arrow = compileEditorMark({ ...mark, kind: 'arrow', rect, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }] })
    expect(markPathData(arrow)).toBe('M10 27 L50 27 M41 31.5 L50 27 L41 22.5')
    const freehand = compileEditorMark({ ...mark, kind: 'freehand', rect, points: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0.25, y: 0.5 }, { x: 1, y: 1 }] })
    expect(markPathData(freehand)).toBe('M10 12 L20 27 L50 42')
  })

  it('rejects invalid bounds, colors, opacity, widths, path limits, and degenerate points before painting', () => {
    const arrow: EditorMark = { ...mark, kind: 'arrow', rect, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }] }
    const candidates: EditorMark[] = [
      { ...arrow, color: 'url(file)' }, { ...arrow, opacity: 0 }, { ...arrow, strokeWidth: Number.NaN },
      { ...arrow, strokeWidth: 72.1 }, { ...arrow, rect: { ...rect, x: -1 } },
      { ...arrow, points: [{ x: 0, y: 0.5 }, { x: 0, y: 0.5 }] }, { ...arrow, points: [{ x: -0.5, y: 0 }, { x: 1, y: 1 }] },
      { ...arrow, kind: 'freehand', points: Array.from({ length: MAX_EDITOR_PATH_POINTS + 1 }, (_, index) => ({ x: index % 2, y: 1 })) },
    ]
    for (const candidate of candidates) expect(() => compileEditorMark(candidate)).toThrow('valid bounds')
  })

  it('exports all five marks on four rotated and offset visible pages without creating /Annot marks', async () => {
    const source = await PDFDocument.create()
    const rotations = [0, 90, 180, 270] as const
    for (const rotation of rotations) {
      const page = source.addPage([180, 160])
      page.setCropBox(26, 34, 126, 100)
      page.setRotation(degrees(rotation))
      page.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
      page.drawText('Selectable source text', { x: 43, y: 62, size: 7 })
      page.drawRectangle({ x: 45, y: 61, width: 4, height: 4, color: rgb(0, 0, 0) })
    }
    const original = await source.save()
    const doc = await PDFDocument.load(original.slice())
    for (const [index, rotation] of rotations.entries()) {
      const page = doc.getPage(index), geometry = { view, rotation, userUnit: 2 }
      expect(() => paintEditorMark(page, geometry, { ...syntheticMarks[0], rect: { x: 240, y: 20, width: 12.01, height: 10 } })).toThrow('valid bounds')
      for (const [order, object] of syntheticMarks.entries()) paintEditorMark(page, geometry, { ...object, pageNumber: index + 1, id: `m-${order}` })
    }
    const bytes = await doc.save()
    const reopened = await openDocument(bytes, { strict: true, quiet: true })
    try {
      expect(reopened.numPages).toBe(4)
      for (const [index, rotation] of rotations.entries()) {
        const page = await reopened.getPage(index + 1) as unknown as PDFPageProxy
        try {
          expect(page.view).toEqual(view)
          expect(page.rotate).toBe(rotation)
          expect(await page.getAnnotations()).toHaveLength(0)
          expect((await page.getTextContent()).items.some(item => 'str' in item && item.str === 'Selectable source text')).toBe(true)
          const operatorList = await page.getOperatorList()
          expect(operatorList.fnArray.length).toBeGreaterThan(30)
        } finally { page.cleanup() }
      }
    } finally { await reopened.destroy() }

    // Only generate synthetic artifacts when running an explicit independent-reader check.
    const evidence = process.env.PDF_TOOLS_EDITOR_MARKS_EVIDENCE
    if (evidence) {
      await writeFile(join(evidence, 'source.pdf'), original)
      await writeFile(join(evidence, 'marks.pdf'), bytes)
      const paths = syntheticMarks.map(mark => {
        const plan = compileEditorMark(mark)
        return `<path d="${markPathData(plan)}" fill="${plan.fill ?? 'none'}" stroke="${plan.stroke ?? 'none'}" stroke-width="${plan.strokeWidth}" fill-opacity="${plan.opacity}" stroke-opacity="${plan.opacity}" stroke-linecap="round" stroke-linejoin="round"/>`
      })
      await writeFile(join(evidence, 'preview.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="252" height="200" viewBox="0 0 252 200"><rect width="252" height="200" fill="#ffffff"/><rect x="38" y="138" width="8" height="8" fill="#000000"/>${paths.join('')}</svg>`)
    }
  })
})
