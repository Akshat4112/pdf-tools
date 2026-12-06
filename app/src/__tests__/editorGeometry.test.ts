import { describe, expect, it } from 'vitest'
import { degrees, PDFDocument, PDFName, PDFNumber } from 'pdf-lib'
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument } from '../engines/pdfjs'
import {
  pagePointToPdf, pagePointToViewport, pageRectToPdf, pageRectToViewport, pageSize,
  pdfPointToPage, pdfRectToPage, viewportPointToPage, viewportRectToPage, viewportSize,
  type PageGeometry,
} from '../editor/geometry'

const offsetPage: PageGeometry = { view: [30, 50, 210, 290], rotation: 90, userUnit: 2 }

describe('PDF editor page geometry', () => {
  it('maps physical points and lower-left PDF values for an offset CropBox', () => {
    const rect = { x: 80, y: 380, width: 160, height: 40 }
    expect(pageSize(offsetPage)).toEqual({ width: 360, height: 480 })
    expect(pageRectToPdf(offsetPage, rect)).toEqual({ x: 70, y: 80, width: 80, height: 20 })
    expect(pdfRectToPage(offsetPage, { x: 70, y: 80, width: 80, height: 20 })).toEqual(rect)
    expect(pagePointToPdf(offsetPage, rect)).toEqual({ x: 70, y: 100 })
    expect(pdfPointToPage(offsetPage, { x: 70, y: 100 })).toEqual({ x: 80, y: 380 })
  })

  it('keeps content and selection aligned with the actual PDF.js viewport at every rotation', async () => {
    const input = await PDFDocument.create()
    for (const rotation of [0, 90, 180, 270]) {
      const page = input.addPage([270, 320])
      page.setMediaBox(-20, -40, 270, 360)
      page.setCropBox(30, 50, 180, 240)
      page.setRotation(degrees(rotation))
      page.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
    }
    const reader = await openDocument(await input.save(), { strict: true, quiet: true })
    try {
      for (let i = 1; i <= 4; i++) {
        const page = await reader.getPage(i) as unknown as PDFPageProxy
        try {
          const geometry: PageGeometry = { view: [page.view[0], page.view[1], page.view[2], page.view[3]], rotation: page.rotate, userUnit: page.userUnit }
          expect(geometry.view).toEqual([30, 50, 210, 290])
          const point = { x: 72, y: 310 }, rect = { x: 80, y: 380, width: 160, height: 40 }
          const pdf = pagePointToPdf(geometry, point)
          for (const scale of [0.75, 1, 2]) {
            const offset = { x: 8, y: -3 }
            const viewport = { scale, offset }
            const actual = page.getViewport({ scale, offsetX: offset.x, offsetY: offset.y })
            const [x, y] = actual.convertToViewportPoint(pdf.x, pdf.y)
            expect(pagePointToViewport(geometry, point, viewport)).toEqual({ x, y })
            expect(viewportSize(geometry, viewport)).toEqual({ width: actual.width, height: actual.height })
            expect(viewportPointToPage(geometry, { x, y }, viewport)).toEqual(point)
            const a = pageRectToViewport(geometry, rect, viewport)
            expect(viewportRectToPage(geometry, a, viewport)).toEqual(rect)
            if (i === 2 && scale === 0.75) expect(a).toEqual({ x: 53, y: 57, width: 30, height: 120 })
          }
        } finally { page.cleanup() }
      }
    } finally { await reader.destroy() }
  })

  it('matches the effective visible box for a CropBox that extends beyond the MediaBox', async () => {
    const input = await PDFDocument.create()
    const page = input.addPage()
    page.setMediaBox(-20, -30, 160, 140)
    page.setCropBox(-30, 20, 200, 200)
    const reader = await openDocument(await input.save(), { strict: true, quiet: true })
    try {
      const loaded = await reader.getPage(1) as unknown as PDFPageProxy
      try {
        expect(loaded.view).toEqual([-20, 20, 140, 110])
        const geometry: PageGeometry = { view: [loaded.view[0], loaded.view[1], loaded.view[2], loaded.view[3]], rotation: loaded.rotate, userUnit: loaded.userUnit }
        expect(pagePointToPdf(geometry, { x: 0, y: 0 })).toEqual({ x: -20, y: 110 })
        expect(pageRectToPdf(geometry, { x: 25, y: 10, width: 50, height: 25 })).toEqual({ x: 5, y: 75, width: 50, height: 25 })
      } finally { loaded.cleanup() }
    } finally { await reader.destroy() }
  })

  it('normalizes quarter turns and rejects invalid geometry, scale, points, and degenerate rectangles', () => {
    expect(pagePointToViewport({ ...offsetPage, rotation: -270 }, { x: 80, y: 380 }, { scale: 0.75 })).toEqual({ x: 75, y: 60 })
    expect(() => pageSize({ ...offsetPage, rotation: 45 })).toThrow(RangeError)
    expect(() => pageSize({ ...offsetPage, userUnit: 0 })).toThrow(RangeError)
    expect(() => pageSize({ ...offsetPage, view: [0, 0, 0, 100] })).toThrow(RangeError)
    expect(() => viewportSize(offsetPage, { scale: Infinity })).toThrow(RangeError)
    expect(() => pagePointToPdf(offsetPage, { x: NaN, y: 0 })).toThrow(RangeError)
    expect(() => pageRectToViewport(offsetPage, { x: 0, y: 0, width: 0, height: 30 }, { scale: 1 })).toThrow(RangeError)
  })
})
