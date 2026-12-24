import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { DOCX_LIMITS, ReconstructionError, checkAbort, validateParagraphs } from './policy'
import { WORD_NS, REL_NS, CT_NS, OFFICE_REL, DOCX_MAIN_TYPE, DOCX_PARTS } from './package'

const failed=()=>new ReconstructionError('The DOCX did not pass independent package and text verification. No file was made available.')
const exact=(node:Element,ns:string,name:string)=>node.namespaceURI===ns&&node.localName===name
const children=(node:Element,ns:string,names:string[])=>{
  const actual=[...node.children]
  if(actual.length!==names.length||actual.some((el,i)=>!exact(el,ns,names[i]))) throw failed()
  return actual
}
const attr=(node:Element,ns:string,name:string,expected:string)=>{
  if(node.getAttributeNS(ns,name)!==expected) throw failed()
}
const parse=(bytes:Uint8Array)=>{
  const xml=new DOMParser().parseFromString(new TextDecoder('utf-8',{fatal:true}).decode(bytes),'application/xml')
  if(xml.querySelector('parsererror')||xml.doctype) throw failed()
  return xml.documentElement
}

/** Independent ZIP reader (writer uses fflate) + independent XML parser.
 * The only admitted input is the fresh bounded generated package. */
export async function verifyDocx(bytes:Uint8Array,expected:string[][],signal:AbortSignal) {
  checkAbort(signal)
  const summary=validateParagraphs(expected)
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>DOCX_LIMITS.packageBytes) throw failed()
  const reader=new ZipReader(new Uint8ArrayReader(bytes),{strictness:'strict',checkCrc32:true,checkOverlappingEntry:true,useWebWorkers:false})
  try {
    const entries=[]
    const seen=new Set<string>()
    let total=0
    for await(const entry of reader.getEntriesGenerator({strictness:'strict'})) {
      checkAbort(signal)
      if(entries.length>=DOCX_PARTS.length||!DOCX_PARTS.some(name=>name===entry.filename)||seen.has(entry.filename)||
        entry.directory||entry.symlink||entry.encrypted||entry.zip64||entry.diskNumberStart!==0||entry.compressionMethod!==0||
        !Number.isSafeInteger(entry.uncompressedSize)||entry.uncompressedSize<=0||entry.compressedSize!==entry.uncompressedSize||
        (total+=entry.uncompressedSize)>DOCX_LIMITS.packageBytes) throw failed()
      entries.push(entry);seen.add(entry.filename)
    }
    if(entries.length!==DOCX_PARTS.length) throw failed()
    const parts=new Map<string,Element>()
    for(const entry of entries) {
      checkAbort(signal)
      const output=await entry.getData(new Uint8ArrayWriter(),{strictness:'strict',checkCrc32:true,checkOverlappingEntry:true,useWebWorkers:false,signal})
      if(output.length!==entry.uncompressedSize) throw failed()
      parts.set(entry.filename,parse(output))
    }
    const types=parts.get(DOCX_PARTS[0])!,rels=parts.get(DOCX_PARTS[1])!,doc=parts.get(DOCX_PARTS[2])!
    if(!exact(types,CT_NS,'Types')||!exact(rels,REL_NS,'Relationships')||!exact(doc,WORD_NS,'document')) throw failed()
    const [relsType,xmlType,override]=children(types,CT_NS,['Default','Default','Override'])
    if(relsType.getAttribute('Extension')!=='rels'||relsType.getAttribute('ContentType')!=='application/vnd.openxmlformats-package.relationships+xml'||
      xmlType.getAttribute('Extension')!=='xml'||xmlType.getAttribute('ContentType')!=='application/xml'||
      override.getAttribute('PartName')!=='/word/document.xml'||override.getAttribute('ContentType')!==DOCX_MAIN_TYPE) throw failed()
    const [relation]=children(rels,REL_NS,['Relationship'])
    if(relation.getAttribute('Id')!=='rId1'||relation.getAttribute('Type')!==OFFICE_REL||relation.getAttribute('Target')!=='word/document.xml'||relation.hasAttribute('TargetMode')) throw failed()
    const [body]=children(doc,WORD_NS,['body'])
    const paragraphs=[...body.children]
    const section=paragraphs.pop()
    if(!section||!exact(section,WORD_NS,'sectPr')||paragraphs.length!==summary.lines) throw failed()
    const [size,margin]=children(section,WORD_NS,['pgSz','pgMar'])
    attr(size,WORD_NS,'w','12240');attr(size,WORD_NS,'h','15840')
    for(const side of ['top','right','bottom','left']) attr(margin,WORD_NS,side,'1440')
    let offset=0
    for(const [p,lines] of expected.entries()) for(const [i,text] of lines.entries()) {
      checkAbort(signal)
      const paragraph=paragraphs[offset++]
      if(!exact(paragraph,WORD_NS,'p')) throw failed()
      const [props,run]=children(paragraph,WORD_NS,['pPr','r'])
      const breakBefore=p>0&&i===0
      const controls=children(props,WORD_NS,breakBefore?['pageBreakBefore','spacing']:['spacing'])
      if(breakBefore&&controls[0].attributes.length!==0) throw failed()
      attr(controls[controls.length-1],WORD_NS,'after','0')
      const [runProps,value]=children(run,WORD_NS,['rPr','t'])
      const [fontSize]=children(runProps,WORD_NS,['sz']);attr(fontSize,WORD_NS,'val','22')
      if(value.children.length||value.textContent!==text||value.getAttributeNS('http://www.w3.org/XML/1998/namespace','space')!=='preserve') throw failed()
    }
    checkAbort(signal)
    return { paragraphs:summary.lines, sourcePages:expected.length, explicitPageBreaks:expected.length-1, bytes:bytes.byteLength }
  } catch(error) {
    if(signal.aborted) checkAbort(signal)
    if(error instanceof ReconstructionError) throw error
    throw failed()
  } finally { await reader.close() }
}
