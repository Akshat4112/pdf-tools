import { PDFDocument } from 'pdf-lib'

/** One real PDF annotation with a standalone, translated Form appearance. */
export function addSquareMarkup(pdf: PDFDocument, pageNumber: number) {
  const page = pdf.getPage(pageNumber), { context } = pdf
  const normal = context.register(context.flateStream('0.8 0.1 0.2 RG 3 w 2 2 26 16 re S\n', {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 30, 20], Matrix: [1, 0, 0, 1, 17, 8], Resources: {},
  }))
  const annotation = context.register(context.obj({
    Type: 'Annot', Subtype: 'Square', P: page.ref, Rect: [180, 95, 240, 135], F: 4, AP: { N: normal },
  }))
  page.node.addAnnot(annotation)
}
