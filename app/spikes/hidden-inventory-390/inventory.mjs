import {PDFArray,PDFDict,PDFDocument,PDFName,PDFRawStream} from 'pdf-lib'
const N=PDFName.of
export const HASHES=Object.freeze({
 ordinary:'d5216bd5672ea641d708cd0105f17f3381f552c4854a05acac93df12ea9fd784',
 declarations:'b4aaefb62fbf8aea25ea648fd2534e8f628049247bdcbd33f33e1e5c9ca81c0c',
 revised:'0259ebaaab07d75dc3353572b619df02913cbaab0583a4e1e5d5dbfe05647f71',
})
const MAX_BYTES=8192,MAX_OBJECTS=50,MAX_ITEMS=8
const sha=async input=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',input)),byte=>byte.toString(16).padStart(2,'0')).join('')
const check=v=>{if(!v)throw Error('outside synthetic declaration research scope')}
const entry=(container,key)=>container instanceof PDFDict?container.lookup(N(key)):undefined
const count=arr=>{check(arr instanceof PDFArray&&arr.size()<=MAX_ITEMS);return arr.size()}
const present=(dict,key)=>dict instanceof PDFDict&&dict.has(N(key))
const meta=value=>value instanceof PDFRawStream&&entry(value.dict,'Type')===N('Metadata')&&entry(value.dict,'Subtype')===N('XML')

/** Research-only exact-byte admission and structural declarations.
 * No document-controlled values, strings, payloads, decode or save. */
export async function inspectDeclarations(input,signal=new AbortController().signal){
 signal.throwIfAborted();check(input instanceof Uint8Array&&input.length>0&&input.length<=MAX_BYTES)
 const source=input.slice(),digest=await sha(source),role=Object.keys(HASHES).find(k=>HASHES[k]===digest)
 check(role);signal.throwIfAborted()
 const doc=await PDFDocument.load(source,{updateMetadata:false,ignoreEncryption:false,throwOnInvalidObject:true})
 check(doc.getPageCount()===1&&doc.context.enumerateIndirectObjects().length<=MAX_OBJECTS)
 const catalog=doc.catalog,page=doc.getPage(0).node,info=doc.context.lookup(doc.context.trailerInfo.Info)
 check(info instanceof PDFDict&&present(info,'Title'))
 const result={infoTitle:1,catalogMetadata:0,pageMetadata:0,comments:0,registeredLayers:0,embeddedNames:0,associatedFiles:0,scriptNameTree:'not-declared-in-fixture',scriptEntries:0,earlierRevision:'not-declared-in-fixture'}
 if(role!=='ordinary'){
  check(meta(entry(catalog,'Metadata'))&&meta(entry(page,'Metadata')))
  result.catalogMetadata=1;result.pageMetadata=1
  const annotations=entry(page,'Annots');check(count(annotations)===1)
  check(entry(annotations.lookup(0),'Subtype')===N('Text')&&present(annotations.lookup(0),'Contents'));result.comments=1
  const layers=entry(entry(catalog,'OCProperties'),'OCGs');check(count(layers)===1&&entry(layers.lookup(0),'Type')===N('OCG'));result.registeredLayers=1
  const names=entry(catalog,'Names'),embedded=entry(entry(names,'EmbeddedFiles'),'Names')
  check(count(embedded)===2&&entry(embedded.lookup(1),'Type')===N('Filespec'));result.embeddedNames=1
  const associated=entry(catalog,'AF');check(count(associated)===1&&associated.lookup(0)===embedded.lookup(1));result.associatedFiles=1
  const js=entry(names,'JavaScript');check(count(entry(js,'Names'))===0)
  result.scriptNameTree='declared-empty-in-fixture'
 }
 // Scoped revision indicator for the exact classic-XRef ASCII fixtures,
 // not full chain traversal/forensic recovery or arbitrary PDF scanning.
 const text=new TextDecoder('latin1').decode(source)
 const markers=[...text.matchAll(/startxref\s+(\d+)\s+%%EOF/gu)]
 check(markers.length===(role==='revised'?2:1))
 if(role==='revised'){
  check(new RegExp('/Prev\\s+'+markers[0][1]+'\\b','u').test(text.slice(Number(markers[1][1]))))
  result.earlierRevision='declared-in-fixture'
 }
 signal.throwIfAborted()
 return Object.freeze({role,pageCount:1,declarations:Object.freeze(result),unassessed:Object.freeze(['metadata values and payloads','script/action execution or source','comment and attachment content','actual layer visibility and painted/hidden text','earlier revision content and unreachable objects','all other data and unknown structures']),action:'read-only-no-removal'})
}
export function createReviewSession(){
 let current
 return Object.freeze({
  async inspect(bytes,signal){const token={};current=token;const result=await inspectDeclarations(bytes,signal);check(current===token);current=result;return result},
  plan(report,selected,confirmed){
   check(report===current&&confirmed===true&&Array.isArray(selected)&&new Set(selected).size===selected.length)
   // These are only observed declarations, not removal authorizations.
   const observed=Object.entries(report.declarations).filter(([,v])=>v===1||v==='declared-empty-in-fixture'||v==='declared-in-fixture').map(([k])=>k)
   check(selected.every(k=>observed.includes(k)))
   return Object.freeze({selected:Object.freeze([...selected]),kept:Object.freeze(observed.filter(k=>!selected.includes(k))),unassessed:report.unassessed,action:'review-only-no-removal'})
  },
  reset(){current=undefined},
 })
}
