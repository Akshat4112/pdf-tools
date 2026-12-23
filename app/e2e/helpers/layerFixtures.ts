import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, StandardFonts } from 'pdf-lib'

export type LayerFixtureKind = 'flat' | 'off-base' | 'indirect' | 'nested-order' | 'nested-mark' | 'usage' | 'radio' | 'locked' | 'alternate' | 'membership' | 'action' | 'signature' | 'unflagged-signature' | 'dangling' | 'conflict' | 'object-layer'
const N = PDFName.of
export async function makeLayerFixture(kind: LayerFixtureKind = 'flat') {
  const pdf = await PDFDocument.create(), { context } = pdf
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const red = context.register(context.obj({ Type: 'OCG', Name: PDFHexString.fromText('Red plan'), Intent: 'View' }))
  const blue = context.register(context.obj({ Type: 'OCG', Name: PDFHexString.fromText('Blauer Entwurf'), Intent: ['View'] }))
  const groupRefs = [red, blue]
  const defaults = context.obj({ BaseState: kind === 'off-base' ? 'OFF' : 'ON', ON: [red], OFF: [blue], Order: groupRefs, Name: PDFHexString.fromText('Default layers') })
  const properties = context.obj({ OCGs: groupRefs, D: kind === 'indirect' ? context.register(defaults) : defaults })
  pdf.catalog.set(N('OCProperties'), kind === 'indirect' ? context.register(properties) : properties)
  const redPaint = '1 0 0 rg 10 60 75 110 re f BT /F1 11 Tf 15 50 Td (RED-PRIVATE-LAYER) Tj ET'
  const bluePaint = '0 0 1 rg 115 60 75 110 re f BT /F1 10 Tf 120 50 Td (BLUE-LAYER) Tj ET'
  for (const [width, height] of [[200, 200], [220, 210]]) {
    const page = pdf.addPage([width, height])
    page.node.set(N('Resources'), context.obj({ Font: { F1: font.ref }, Properties: { Red: red, Blue: blue } }))
    const content = kind === 'nested-mark' ? `/OC /Red BDC ${redPaint} /OC /Blue BDC ${bluePaint} EMC EMC` : `/OC /Red BDC ${redPaint} EMC\n/OC /Blue BDC ${bluePaint} EMC`
    page.node.set(N('Contents'), context.register(context.flateStream(content)))
  }
  if (kind === 'nested-order') defaults.set(N('Order'), context.obj([red, [blue]]))
  if (kind === 'usage') context.lookup(red, PDFDict).set(N('Usage'), context.obj({ View: { ViewState: 'OFF' } }))
  if (kind === 'radio') defaults.set(N('RBGroups'), context.obj([[red, blue]]))
  if (kind === 'locked') defaults.set(N('Locked'), context.obj([red]))
  if (kind === 'alternate') properties.set(N('Configs'), context.obj([context.obj({ BaseState: 'OFF' })]))
  if (kind === 'membership') {
    const member = context.register(context.obj({ Type: 'OCMD', OCGs: groupRefs, P: 'AllOn' }))
    const page = pdf.getPage(0)
    page.node.set(N('Resources'), context.obj({ Font: { F1: font.ref }, Properties: { Red: member, Blue: blue } }))
  }
  if (kind === 'action') pdf.catalog.set(N('OpenAction'), context.obj({ S: 'SetOCGState', State: ['OFF', red] }))
  if (kind === 'unflagged-signature') context.register(context.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached', ByteRange: [0,1,2,3], Contents: PDFHexString.of('3000') }))
  if (kind === 'signature') pdf.catalog.set(N('Perms'), context.obj({ DocMDP: context.register(context.obj({ Type: 'Sig', ByteRange: [0, 10, 20, 10] })) }))
  if (kind === 'dangling') properties.set(N('OCGs'), context.obj([red, PDFRef.of(999, 0)]))
  if (kind === 'conflict') defaults.set(N('OFF'), context.obj([red, blue]))
  if (kind === 'object-layer') {
    const page = pdf.getPage(0), ann = context.register(context.obj({ Type:'Annot', Subtype:'Square', Rect:[5,5,20,20], OC:red }))
    page.node.set(N('Annots'), PDFArray.withContext(context)); page.node.addAnnot(ann)
  }
  return pdf.save({ updateFieldAppearances: false })
}

/** Valid layered PDF where an indirect Length and endstream inside a comment
 * must not allow the writer's truncated parser buffer to become the output. */
export function indirectLayerStreamFixture() {
  const stream='/OC /Red BDC BT /F1 14 Tf 10 100 Td (First) Tj ET EMC\n% endstream\n/OC /Red BDC BT /F1 14 Tf 10 60 Td (Second) Tj ET EMC\n'
  const objects=['<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [7 0 R] /D << /BaseState /ON /Order [7 0 R] >> >> >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> /Properties << /Red 7 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length 6 0 R >>\nstream\n${stream}endstream`,String(stream.length),'<< /Type /OCG /Name (Red plan) /Intent /View >>']
  let s='%PDF-1.5\n'; const offsets=[0]
  for(let i=0;i<objects.length;i++){offsets.push(s.length);s+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`}
  const x=s.length;s+=`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`
  return new TextEncoder().encode(s)
}
