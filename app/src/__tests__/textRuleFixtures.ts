import {PDFDocument,StandardFonts,degrees} from 'pdf-lib'
export async function makeTextRuleFixture(pages:readonly (readonly string[])[]){
  const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica)
  for(const [index,lines] of pages.entries()){
    const page=doc.addPage([300+index*10,240]);page.setCropBox(12,10,270+index*10,220);page.setRotation(degrees([0,90,180,270][index%4]))
    for(const [line,text] of lines.entries())page.drawText(text,{x:40,y:180-line*24,size:12,font})
  }
  return doc.save()
}
export const textRuleSplitLines=[['Invoice: alpha','First synthetic page'],['Selectable continuation'],['Invoice: beta','Third synthetic page'],['Invoice: Alpha','Fourth synthetic page']] as const
