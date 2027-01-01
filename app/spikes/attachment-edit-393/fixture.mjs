import {PDFDocument,PDFName,PDFString,StandardFonts,rgb} from 'pdf-lib'
export const encoder=new TextEncoder()
export const first=encoder.encode('Synthetic original evidence: line one.\n')
export const keep=encoder.encode('Synthetic retained evidence: Grüße.\n')
export const added=encoder.encode('Synthetic newly attached text.\n')
const N=PDFName.of
export async function make(kind='ordinary'){
 const doc=await PDFDocument.create()
 const fixed=new Date('2026-01-01T00:00:00Z')
 doc.setTitle('Synthetic attachment editing specimen');doc.setAuthor('PDF Tools research');doc.setCreationDate(fixed);doc.setModificationDate(fixed)
 const font=await doc.embedFont(StandardFonts.Helvetica)
 for(const [i,[w,h]] of [[180,240],[240,180]].entries()){
  const page=doc.addPage([w,h]);page.drawText('Synthetic page '+(i+1),{x:20,y:h-30,font,size:12})
  page.drawRectangle({x:20,y:20,width:50,height:25,color:rgb(.1,.3,.7)})
 }
 const ctx=doc.context
 if(kind!=='pages'){
  const pairs=[]
  for(const [name,bytes] of [['original.txt',first],['retained.txt',keep]]){
   const stream=ctx.register(ctx.stream(bytes,{Type:'EmbeddedFile',Subtype:N('text/plain'),Params:{Size:bytes.length}}))
   const spec=ctx.register(ctx.obj({Type:'Filespec',F:PDFString.of(name),UF:PDFString.of(name),EF:{F:stream}}))
   pairs.push(PDFString.of(name),spec)
  }
  doc.catalog.set(N('Names'),ctx.obj({EmbeddedFiles:{Names:pairs}}))
  if(kind==='portfolio')doc.catalog.set(N('Collection'),ctx.obj({Type:'Collection',View:'D'}))
 }
 return doc.save({useObjectStreams:false,addDefaultPage:false})
}
