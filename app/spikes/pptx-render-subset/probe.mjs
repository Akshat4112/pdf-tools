import { unzipSync } from 'fflate'
import { renderSlidePlan } from './render.mjs'

const p='http://schemas.openxmlformats.org/presentationml/2006/main'
const a='http://schemas.openxmlformats.org/drawingml/2006/main'
const r='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rel='http://schemas.openxmlformats.org/package/2006/relationships'
const HASHES=new Set([
  'dc4221c4a15c09b84109cbbe5c61a227d631c6e5a13a52c4e0395f6ac623de1e',
  '8058e27f6da2b776696f8c7bb22dea72dab1c83a9e22caad770c1ffd1860e33b',
  '27ebb9d6d1f5313c29cd355bcf4c567ffb25cabbc26648818e1541ca9f94589e',
])
const fail=message=>{throw Error(message)}
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
const kids=(el,ns,name)=>Array.from(el.children).filter(node=>node.namespaceURI===ns&&node.localName===name)
const one=(el,ns,name)=>{const nodes=kids(el,ns,name);if(nodes.length!==1)fail('unsupported fixture structure');return nodes[0]}
const only=(el,ns,names)=>{if(Array.from(el.children).some(node=>node.namespaceURI!==ns||!names.includes(node.localName)))fail('unsupported slide construct')}
const attr=(el,name)=>el.getAttribute(name)
function integer(el,name){
  const value=attr(el,name)
  if(value===null||!/^[0-9]+$/u.test(value)||!Number.isSafeInteger(Number(value)))fail('unsupported geometry')
  return Number(value)
}
function xml(parts,name){
  const bytes=parts[name]
  if(!bytes||!bytes.length||bytes.length>32*1024)fail('fixture XML part refused')
  const parsed=new DOMParser().parseFromString(new TextDecoder('utf-8',{fatal:true}).decode(bytes),'application/xml')
  if(parsed.doctype||parsed.querySelector('parsererror'))fail('fixture XML refused')
  return parsed.documentElement
}
function relationships(parts,name){
  const root=xml(parts,name)
  only(root,rel,['Relationship'])
  const map=new Map()
  for(const node of kids(root,rel,'Relationship')){
    const id=attr(node,'Id')
    if(!id||map.has(id)||node.hasAttribute('TargetMode'))fail('unsupported slide relationship')
    map.set(id,{type:attr(node,'Type'),target:attr(node,'Target')})
  }
  return map
}
function fill(el){
  const solid=one(el,a,'solidFill')
  only(solid,a,['srgbClr'])
  const value=attr(one(solid,a,'srgbClr'),'val')
  if(!value||!/^[0-9A-F]{6}$/u.test(value))fail('unsupported color')
  return [0,2,4].map(i=>Number.parseInt(value.slice(i,i+2),16))
}
function geometry(props,width,height){
  const transform=one(props,a,'xfrm')
  if((attr(transform,'rot')??'0')!=='0'||transform.hasAttribute('flipH')||transform.hasAttribute('flipV'))fail('unsupported rotation or flip')
  only(transform,a,['off','ext'])
  const off=one(transform,a,'off'),ext=one(transform,a,'ext')
  const box={x:integer(off,'x')/12700,y:integer(off,'y')/12700,w:integer(ext,'cx')/12700,h:integer(ext,'cy')/12700}
  if(box.w<=0||box.h<=0||box.x+box.w>width||box.y+box.h>height)fail('unsupported geometry')
  const geom=one(props,a,'prstGeom')
  if(attr(geom,'prst')!=='rect'||one(geom,a,'avLst').children.length)fail('unsupported shape geometry')
  return box
}
function noOutline(props){
  const line=one(props,a,'ln')
  only(line,a,['noFill']);one(line,a,'noFill')
}
function shapePlan(node,box,props){
  only(node,p,['nvSpPr','spPr','txBody'])
  const nonvisual=one(one(node,p,'nvSpPr'),p,'cNvSpPr')
  const tx=one(node,p,'txBody')
  if(attr(nonvisual,'txBox')!=='1'){
    only(props,a,['xfrm','prstGeom','solidFill','ln'])
    noOutline(props)
    if(tx.getElementsByTagNameNS(a,'t').length)fail('unsupported shape text')
    return {kind:'rect',...box,color:fill(props)}
  }
  only(props,a,['xfrm','prstGeom','noFill','ln'])
  one(props,a,'noFill');noOutline(props)
  only(tx,a,['bodyPr','lstStyle','p'])
  if(one(tx,a,'lstStyle').children.length)fail('unsupported text list')
  const body=one(tx,a,'bodyPr')
  if(attr(body,'wrap')!=='none'||attr(body,'anchor')!=='t'||['lIns','rIns','tIns','bIns'].some(k=>attr(body,k)!=='0'))fail('unsupported text box layout')
  only(body,a,['noAutofit']);one(body,a,'noAutofit')
  const paragraph=one(tx,a,'p')
  only(paragraph,a,['pPr','r'])
  if(attr(one(paragraph,a,'pPr'),'algn')!=='l')fail('unsupported paragraph alignment')
  const run=one(paragraph,a,'r')
  only(run,a,['rPr','t'])
  const style=one(run,a,'rPr')
  only(style,a,['solidFill','latin'])
  if(attr(one(style,a,'latin'),'typeface')!=='Arial')fail('unsupported font')
  if(attr(style,'b')!=='0'||attr(style,'i')!=='0')fail('unsupported font style')
  const text=one(run,a,'t').textContent,size=integer(style,'sz')/100
  if(!/^[A-Za-z ]{1,80}$/u.test(text)||size!==24)fail('unsupported text run')
  return {kind:'text',...box,text,size,color:fill(style),sourceFont:'Arial',pdfFont:'Helvetica'}
}
function picturePlan(node,box,props,links,parts){
  only(node,p,['nvPicPr','blipFill','spPr'])
  only(props,a,['xfrm','prstGeom'])
  const blipFill=one(node,p,'blipFill')
  only(blipFill,a,['blip','stretch'])
  const stretch=one(blipFill,a,'stretch')
  only(stretch,a,['fillRect']);one(stretch,a,'fillRect')
  const blip=one(blipFill,a,'blip')
  if(blip.children.length||blip.hasAttributeNS(r,'link'))fail('unsupported picture effects or link')
  const link=links.get(blip.getAttributeNS(r,'embed'))
  if(!link||link.type!==r+'/image'||link.target!=='../media/image1.png')fail('unsupported picture relationship')
  const png=parts['ppt/media/image1.png']
  if(!png||png.length<24||png.length>4096||![137,80,78,71,13,10,26,10].every((v,i)=>png[i]===v))fail('unsupported fixture image')
  const hdr=new DataView(png.buffer,png.byteOffset,png.byteLength)
  if(hdr.getUint32(16)!==32||hdr.getUint32(20)!==16||box.w!==2*box.h)fail('unsupported picture geometry')
  return {kind:'image',...box,png}
}
export async function parseKnownSlides(bytes){
  // Known-byte admission precedes decompression. No arbitrary Office file parser.
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>256*1024||!HASHES.has(await sha(bytes)))fail('fixture refused')
  const parts=unzipSync(bytes)
  if(Object.keys(parts).length>128||Object.values(parts).reduce((sum,x)=>sum+x.length,0)>256*1024)fail('fixture part budget')
  const deck=xml(parts,'ppt/presentation.xml')
  const size=one(deck,p,'sldSz'),width=integer(size,'cx')/12700,height=integer(size,'cy')/12700
  if(width!==720||height!==405)fail('unsupported slide dimensions')
  const ids=kids(one(deck,p,'sldIdLst'),p,'sldId')
  if(ids.length!==2)fail('unsupported fixture slide count')
  const mainLinks=relationships(parts,'ppt/_rels/presentation.xml.rels')
  const slides=[]
  for(const [index,id] of ids.entries()){
    const n=index+1,link=mainLinks.get(id.getAttributeNS(r,'id'))
    if(!link||link.type!==r+'/slide'||link.target!=='slides/slide'+n+'.xml')fail('unsupported slide relation')
    const slide=xml(parts,'ppt/'+link.target),cSld=one(slide,p,'cSld')
    const bg=one(one(cSld,p,'bg'),p,'bgPr')
    only(bg,a,['solidFill','effectLst'])
    if(one(bg,a,'effectLst').children.length||fill(bg).some(v=>v!==255))fail('unsupported slide background')
    const links=relationships(parts,'ppt/slides/_rels/slide'+n+'.xml.rels')
    if([...links.values()].some(value=>!['slideLayout','image'].some(type=>value.type===r+'/'+type)))fail('unsupported linked objects')
    const tree=one(cSld,p,'spTree'),objects=[]
    for(const node of Array.from(tree.children)){
      if(node.namespaceURI!==p)fail('unsupported slide object')
      if(['nvGrpSpPr','grpSpPr'].includes(node.localName))continue
      if(!['sp','pic'].includes(node.localName))fail('unsupported presentation objects')
      const props=one(node,p,'spPr'),box=geometry(props,width,height)
      objects.push(node.localName==='sp'?shapePlan(node,box,props):picturePlan(node,box,props,links,parts))
    }
    if(!objects.length||objects.length>8)fail('unsupported fixture object count')
    slides.push(objects)
  }
  return {width,height,slides}
}
export async function renderKnownSlides(bytes,selected){
  // Parse all the known fixture slides first: refuse unsupported source content
  // even when an unsupported slide was not selected; never publish partial PDF.
  return renderSlidePlan(await parseKnownSlides(bytes),selected)
}
