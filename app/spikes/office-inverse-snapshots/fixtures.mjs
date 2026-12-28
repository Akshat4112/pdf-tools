import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

export const GRID = Object.freeze({ x: [48, 210, 372, 564], y: [48, 96, 144, 192], pageWidth: 612, pageHeight: 792 })
export const EXPECTED_ROWS = Object.freeze([
  ['Item', 'Qty', 'Literal'],
  ['North\nZone', '00123', '=SUM(1,2)'],
  ['South', '2026-12-28', '+42'],
])
const fixed = new Date('2026-01-01T00:00:00.000Z')
async function document(title) {
  const pdf = await PDFDocument.create()
  pdf.setTitle(title); pdf.setAuthor('PT-SP-006 synthetic probe')
  pdf.setCreationDate(fixed); pdf.setModificationDate(fixed)
  return [pdf, await pdf.embedFont(StandardFonts.Helvetica)]
}

export async function makeGridFixture(merged = false) {
  const [pdf, font] = await document(merged ? 'O-09 merged ruled grid' : 'O-09 reviewed ruled grid')
  const page = pdf.addPage([GRID.pageWidth, GRID.pageHeight])
  const draw = (text,x,y) => page.drawText(text,{x,y:GRID.pageHeight-y,font,size:12})
  for (const y of GRID.y) page.drawLine({start:{x:GRID.x[0],y:792-y},end:{x:GRID.x.at(-1),y:792-y},thickness:0.6})
  for (let i=0;i<GRID.x.length;i++) {
    const x=GRID.x[i],top=merged&&i===1?GRID.y[1]:GRID.y[0]
    page.drawLine({start:{x,y:792-top},end:{x,y:792-GRID.y.at(-1)},thickness:0.6})
  }
  for(const [r,row] of EXPECTED_ROWS.entries()) for(const [c,text] of row.entries()) {
    if(merged&&r===0&&c===0) draw('Merged heading crosses the first column boundary',58,66)
    else if(!(merged&&r===0&&c===1)) for(const [line,s] of text.split('\n').entries()) draw(s,GRID.x[c]+10,GRID.y[r]+18+line*14)
  }
  return pdf.save()
}

export async function makeMixedSlideFixture() {
  const [pdf,font]=await document('O-10 vector and text on two page geometries')
  for(const [i,[width,height]] of [[720,405],[612,792]].entries()) {
    const page=pdf.addPage([width,height])
    page.drawRectangle({x:36,y:height-168,width:width-72,height:96,color:rgb(0.1,0.35,0.65)})
    page.drawCircle({x:width/2,y:height/2,size:35,color:rgb(0.8,0.3,0.1)})
    page.drawText('Synthetic visual page '+(i+1),{x:48,y:height-120,font,size:18,color:rgb(1,1,1)})
    page.drawLine({start:{x:40,y:48},end:{x:width-40,y:48},color:rgb(0.2,0.5,0.3),thickness:3})
  }
  return pdf.save()
}
