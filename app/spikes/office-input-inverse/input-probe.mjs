import { unzipSync } from 'fflate'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { makeFixturePdf } from '../office-reflow/reflow.mjs'

const x = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = 'http://schemas.openxmlformats.org/package/2006/relationships'
const p = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const a = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const hashes = Object.freeze({
  'spreadsheet-basic':'5575e8433a58c8a413b7537e70e4ec018d9a68ff7f54fc41ea611507810d1d57',
  'spreadsheet-layout':'2f6245a69266a1c53e1c290900dc33ed5e020db89613c5e2c8e04a099ac952f8',
  'spreadsheet-chart':'f7aad2b41027a398a58d6cd0db278bfdf72541756add7d7710f405a1dbb4dd11',
  'presentation-basic':'927c118a58b390a3dee738cc81397e8bf127a4f58929bf7fd8d5dacaf99a8544',
  'presentation-complex':'a6b326eed45c2adc5bea7a1edca677964f6bafadc3f9c09d73a05d615d50b6fa',
})
export const sha256 = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
const fail = message => { throw Error(message) }
export async function assertFixture(bytes, allowed, max=256*1024) {
  if (!(bytes instanceof Uint8Array) || bytes.length===0 || bytes.length>max || !allowed.includes(await sha256(bytes))) fail('fixture refused')
}
const select = (el,ns,name) => Array.from(el.getElementsByTagNameNS(ns,name))
const one = (el,ns,name) => {const children=select(el,ns,name); if(children.length!==1) fail('unsupported structure');return children[0]}
function part(bytes,name) {
  const data = unzipSync(bytes,{filter: entry=>entry.name===name})[name]
  if (!data || data.length>16*1024) fail('unsupported fixture part')
  const xml=new DOMParser().parseFromString(new TextDecoder('utf-8',{fatal:true}).decode(data),'application/xml')
  if(xml.querySelector('parsererror') || xml.doctype) fail('unsupported fixture XML')
  return xml
}
const attr=(el,name)=>el.getAttribute(name)
const shapeNumber=(el,name)=>{const val=Number(attr(el,name));if(!Number.isSafeInteger(val)||val<0) fail('unsupported geometry');return val}

// Synthetic admission is hash-gated *before* ZIP extraction, not arbitrary archive parsing.
export async function spreadsheetProbe(bytes) {
  await assertFixture(bytes,[hashes['spreadsheet-basic'],hashes['spreadsheet-layout'],hashes['spreadsheet-chart']])
  const book=part(bytes,'xl/workbook.xml'),sheet=part(bytes,'xl/worksheets/sheet1.xml')
  const inspection={
    merges:select(sheet,x,'mergeCell').map(node=>attr(node,'ref')),
    hiddenRows:select(sheet,x,'row').filter(node=>attr(node,'hidden')==='1').map(node=>attr(node,'r')),
    printArea:select(book,x,'definedName').find(node=>attr(node,'name')==='_xlnm.Print_Area')?.textContent??null,
    drawings:select(sheet,x,'drawing').length,
    formulas:select(sheet,x,'f').length,
  }
  if(inspection.merges.length || inspection.hiddenRows.length || inspection.printArea || inspection.drawings || inspection.formulas) return {inspection,refusal:'unsupported spreadsheet layout'}
  const sb=one(book,x,'sheet'), relation=one(part(bytes,'xl/_rels/workbook.xml.rels'),rels,'Relationship')
  if(sb.getAttributeNS(r,'id')!==attr(relation,'Id')||attr(relation,'Target')!=='worksheets/sheet1.xml') fail('unsupported relationship')
  const cells=select(sheet,x,'c').map(cell=>{
    const address=attr(cell,'r'),kind=attr(cell,'t')
    if(kind==='inlineStr') return {address,kind:'string',value:one(cell,x,'t').textContent}
    if(kind===null || kind==='n') {const raw=one(cell,x,'v').textContent;if(!/^-?\d+(?:\.\d+)?$/.test(raw)) fail('unsupported numeric cell');return {address,kind:'number',value:raw}}
    fail('unsupported cell type')
  })
  if(cells.length!==2 || cells[0].address!=='A1' || cells[1].address!=='B1') fail('unsupported spreadsheet geometry')
  const pdf=await PDFDocument.create(), font=await pdf.embedFont(StandardFonts.Helvetica), page=pdf.addPage([612,792])
  // New one-row layout, NOT Excel print output. Preserve cell value/type in inspection.
  for(const [index,cell] of cells.entries()) page.drawText(cell.value,{x:48+index*180,y:744,font,size:12})
  return {inspection:{...inspection,sheet:attr(sb,'name'),cells},bytes:await pdf.save()}
}

export async function presentationProbe(bytes) {
  await assertFixture(bytes,[hashes['presentation-basic'],hashes['presentation-complex']])
  const deck=part(bytes,'ppt/presentation.xml'),slide=part(bytes,'ppt/slides/slide1.xml'),relationships=part(bytes,'ppt/_rels/presentation.xml.rels')
  const inspection={slides:select(deck,p,'sldId').length,groups:select(slide,p,'grpSp').length,graphicFrames:select(slide,p,'graphicFrame').length,
    pictures:select(slide,p,'pic').length,shapes:select(slide,p,'sp').length,notesMasters:select(relationships,rels,'Relationship').filter(node=>attr(node,'Type')===r+'/notesMaster').length}
  if(inspection.slides!==1 || inspection.groups || inspection.graphicFrames || inspection.pictures || inspection.shapes!==1 || inspection.notesMasters) return {inspection,refusal:'unsupported presentation objects'}
  const id=one(deck,p,'sldId'),relation=one(relationships,rels,'Relationship')
  if(id.getAttributeNS(r,'id')!==attr(relation,'Id')||attr(relation,'Target')!=='slides/slide1.xml') fail('unsupported relationship')
  const size=one(deck,p,'sldSz'),shape=one(slide,p,'sp'),transform=one(shape,a,'xfrm'),off=one(transform,a,'off'),ext=one(transform,a,'ext')
  const point=emu=>emu/12700
  const width=point(shapeNumber(size,'cx')),height=point(shapeNumber(size,'cy'))
  const box={x:point(shapeNumber(off,'x')),y:point(shapeNumber(off,'y')),width:point(shapeNumber(ext,'cx')),height:point(shapeNumber(ext,'cy'))}
  if(width<=0 || height<=0 || box.width<=24 || box.height<=24 || box.x+box.width>width || box.y+box.height>height) fail('unsupported geometry')
  const text=one(shape,a,'t').textContent
  if(!text.trim() || text.length>200) fail('unsupported shape text')
  const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica),page=pdf.addPage([width,height])
  if(font.widthOfTextAtSize(text,12)>box.width-16) fail('unsupported text geometry')
  // Retain page/shape size and text, but deliberately no theme, color, exact
  // text style, clipping, master, chart, notes, etc. New text presentation.
  page.drawText(text,{x:box.x+8,y:height-box.y-18,font,size:12})
  return {inspection:{...inspection,width,height,box,text},bytes:await pdf.save()}
}

export { makeFixturePdf as documentProbe }
