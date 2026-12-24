import { getDocument, GlobalWorkerOptions, PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { zipSync, strToU8 } from 'fflate'
import { assertFixture } from './input-probe.mjs'
import { PDF_DOCUMENT_SAFETY } from '../../src/security/pdfPolicy.ts'

const known=[
  '326571cc5a7d24ccd35f3324bfbf9414c220765d96d95d642dddecae0b457404', // F-001
  '064b44d73d1f8c8b879c986eb2b48f422e3b04ba4ed1e64a72bca346aa531c31', // F-008 scan
  '16c2905736986c112175503e996d0a30b9e2b4037135fc015394cd008c204287', // embedded font
  'bae8f61b7f98c3f2b477b5cd455106ea4eceec190e2c6e85521a9a6428d21357', // columns
]
const fail=message=>{throw Error(message)}
const escaped=value=>value.replace(/[&<>]/gu,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[c])
const xml=value=>strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+value)
const WORD='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const REL='http://schemas.openxmlformats.org/package/2006/relationships'
const CT='http://schemas.openxmlformats.org/package/2006/content-types'

function linesFromItems(items) {
  const lines=[]
  let current=null
  for (const item of items) {
    if (!item.str?.trim()) continue
    if (!Array.isArray(item.transform) || item.transform.length!==6 || !item.transform.every(Number.isFinite) ||
      item.dir!=='ltr' || !Number.isFinite(item.width) || item.width<=0 || Math.abs(item.transform[1])>0.01 || Math.abs(item.transform[2])>0.01 ||
      item.transform[0]<=0 || item.transform[3]<=0 || /[\u0000-\u001f\u007f-\u009f\uFFFD]/u.test(item.str)) fail('unsupported text item')
    const [, , , , left, y]=item.transform
    if (current && Math.abs(y-current.y)<=1) {
      const gap=left-current.right
      if(gap>24 || gap<-2) fail('unsupported multiple text columns or overlap')
      current.text+=(gap>1 && !current.text.endsWith(' ') && !item.str.startsWith(' ')?' ':'')+item.str
      current.right=left+item.width
    } else {
      if(current && y>=current.y) fail('unsupported reading order')
      current={left,y,right:left+item.width,text:item.str}
      if(lines.length && Math.abs(left-lines[0].left)>2) fail('unsupported multiple text columns or indentation')
      lines.push(current)
    }
  }
  if(!lines.length) fail('no qualifying selectable text; OCR not performed')
  if(lines.length>64 || lines.some(line=>line.text.length>500)) fail('fixture text exceeds bounds')
  return lines.map(line=>line.text.trim())
}

function makeDocx(pages) {
  const body=pages.flatMap((lines,p)=>lines.map((text,l)=>'<w:p><w:pPr>'+ (p>0&&l===0?'<w:pageBreakBefore/>':'')+
     '<w:spacing w:after="0"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">'+escaped(text)+'</w:t></w:r></w:p>')).join('')
  return zipSync({
    '[Content_Types].xml':xml(`<Types xmlns="${CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`),
    '_rels/.rels':xml(`<Relationships xmlns="${REL}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`),
    'word/document.xml':xml(`<w:document xmlns:w="${WORD}"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`),
  },{level:0,mtime:new Date(2026,0,1)})
}

let sharedWorker
export async function initializeInverseProbe() {
  GlobalWorkerOptions.workerSrc='/_office-probe-assets/worker.mjs'
  sharedWorker=new PDFWorker({verbosity:0})
  await sharedWorker.promise
}
export function disposeInverseProbe() {sharedWorker?.destroy();sharedWorker=undefined}

// PDF.js getTextContent uses an async iterator on a ReadableStream.
// WebKit can support stream readers without implementing that iterator.
async function readTextItems(page) {
  const reader=page.streamTextContent({disableNormalization:true}).getReader()
  const items=[];let done=false
  try {
    while(!done){const next=await reader.read();done=next.done;if(!done)items.push(...next.value.items)}
    return items
  } finally {if(!done) await reader.cancel().catch(()=>{});reader.releaseLock()}
}

export async function inverseProbe(bytes) {
  await assertFixture(bytes,known,2*1024*1024)
  if(!sharedWorker) fail('initialize probe worker first')
  const task=getDocument({data:bytes.slice(),worker:sharedWorker,verbosity:0,stopAtErrors:true,...PDF_DOCUMENT_SAFETY,
    useSystemFonts:false,disableFontFace:true,standardFontDataUrl:location.origin+'/_office-probe-assets/fonts/'})
  try {
    const doc=await task.promise
    if(doc.numPages<1 || doc.numPages>3) fail('fixture page count refused')
    const pages=[]
    for(let i=1;i<=doc.numPages;i++) {
      const page=await doc.getPage(i)
      try {pages.push(linesFromItems(await readTextItems(page)))} finally {page.cleanup()}
    }
    // New editable line/paragraph reconstruction. No source glyph program,
    // reading-order inference, images, tables, styling or positioning copied.
    return {pages, bytes:makeDocx(pages)}
  } finally {await task.destroy()}
}
