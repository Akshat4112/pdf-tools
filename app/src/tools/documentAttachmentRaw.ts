import { PDFArray,PDFDict,PDFDocument,PDFHexString,PDFName,PDFNumber,PDFRawStream,PDFRef,PDFString,type PDFObject } from 'pdf-lib'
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

/** ASCII byte-ordered nested name-tree subset. We deliberately admit only one
 * level of referenced leaves, with exact limits and no key/ref aliasing.
 * A flat tree retains its existing admission and behavior. */
function selectedNameTree(tree:PDFDict,id:string):PDFDict|undefined{
 const seen=new Set<string>();let selected:PDFDict|undefined
 function flatPairs(leaf:PDFDict){
  const pairs=leaf.lookup(N('Names'))
  if(!(pairs instanceof PDFArray)||pairs.size()%2!==0||pairs.size()>2*ATTACHMENT_LIMITS.entries)throw unsupported()
  return pairs
 }
 function remember(key:string|undefined,pairs:PDFArray,i:number){
  if(!key||key.length>512||seen.has(key)||seen.size>=ATTACHMENT_LIMITS.entries)throw unsupported()
  seen.add(key)
  if(key===id)selected=dict(pairs.lookup(i+1))
 }
 if(!tree.has(N('Kids'))){
  if(!only(tree,['Names','Limits']))throw unsupported()
  const pairs=flatPairs(tree)
  for(let i=0;i<pairs.size();i+=2)remember(text(pairs.lookup(i)),pairs,i)
  return selected
 }
 if(!only(tree,['Kids','Limits']))throw unsupported()
 const kids=tree.lookup(N('Kids'))
 if(!(kids instanceof PDFArray)||kids.size()<1||kids.size()>8)throw unsupported()
 const leaves=new Set<string>(),specs=new Set<string>()
 const ascii=(v:PDFObject|undefined)=>{
  if(!(v instanceof PDFString))throw unsupported()
  const key=v.decodeText(),bytes=v.asBytes()
  if(!/^[\x20-\x7e]{1,512}$/.test(key)||bytes.length!==key.length||bytes.some((b,i)=>b!==key.charCodeAt(i)))throw unsupported()
  return key
 }
 function checkLimits(node:PDFDict,first:string,last:string){
  const limits=node.lookup(N('Limits'))
  if(!(limits instanceof PDFArray)||limits.size()!==2||ascii(limits.lookup(0))!==first||ascii(limits.lookup(1))!==last)throw unsupported()
 }
 let treeFirst:string|undefined,previous:string|undefined
 for(let child=0;child<kids.size();child++){
  const ref=kids.get(child)
  if(!(ref instanceof PDFRef)||leaves.has(ref.toString())||specs.has(ref.toString()))throw unsupported()
  leaves.add(ref.toString())
  const leaf=dict(kids.lookup(child))
  if(!only(leaf,['Names','Limits']))throw unsupported()
  const pairs=flatPairs(leaf)
  if(!pairs.size())throw unsupported()
  let first:string|undefined
  for(let i=0;i<pairs.size();i+=2){
   const key=ascii(pairs.lookup(i)),spec=pairs.get(i+1)
   if((previous!==undefined&&key<=previous)||!(spec instanceof PDFRef)||specs.has(spec.toString())||leaves.has(spec.toString()))throw unsupported()
   // Validate every nested pair's structural file-spec reference, even if a
   // valid earlier entry was selected. Decode/storage eligibility is still
   // checked only for the selected file spec below.
   if(name(dict(pairs.lookup(i+1)).lookup(N('Type')))!=='Filespec')throw unsupported()
   specs.add(spec.toString());first??=key;treeFirst??=key;previous=key
   remember(key,pairs,i)
  }
  checkLimits(leaf,first!,previous!)
 }
 if(tree.has(N('Limits')))checkLimits(tree,treeFirst!,previous!)
 return selected
}

/** Strict selected-entry read-only subset. No attachment decompression,
 * file open, attachment interpretation or source rewrite. Browser parsing
 * runs in a disposable worker; these bounds are not malware certification. */
export async function readUncompressedText(source:Uint8Array,id:string,rawName:string):Promise<Uint8Array>{
 if(!source.length||source.length>ATTACHMENT_LIMITS.sourceBytes||id.length>512||rawName.length>512||!/\.txt$/i.test(rawName))throw unsupported()
 const doc=await PDFDocument.load(source,{updateMetadata:false,ignoreEncryption:false,throwOnInvalidObject:true})
 if(parsedRewriteHazard(doc)||doc.getPageCount()>ATTACHMENT_LIMITS.pages||doc.catalog.has(N('Collection')))throw unsupported()
 const names=dict(doc.catalog.lookup(N('Names'))),tree=dict(names.lookup(N('EmbeddedFiles')))
 const selected=selectedNameTree(tree,id)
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
