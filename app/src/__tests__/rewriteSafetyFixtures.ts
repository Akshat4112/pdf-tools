import { PDFDocument,PDFHexString,PDFName,PDFString } from 'pdf-lib'
/** Valid indirect Length: the comment token endstream is still part of the content. */
export function indirectStreamLengthFixture(){
  const stream='BT /F1 14 Tf 10 100 Td (First) Tj ET\n% endstream\nBT /F1 14 Tf 10 60 Td (Second) Tj ET\n'
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length 6 0 R >>\nstream\n${stream}endstream`,String(stream.length)]
  let s='%PDF-1.4\n';const offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(s.length);s+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`}
  const x=s.length;s+=`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;return new TextEncoder().encode(s)
}
export async function explicitSignatureFixture(flags?:number,orphan=false){
  const doc=await PDFDocument.create(),page=doc.addPage(),sig=doc.context.register(doc.context.obj({Type:'Sig',Filter:'Adobe.PPKLite',SubFilter:'adbe.pkcs7.detached',ByteRange:[0,1,2,3],Contents:PDFHexString.of('3000')}))
  if(!orphan){const widget=doc.context.register(doc.context.obj({FT:'Sig',Type:'Annot',Subtype:'Widget',T:PDFString.of('synthetic'),Rect:[0,0,10,10],V:sig,P:page.ref}));page.node.set(PDFName.of('Annots'),doc.context.obj([widget]));doc.catalog.set(PDFName.of('AcroForm'),doc.context.obj({Fields:[widget],...(flags===undefined?{}:{SigFlags:flags})}))}
  return doc.save({useObjectStreams:false,updateFieldAppearances:false})
}
