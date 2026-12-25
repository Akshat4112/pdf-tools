import { zlibSync } from 'fflate'
import { PDFDocument, PDFName, PDFString, StandardFonts, rgb } from 'pdf-lib'
import { chunk, concat } from '../../src/__tests__/imageFixtures'

/** Synthetic tiny scan; almost white, with a faint mark near a page edge. */
function scanPng(mark: boolean) {
  const width = 64, height = 64
  const header = new Uint8Array(13), view = new DataView(header.buffer)
  view.setUint32(0, width); view.setUint32(4, height); header[8] = 8; header[9] = 2
  const raw = new Uint8Array((1 + width * 3) * height)
  for (let y = 0; y < height; y++) {
    raw.fill(255, y * (1 + width * 3) + 1, (y + 1) * (1 + width * 3))
    if (mark && y > 4 && y < 15) raw.fill(245, y * (1 + width * 3) + 1, y * (1 + width * 3) + 4)
  }
  return concat(new Uint8Array([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array()))
}

export const BLANK_CANDIDATES = [2, 8, 11] as const
export const EXPECTED_RETAINED = [1, 3, 4, 5, 6, 7, 9, 10, 12] as const
export const sourceWidth = (page: number) => 300 + page

export async function makeBlankReviewFixture(withHiddenAnnotation = true): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let i = 1; i <= 12; i++) pdf.addPage([sourceWidth(i), 400])
  const page = (i: number) => pdf.getPage(i - 1)
  page(1).drawText('FIRST-VISIBLE', { font, x: 15, y: 200, size: 12 })
  page(3).drawText('FAINT-TEXT', { font, x: 15, y: 200, size: 10, color: rgb(0.995, 0.995, 0.995) })
  page(4).drawLine({ start: { x: 1, y: 2 }, end: { x: 290, y: 2 }, color: rgb(0.99, 0.99, 0.99), thickness: 0.5 })
  const scanned = await pdf.embedPng(scanPng(true))
  page(5).drawImage(scanned, { x: 0, y: 0, width: sourceWidth(5), height: 400 })
  page(6).drawRectangle({ x: 30, y: 30, width: 240, height: 220, color: rgb(0.7, 0.7, 0.7), opacity: 0.01 })
  if (withHiddenAnnotation) {
  const hiddenAnnotation = pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [0, 0, 20, 20], Contents: PDFString.of('Hidden note'), F: 2, P: page(7).ref }))
  page(7).node.addAnnot(hiddenAnnotation)
  } else {
    page(7).drawLine({start:{x:10,y:15},end:{x:30,y:15},color:rgb(0.995,0.995,0.995),thickness:0.5})
  }
  const whiteScan = await pdf.embedPng(scanPng(false))
  page(9).drawImage(whiteScan, { x: 0, y: 0, width: sourceWidth(9), height: 400 })
  page(10).node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.flateStream(' \n\t')))
  page(11).node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.stream(' \n\t')))
  // Preserve page-level data even when the preview appears empty.
  page(12).node.set(PDFName.of('PieceInfo'), pdf.context.obj({}))
  return pdf.save()
}
