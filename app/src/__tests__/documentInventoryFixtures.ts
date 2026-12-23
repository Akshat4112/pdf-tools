import { readFile } from 'node:fs/promises'
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib'
import { png } from './imageFixtures'

export const PRIVATE_SENTINELS=['PRIVATE_PAGE_TEXT','PRIVATE_ANNOTATION','PRIVATE_URL','PRIVATE_LAYER','PRIVATE_ATTACHMENT','PRIVATE_RESOURCE','PRIVATE_SOURCE_FILENAME','PRIVATE_TITLE']
export async function makeInventoryFixture(){
  const pdf=await PDFDocument.create();pdf.registerFontkit(fontkit)
  const base=await pdf.embedFont(StandardFonts.Helvetica),embedded=await pdf.embedFont(await readFile('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf'),{subset:true})
  const jpeg=await pdf.embedJpg(await readFile('e2e/images-engine/corners.jpg')),alpha=await pdf.embedPng(png(16,12,undefined,true))
  const first=pdf.addPage([300,400]),second=pdf.addPage([300,400])
  first.drawText(PRIVATE_SENTINELS[0],{font:base,x:10,y:30});first.drawText('Embedded font',{font:embedded,x:10,y:60});first.drawImage(jpeg,{x:10,y:100,width:80,height:40});first.drawImage(jpeg,{x:20,y:160,width:60,height:30})
  second.drawText('Shared font',{font:base,x:10,y:30});second.drawImage(alpha,{x:10,y:90,width:32,height:24})
  const layer=pdf.context.register(pdf.context.obj({Type:'OCG',Name:PDFString.of(PRIVATE_SENTINELS[3])}))
  pdf.catalog.set(PDFName.of('OCProperties'),pdf.context.obj({OCGs:[layer],D:{Name:PDFString.of('Secret configuration'),Order:[layer],ON:[layer]}}))
  first.node.Resources()!.set(PDFName.of('Properties'),pdf.context.obj({PRIVATE_RESOURCE:layer}))
  const annot=pdf.context.register(pdf.context.obj({Type:'Annot',Subtype:'Link',Rect:[10,20,50,40],Contents:PDFString.of(PRIVATE_SENTINELS[1]),A:{S:'URI',URI:PDFString.of(`https://example.invalid/${PRIVATE_SENTINELS[2]}`)},OC:layer}))
  first.node.addAnnot(annot)
  const note=pdf.context.register(pdf.context.obj({Type:'Annot',Subtype:'Text',Rect:[60,30,80,50],Contents:PDFString.of(PRIVATE_SENTINELS[1])}));second.node.addAnnot(note)
  await pdf.attach(new TextEncoder().encode(PRIVATE_SENTINELS[4]),`${PRIVATE_SENTINELS[4]}.txt`,{mimeType:'text/plain'})
  pdf.setTitle(PRIVATE_SENTINELS[7])
  const form=await pdf.embedPage(first);const third=pdf.addPage([400,500]);third.drawPage(form)
  return pdf.save()
}
