const encode=(s:string)=>new TextEncoder().encode(s)
// Assemble real classic-xref PDFs without pdf-lib normalizing the source stream.
export function rewriteSafetyFixture(kind:'text'|'visual'|'sig'|'sigref'|'sigchain'|'form'|'valid-direct'|'valid-indirect') {
  const visual = kind==='visual'
  const form=kind==='form'
  const sig=kind==='sig'||kind==='sigref'||kind==='sigchain'
  const stream= 'BT /F1 14 Tf 20 180 Td (FIRST) Tj ET\n' + (kind==='valid-indirect' ? '% harmless comment\n' : '% endstream\n') +
    (visual ? '0 0 1 rg 20 30 80 80 re f\n' : 'BT /F1 14 Tf 20 140 Td (SECOND) Tj ET\n') + '% ' + 'x'.repeat(3500) + '\n'
  const content = sig ? 'BT /F1 14 Tf 20 180 Td (FIRST) Tj ET\n' : kind==='valid-indirect' ? stream.slice(0,-1) : stream
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R '+(form||sig?'/AcroForm 7 0 R':'')+' >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 220] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R '+(form?'/Annots [8 0 R]':'')+' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+(sig||kind==='valid-direct'?content.length:'6 0 R')+' >>\nstream\n'+content+(kind==='valid-indirect'?'\n':'')+'endstream', String(content.length),
    '<< /Fields [8 0 R] /DA (/F1 12 Tf 0 g) /DR << /Font << /F1 4 0 R >> >> >>',
    form?'<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (Original) /Rect [20 10 180 28] /P 3 0 R /F 4 /DA (/F1 12 Tf 0 g) >>':(kind==='sigref'||kind==='sigchain')?'<< /FT 9 0 R /T (signature) >>':'<< /FT /Sig /T (signature) >>',
    kind==='sigchain'?'10 0 R':'/Sig',
    '/Sig'
  ]
  let file='%PDF-1.4\n'; const offsets=[0]
  for(let i=0;i<objects.length;i++){ if(!form&&!sig&&i>5)break; offsets.push(file.length); file+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n'}
  const x=file.length; file+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+x+'\n%%EOF\n'
  return encode(file)
}
