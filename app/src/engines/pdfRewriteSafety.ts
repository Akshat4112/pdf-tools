/** Conservative guard for local PDF rewrites. A parsed-object scan detects
 * indicators, not signature validity or prior revision coverage. No source
 * object values, text, or fingerprints are emitted or logged. */
import { PDFArray,PDFDict,PDFInvalidObject,PDFName,PDFNumber,PDFRawStream,PDFRef,PDFStream,type PDFDocument,type PDFObject } from 'pdf-lib'
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { toolError } from '../registry'

const N=PDFName.of
export type RewriteHazard='signature-indicator'|'ambiguous-stream-length'|'unknown-object-graph'
const MAX_OBJECTS=100_000
export const MAX_PAGE_EVIDENCE=1_000_000
export const MAX_DOCUMENT_EVIDENCE=4_000_000

/** Check the original parsed graph before any normalization or save (which
 * could otherwise overwrite Length with a truncated parser buffer length). */
export function parsedRewriteHazard(doc:PDFDocument,check:()=>void=()=>{}):RewriteHazard|null{
  const pending:PDFObject[]=[],seen=new Set<PDFObject>()
  const enqueue=(value:PDFObject|undefined)=>{
    if(!value||seen.has(value))return true
    if(seen.size>=MAX_OBJECTS)return false
    seen.add(value);pending.push(value);return true
  }
  for(const [,value] of doc.context.enumerateIndirectObjects()){check();if(!enqueue(value))return 'unknown-object-graph'}
  for(const value of Object.values(doc.context.trailerInfo))if(!enqueue(value))return 'unknown-object-graph'
  while(pending.length){
    check();const object=pending.pop()!
    if(object instanceof PDFInvalidObject)return 'unknown-object-graph'
    if(object instanceof PDFRef){if(doc.context.lookup(object)===undefined)return 'unknown-object-graph';continue}
    if(object instanceof PDFStream){
      if(!(object instanceof PDFRawStream))return 'unknown-object-graph'
      const length=doc.context.lookup(object.dict.get(N('Length'),true))
      if(!(length instanceof PDFNumber)||!Number.isSafeInteger(length.asNumber())||length.asNumber()<0||length.asNumber()!==object.getContentsSize())return 'ambiguous-stream-length'
      if(!enqueue(object.dict))return 'unknown-object-graph'
    }else if(object instanceof PDFDict){
      if(object.has(N('ByteRange'))||object.has(N('Perms')))return 'signature-indicator'
      for(const [key,names] of [['Type',['Sig','DocTimeStamp']],['FT',['Sig']],['TransformMethod',['DocMDP','FieldMDP']],['SubFilter',['adbe.x509.rsa_sha1','adbe.pkcs7.detached','adbe.pkcs7.sha1','ETSI.CAdES.detached','ETSI.RFC3161']]] as const){
        const raw=object.get(N(key),true),value=doc.context.lookup(raw)
        if(raw instanceof PDFRef&&value===undefined)return 'unknown-object-graph'
        if(value instanceof PDFName&&names.some(name=>value===N(name)))return 'signature-indicator'
      }
      if(object.has(N('SigFlags'))){const value=doc.context.lookup(object.get(N('SigFlags'),true));if(!(value instanceof PDFNumber)||value.asNumber()!==0)return 'signature-indicator'}
      for(const [,value] of object.entries())if(!enqueue(value))return 'unknown-object-graph'
    }else if(object instanceof PDFArray){for(let i=0;i<object.size();i++)if(!enqueue(object.get(i)))return 'unknown-object-graph'}
  }
  return null
}

/** Independent local source/output evidence: exact extracted text runs and
 * positions and page-content operator codes (annotations excluded). Dynamic
 * engine font IDs are deliberately omitted; raw streams are separately checked.
 * This is not a full rendered-pixel comparison or signature certification. */
export async function independentContentEvidence(page:PDFPageProxy,check:()=>void):Promise<string>{
  const limit=()=>toolError('E-CONFIG-01','The PDF page-content preservation check exceeds the supported inspection limit.','reduce-scope')
  check();const text=await page.getTextContent();check()
  if(text.items.length>100_000)throw limit()
  let length=0
  const runs=text.items.map(item=>{
    check()
    if(!('str' in item))return null
    length+=item.str.length+100;if(length>MAX_PAGE_EVIDENCE)throw limit()
    return [item.str,item.dir,item.width,item.height,item.transform,item.hasEOL]
  })
  const operators=await page.getOperatorList({intent:'display',annotationMode:0});check()
  if(operators.fnArray.length>200_000)throw limit()
  const result=JSON.stringify([runs,operators.fnArray]);if(result.length>MAX_PAGE_EVIDENCE)throw limit()
  return result
}
