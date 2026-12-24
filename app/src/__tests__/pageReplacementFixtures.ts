import * as lib from 'pdf-lib'
const N=lib.PDFName.of
function draw(page: lib.PDFPage, font: lib.PDFFont, label: string, tint: lib.RGB) {
  page.drawRectangle({ x: 25, y: 30, width: 65, height: 45, color: tint })
  page.drawRectangle({ x: 95, y: 80, width: 15, height: 30, color: lib.rgb(0, 0, 1) })
  page.drawText(label, { x: 28, y: 110, size: 12, font })
}
function addLink(doc: lib.PDFDocument, from: lib.PDFPage, to: lib.PDFPage) {
  const link = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', P: from.ref, Rect: [25, 30, 90, 75], Border: [0, 0, 0], Dest: [to.ref, N('Fit')] }))
  from.node.set(N('Annots'), doc.context.obj([link]))
}
export async function targetFixture(kind: 'ordinary' | 'coordinate' | 'replaced-link' | 'outline-parent' | 'outline-prev' | 'outline-first-prev' | 'outline-last' | 'outline-unpaired-child' | 'outline-root-count' | 'outline-child-count' | 'outline-collapsed' = 'ordinary') {
  const doc = await lib.PDFDocument.create({ updateMetadata: false }), font = await doc.embedFont(lib.StandardFonts.Helvetica)
  const pages = Array.from({ length: 4 }, (_, i) => { const p = doc.addPage([250 + i * 10, 300]); p.setRotation(lib.degrees(0)); draw(p, font, `Target original ${i + 1}`, lib.rgb(0, .4, 0)); return p })
  // Target slots inherit a crop rectangle: replaced slots must override it.
  doc.catalog.Pages().set(N('CropBox'),doc.context.obj([0,0,240,290]))
  doc.catalog.set(N('PageLabels'), doc.context.obj({ Nums: [0, { S: 'r' }, 2, { S: 'D', P: lib.PDFString.of('Appendix-'), St: 7 }] }))
  const root = doc.context.obj({ Type: 'Outlines', Count: 3 }), rootRef = doc.context.register(root)
  const first = doc.context.obj({ Parent: rootRef, Title: lib.PDFHexString.fromText('Section one'), Dest: [pages[1].ref, N('Fit')], Count: 1 }), firstRef = doc.context.register(first)
  const child = doc.context.obj({ Parent: firstRef, Title: lib.PDFHexString.fromText('Nested destination'), Dest: kind === 'coordinate' ? [pages[3].ref, N('XYZ'), 10, 20, null] : [pages[3].ref, N('Fit')] }), childRef = doc.context.register(child)
  const sibling = doc.context.obj({ Parent: rootRef, Title: lib.PDFHexString.fromText('Unchanged destination'), Dest: [pages[2].ref, N('Fit')], Prev: firstRef }), siblingRef = doc.context.register(sibling)
  first.set(N('First'), childRef); first.set(N('Last'), childRef); first.set(N('Next'), siblingRef)
  root.set(N('First'), firstRef); root.set(N('Last'), siblingRef); doc.catalog.set(N('Outlines'), rootRef)
  // Fixed project-owned outline consistency cases; no document payload changes.
  if(kind==='outline-parent')child.set(N('Parent'),rootRef)
  if(kind==='outline-prev')sibling.delete(N('Prev'))
  if(kind==='outline-first-prev')first.set(N('Prev'),siblingRef)
  if(kind==='outline-last')root.set(N('Last'),firstRef)
  if(kind==='outline-unpaired-child')first.delete(N('Last'))
  if(kind==='outline-root-count')root.set(N('Count'),lib.PDFNumber.of(2))
  if(kind==='outline-child-count')first.set(N('Count'),lib.PDFNumber.of(2))
  if(kind==='outline-collapsed'){first.set(N('Count'),lib.PDFNumber.of(-1));root.set(N('Count'),lib.PDFNumber.of(2))}
  addLink(doc, pages[kind === 'replaced-link' ? 1 : 0], pages[3]); addLink(doc, pages[2], pages[1])
  return doc.save()
}
export async function donorFixture(withLink = false) {
  const doc = await lib.PDFDocument.create({ updateMetadata: false }), font = await doc.embedFont(lib.StandardFonts.TimesRoman)
  const first = doc.addPage([180, 260]); first.setCropBox(10, 15, 160, 240); first.setRotation(lib.degrees(90)); draw(first, font, 'Donor alpha', lib.rgb(1, 0, 0))
  const second = doc.addPage([340, 170]); draw(second, font, 'Donor beta', lib.rgb(.9, .45, 0))
  // Inherited rotation; missing CropBox must become explicit donor MediaBox,
  // rather than accidentally inheriting target geometry at the existing slot.
  doc.catalog.Pages().set(N('Rotate'), lib.PDFNumber.of(270)); second.node.delete(N('Rotate'))
  if (withLink) addLink(doc, second, first)
  return doc.save()
}
