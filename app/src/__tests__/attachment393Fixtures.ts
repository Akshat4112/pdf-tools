import { PDFDocument,PDFName,PDFString } from 'pdf-lib'
export const ATTACHMENT_TEXT=new TextEncoder().encode('Ordinary synthetic note: Grüße.\n')
export async function makeAttachment393Fixture(kind:'ordinary'|'portfolio'|'pages'='ordinary'){
 const doc=await PDFDocument.create()
 doc.addPage([180,240]);doc.addPage([180,240])
 if(kind!=='pages'){
  const ctx=doc.context
  const stream=ctx.register(ctx.stream(ATTACHMENT_TEXT,{Type:'EmbeddedFile',Subtype:PDFName.of('text/plain'),Params:{Size:ATTACHMENT_TEXT.length}}))
  const spec=ctx.register(ctx.obj({Type:'Filespec',F:PDFString.of('note.txt'),UF:PDFString.of('note.txt'),EF:{F:stream}}))
  const packed=ctx.register(ctx.flateStream(new TextEncoder().encode('Ordinary compressed note.\n'),{Type:'EmbeddedFile',Subtype:PDFName.of('text/plain'),Params:{Size:26}}))
  const packedSpec=ctx.register(ctx.obj({Type:'Filespec',F:PDFString.of('packed.txt'),UF:PDFString.of('packed.txt'),EF:{F:packed}}))
  doc.catalog.set(PDFName.of('Names'),ctx.obj({EmbeddedFiles:{Names:[PDFString.of('note.txt'),spec,PDFString.of('packed.txt'),packedSpec]}}))
  if(kind==='portfolio')doc.catalog.set(PDFName.of('Collection'),ctx.obj({Type:'Collection',View:'D'}))
 }
 return doc.save({useObjectStreams:false})
}
