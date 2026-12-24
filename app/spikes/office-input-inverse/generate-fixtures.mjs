import { PDFDocument } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { writeFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { OVERLAY_FONT_BASE64 } from '../../src/assets/overlayFont.ts'

const output = fileURLToPath(new URL('../../../fixtures/office/', import.meta.url))
await mkdir(output,{recursive:true})
const fixedTime = new Date('2026-01-01T00:00:00Z')
for (const multicolumn of [false, true]) {
  const pdf = await PDFDocument.create()
  pdf.setTitle(multicolumn ? 'Synthetic interleaved two columns' : 'Synthetic embedded font')
  pdf.setAuthor('PT-SP-006')
  pdf.setCreationDate(fixedTime); pdf.setModificationDate(fixedTime)
  pdf.registerFontkit(fontkit)
  const font = await pdf.embedFont(Buffer.from(OVERLAY_FONT_BASE64,'base64'), { subset: true })
  const page = pdf.addPage([612,792])
  const draw = (text,x,y) => page.drawText(text,{x,y,font,size:12})
  if (multicolumn) {
    // Stream order deliberately interleaves the two visible reading columns.
    draw('LEFT first',48,744); draw('RIGHT first',330,744)
    draw('LEFT second',48,720); draw('RIGHT second',330,720)
  } else {
    draw('Grüße aus Köln & Straße',48,744)
    draw('Synthetic embedded Latin font',48,718)
  }
  await writeFile(output + (multicolumn ? 'O-08-two-columns.pdf' : 'O-08-embedded-font.pdf'),await pdf.save())
}
