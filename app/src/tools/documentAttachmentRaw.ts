import { PDFArray,PDFDict,PDFDocument,PDFHexString,PDFName,PDFNumber,PDFRawStream,PDFString,type PDFObject } from 'pdf-lib'
import { parsedRewriteHazard } from '../engines/pdfRewriteSafety'
import { toolError } from '../registry'

import { ATTACHMENT_LIMITS } from './documentAttachmentLimits'
const N=PDFName.of
const unsupported=()=>toolError('E-CONFIG-01','Only a simple, uncompressed embedded UTF-8 text file can be prepared. No attachment downloaded.','retry-file')
const text=(v:PDFObject|undefined)=>v instanceof PDFString||v instanceof PDFHexString?v.decodeText():undefined
const name=(v:PDFObject|undefined)=>v instanceof PDFName?v.decodeText():undefined
const number=(v:PDFObject|undefined)=>v instanceof PDFNumber?v.asNumber():undefined
const dict=(v:PDFObject|undefined)=>{if(!(v instanceof PDFDict))throw unsupported();return v}
const only=(d:PDFDict,keys:readonly string[])=>d.keys().every(k=>keys.includes(k.decodeText()))

/** Strict selected-entry read-only subset. No attachment decompression,
 * file open, attachment interpretation or source rewrite. Browser parsing
 * runs in a disposable worker; these bounds are not malware certification. */
export async function readUncompressedText(source:Uint8Array,id:string,rawName:string):Promise<Uint8Array>{
 if(!source.length||source.length>ATTACHMENT_LIMITS.sourceBytes||id.length>512||rawName.length>512||!/\.txt$/i.test(rawName))throw unsupported()
 const doc=await PDFDocument.load(source,{updateMetadata:false,ignoreEncryption:false,throwOnInvalidObject:true})
 if(parsedRewriteHazard(doc)||doc.getPageCount()>ATTACHMENT_LIMITS.pages||doc.catalog.has(N('Collection')))throw unsupported()
 const names=dict(doc.catalog.lookup(N('Names'))),tree=dict(names.lookup(N('EmbeddedFiles')))
 if(!only(tree,['Names','Limits']))throw unsupported()
 const pairs=tree.lookup(N('Names'))
 if(!(pairs instanceof PDFArray)||pairs.size()%2!==0||pairs.size()>2*ATTACHMENT_LIMITS.entries)throw unsupported()
 const seen=new Set<string>();let selected:PDFDict|undefined
 for(let i=0;i<pairs.size();i+=2){
  const key=text(pairs.lookup(i))
  if(!key||key.length>512||seen.has(key))throw unsupported()
  seen.add(key)
  if(key===id)selected=dict(pairs.lookup(i+1))
 }
 if(!selected||!only(selected,['Type','F','UF','EF','Desc','AFRelationship'])||name(selected.lookup(N('Type')))!=='Filespec')throw unsupported()
 const f=text(selected.lookup(N('F'))),uf=text(selected.lookup(N('UF')))
 if((uf??f)!==rawName||(selected.has(N('F'))&&f!==rawName)||(selected.has(N('UF'))&&uf!==rawName))throw unsupported()
 const ef=dict(selected.lookup(N('EF')))
 if(!only(ef,['F','UF']))throw unsupported()
 const fs=ef.lookup(N('F')),us=ef.lookup(N('UF')),stream=us??fs
 if(!(stream instanceof PDFRawStream)||(ef.has(N('F'))&&fs!==stream)||(ef.has(N('UF'))&&us!==stream))throw unsupported()
 const sd=stream.dict
 if(!only(sd,['Type','Subtype','Length','Params'])||name(sd.lookup(N('Type')))!=='EmbeddedFile'||name(sd.lookup(N('Subtype')))!=='text/plain')throw unsupported()
 const bytes=stream.getContents(),length=number(sd.get(N('Length')))
 if(length!==bytes.length||!length||length>ATTACHMENT_LIMITS.textBytes)throw unsupported()
 if(sd.has(N('Params'))){
  const p=dict(sd.lookup(N('Params')))
  if(!only(p,['Size','CreationDate','ModDate','CheckSum'])||number(p.get(N('Size')))!==length)throw unsupported()
 }
 return new Uint8Array(bytes)
}
