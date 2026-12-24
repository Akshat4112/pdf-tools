import { zipSync, strToU8 } from 'fflate'
import { DOCX_LIMITS, ReconstructionError, validateParagraphs } from './policy'

export const WORD_NS='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
export const REL_NS='http://schemas.openxmlformats.org/package/2006/relationships'
export const CT_NS='http://schemas.openxmlformats.org/package/2006/content-types'
export const OFFICE_REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument'
export const DOCX_MAIN_TYPE='application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
export const DOCX_PARTS=['[Content_Types].xml','_rels/.rels','word/document.xml'] as const
const xml=(value:string)=>strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+value)
const escape=(value:string)=>value.replace(/[&<>]/gu,c=>c==='&'?'&amp;':c==='<'?'&lt;':'&gt;')

// Package only owned, generated parts as stored ZIP. No input PDF objects,
// fonts, metadata, scripts, external destinations or attachments are copied.
export function buildDocx(pages: string[][]): Uint8Array {
  validateParagraphs(pages)
  const body=pages.flatMap((lines,p)=>lines.map((text,l)=>'<w:p><w:pPr>'+(p>0&&l===0?'<w:pageBreakBefore/>':'')+
    '<w:spacing w:after="0"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">'+escape(text)+'</w:t></w:r></w:p>')).join('')
  const parts={
    '[Content_Types].xml':xml(`<Types xmlns="${CT_NS}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${DOCX_MAIN_TYPE}"/></Types>`),
    '_rels/.rels':xml(`<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${OFFICE_REL}" Target="word/document.xml"/></Relationships>`),
    'word/document.xml':xml(`<w:document xmlns:w="${WORD_NS}"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`),
  }
  // Stored ZIP overhead is bounded by exact fixed names/headers before allocating.
  const planned=Object.entries(parts).reduce((sum,[name,bytes])=>sum+bytes.byteLength+76+2*name.length,22)
  if(planned>DOCX_LIMITS.packageBytes) throw new ReconstructionError('The reconstructed document exceeds the output limit.')
  const bytes=zipSync(parts,{level:0,mtime:new Date(2026,0,1)})
  if(bytes.length!==planned) throw new ReconstructionError('The generated document did not match its output budget.')
  return bytes
}
