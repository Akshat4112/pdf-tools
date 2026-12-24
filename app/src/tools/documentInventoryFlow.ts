import { PDFArray, PDFBool, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFDocument, type PDFObject } from 'pdf-lib'
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument } from '../engines/pdfjs'
import { CancelledError, runJob, type JobEvents } from '../jobs/orchestrator'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { toolError, toOffsetZeroU8 } from '../registry'
import { validateFile } from '../validation/validate'
import type { DocumentInfoInput } from './documentInfoFlow'

const N=PDFName.of
export const INVENTORY_LIMITS={ objects:1500, visits:20_000, pageVisits:1024, depth:16 } as const
const FONT_TYPES=['Type0','Type1','MMType1','TrueType','Type3','CIDFontType0','CIDFontType2'] as const
const IMAGE_FILTERS=['ASCIIHexDecode','ASCII85Decode','LZWDecode','FlateDecode','RunLengthDecode','CCITTFaxDecode','JBIG2Decode','DCTDecode','JPXDecode','Crypt'] as const
const ANNOTATIONS=['Text','Link','FreeText','Line','Square','Circle','Polygon','PolyLine','Highlight','Underline','Squiggly','StrikeOut','Stamp','Caret','Ink','Popup','FileAttachment','Sound','Movie','Widget','Screen','PrinterMark','TrapNet','Watermark','3D','RichMedia','Redact','Projection'] as const
const OTHER_RESOURCES=['ExtGState','ColorSpace','Pattern','Shading','Properties'] as const
const CONTAINERS=[['AcroForm','interactive form dictionary'],['Outlines','outline dictionary'],['Metadata','catalog metadata entry'],['StructTreeRoot','structure tree'],['OpenAction','opening action entry'],['AA','additional catalog actions'],['AF','catalog associated-file entry'],['Collection','portfolio collection entry'],['OCProperties','optional-content dictionary']] as const
export type Presence='declared'|'not-declared'|'unknown'
export type Embedding='font-stream-declared'|'no-font-stream-declared'|'partial'|'type3-glyph-programs'|'unknown'
interface Item { id:number; objectRef?:string; pages:number[] }
export interface InventoryFont extends Item { subtype:string; embedding:Embedding }
export interface InventoryImage extends Item { width:number|null; height:number|null; filters:string[]; masking:Presence }
export interface InventoryAnnotation extends Item { subtype:string }
export interface InventoryLayer extends Item { registered:boolean }
export interface InventoryPage { page:number; status:'scanned-declarations'|'partial'|'not-inspected'; fonts:number[]; images:number[]; annotations:number[]; layers:number[]; forms:number; otherResources:Record<typeof OTHER_RESOURCES[number],number>; warnings:string[] }
export interface DocumentInventory { schemaVersion:1; version:string; pageCount:number; partial:boolean; pages:InventoryPage[]; fonts:InventoryFont[]; images:InventoryImage[]; annotations:InventoryAnnotation[]; layers:InventoryLayer[]; documentObjects:Array<{kind:string;presence:Presence}>; warnings:string[] }
export interface InventoryResult { report:DocumentInventory; output:VerifiedOutput }
type Notice=(message:string)=>void
type Budget=()=>boolean
const DEPTH_WARNING='A nested resource path exceeded the inspection depth or contained a cycle.'
const ITEM_WARNING='The object or resource inspection limit was reached; more declarations may be present.'
const UNRESOLVED='A malformed or unresolved resource entry could not be inspected.'
const LAYER_SCOPE='Layer membership is limited to declared resource/XObject groups; visibility expressions and painted content are not evaluated.'
const LIMITS='Only declared page resources, nested Form XObjects, directly referenced image masks, page annotations and registered/referenced optional-content groups are inspected. Content streams, inline images, patterns, annotation appearance resources, unused objects and hidden data are not comprehensively audited.'
const UNKNOWN='Names, page text, annotation contents, URLs, attachments, raw PDF data and the source filename are excluded. Font-stream presence is not font validity, and resource declarations do not prove actual use.'
const numberValue=(value:unknown)=>value instanceof PDFNumber && Number.isSafeInteger(value.asNumber()) && value.asNumber()>0 ? value.asNumber() : null
const knownName=(value:unknown,allowed:readonly string[])=>value instanceof PDFName && allowed.includes(value.decodeText()) ? value.decodeText() : 'unknown'
const add=(array:number[],value:number)=>{if(!array.includes(value))array.push(value)}

/** Inspect declarations only. Never decode page content, fonts, images, annotations, attachments or scripts. */
async function scan(pdf: PDFDocument, pageCount:number, version:string, check:()=>void, progress:(n:number)=>void):Promise<DocumentInventory> {
  const report:DocumentInventory={schemaVersion:1,version,pageCount,partial:false,pages:[],fonts:[],images:[],annotations:[],layers:[],documentObjects:[],warnings:[LIMITS,LAYER_SCOPE,UNKNOWN]}
  const maps={fonts:new Map<PDFObject,InventoryFont>(),images:new Map<PDFObject,InventoryImage>(),annotations:new Map<PDFObject,InventoryAnnotation>(),layers:new Map<PDFObject,InventoryLayer>()}
  let visits=0,id=0
  const docWarning:Notice=message=>{report.partial=true;if(!report.warnings.includes(message))report.warnings.push(message)}
  const resolve=(raw:PDFObject|undefined,warn:Notice):PDFObject|undefined=>{
    if(raw===undefined)return undefined
    try {const value=pdf.context.lookup(raw);if(value===undefined)warn(UNRESOLVED);return value}
    catch{warn(UNRESOLVED);return undefined}
  }
  const dictionary=(raw:PDFObject|undefined,warn:Notice)=>{const value=resolve(raw,warn);if(raw!==undefined&&!(value instanceof PDFDict))warn(UNRESOLVED);return value instanceof PDFDict?value:undefined}
  const entries=(dict:PDFDict,key:string,warn:Notice)=>dictionary(dict.get(N(key),true),warn)?.entries()??[]
  const field=(dict:PDFDict,key:string,warn:Notice)=>resolve(dict.get(N(key),true),warn)
  const globalBudget=()=>{check();if(visits>=INVENTORY_LIMITS.visits){docWarning(ITEM_WARNING);return false}visits++;return true}
  function record<T extends Item>(map:Map<PDFObject,T>,list:T[],obj:PDFObject,raw:PDFObject|undefined, page:InventoryPage|undefined, warn:Notice, create:(base:Item)=>T):T|undefined {
    let item=map.get(obj)
    if(!item){if(id>=INVENTORY_LIMITS.objects){warn(ITEM_WARNING);return undefined}item=create({id:++id,...(raw instanceof PDFRef?{objectRef:raw.tag}:{}),pages:[]});map.set(obj,item);list.push(item)}
    if(page)add(item.pages,page.page)
    return item
  }
  function layer(raw:PDFObject|undefined,registered:boolean,page:InventoryPage|undefined,warn:Notice,budget:Budget,depth=0,expected=registered){
    if(!budget())return
    if(depth>INVENTORY_LIMITS.depth){warn(DEPTH_WARNING);return}
    const obj=dictionary(raw,warn);if(!obj)return
    const type=knownName(field(obj,'Type',warn),['OCG','OCMD'])
    if(type==='OCG'){
      const item=record(maps.layers,report.layers,obj,raw,page,warn,base=>({...base,registered}))
      if(item){if(registered)item.registered=true;if(page)add(page.layers,item.id)}
    }else if(type==='OCMD'){
      if(registered){warn(UNRESOLVED);return}
      if(obj.has(N('VE')))warn('A layer membership uses a visibility expression; its evaluated visibility is unknown.')
      const groups=field(obj,'OCGs',warn)
      if(groups instanceof PDFArray){for(let i=0;i<groups.size();i++){if(!budget())break;layer(groups.get(i),false,page,warn,budget,depth+1,true)}}
      else if(groups instanceof PDFDict)layer(obj.get(N('OCGs'),true),false,page,warn,budget,depth+1,true)
      else warn(UNRESOLVED)
    }else if(expected)warn(UNRESOLVED)
    // Other named marked-content property lists are not optional-content groups.
  }
  function embedding(font:PDFDict,subtype:string,warn:Notice,budget:Budget):Embedding {
    const descriptor=(dict:PDFDict):Embedding=>{
      const raw=dict.get(N('FontDescriptor'),true)
      if(raw===undefined)return 'no-font-stream-declared'
      const desc=dictionary(raw,warn);if(!desc)return 'unknown'
      const keys=['FontFile','FontFile2','FontFile3'].filter(key=>desc.has(N(key)))
      if(!keys.length)return 'no-font-stream-declared'
      if(keys.length!==1||!(field(desc,keys[0],warn) instanceof PDFRawStream)){warn(UNRESOLVED);return 'unknown'}
      return 'font-stream-declared'
    }
    if(subtype==='Type3'){if(dictionary(font.get(N('CharProcs'),true),warn))return 'type3-glyph-programs';warn(UNRESOLVED);return 'unknown'}
    if(subtype==='unknown')return 'unknown'
    if(subtype!=='Type0')return descriptor(font)
    const descendants=field(font,'DescendantFonts',warn)
    if(!(descendants instanceof PDFArray)||!descendants.size()){warn(UNRESOLVED);return 'unknown'}
    const statuses:Embedding[]=[]
    for(let i=0;i<descendants.size();i++){
      if(!budget())return 'unknown'
      const d=dictionary(descendants.get(i),warn)
      if(!d||!['CIDFontType0','CIDFontType2'].includes(knownName(field(d,'Subtype',warn),FONT_TYPES))){warn(UNRESOLVED);return 'unknown'}
      statuses.push(descriptor(d))
    }
    if(statuses.includes('unknown'))return 'unknown'
    return statuses.every(s=>s==='font-stream-declared')?'font-stream-declared':statuses.every(s=>s==='no-font-stream-declared')?'no-font-stream-declared':'partial'
  }
  function image(raw:PDFObject|undefined,page:InventoryPage,warn:Notice,budget:Budget,seen:Set<PDFObject>,active:Set<PDFObject>,depth:number){
    if(!budget())return
    if(depth>INVENTORY_LIMITS.depth){warn(DEPTH_WARNING);return}
    const obj=resolve(raw,warn)
    if(!(obj instanceof PDFRawStream)||knownName(field(obj.dict,'Subtype',warn),['Image'])!=='Image'){warn(UNRESOLVED);return}
    const item=record(maps.images,report.images,obj,raw,page,warn,base=>{
      const width=numberValue(field(obj.dict,'Width',warn)),height=numberValue(field(obj.dict,'Height',warn))
      if(width===null||height===null)warn(UNRESOLVED)
      const filter=field(obj.dict,'Filter',warn),filters:string[]=[]
      if(filter instanceof PDFArray){for(let i=0;i<filter.size();i++){if(!budget()){filters.push('unknown');break}filters.push(knownName(resolve(filter.get(i),warn),IMAGE_FILTERS))}}
      else if(filter!==undefined)filters.push(knownName(filter,IMAGE_FILTERS))
      else if(obj.dict.has(N('Filter')))filters.push('unknown')
      if(filters.includes('unknown'))warn('An image uses an unknown or unsupported filter declaration.')
      const mask=field(obj.dict,'ImageMask',warn)
      const masking:Presence=obj.dict.has(N('Mask'))||obj.dict.has(N('SMask'))||mask===PDFBool.True?'declared':obj.dict.has(N('ImageMask'))&&mask!==PDFBool.False?'unknown':'not-declared'
      return {...base,width,height,filters,masking}
    })
    if(item){add(page.images,item.id);if(item.width===null||item.height===null||item.filters.includes('unknown')||item.masking==='unknown')warn('An image declaration is partly unknown.')}
    if(active.has(obj)){warn(DEPTH_WARNING);return}
    if(seen.has(obj))return;seen.add(obj);active.add(obj)
    for(const key of ['SMask','Mask']){
      const mask=obj.dict.get(N(key),true),value=resolve(mask,warn)
      if(value instanceof PDFRawStream)image(mask,page,warn,budget,seen,active,depth+1)
      else if(mask!==undefined&&!(value instanceof PDFArray)&&knownName(value,['None'])!=='None')warn(UNRESOLVED)
    }
    active.delete(obj)
  }
  for(const [key,kind] of CONTAINERS)report.documentObjects.push({kind,presence:pdf.catalog.has(N(key))?'declared':'not-declared'})
  const names=dictionary(pdf.catalog.get(N('Names'),true),docWarning),form=dictionary(pdf.catalog.get(N('AcroForm'),true),docWarning)
  report.documentObjects.push({kind:'embedded-files name-tree entry',presence:names?names.has(N('EmbeddedFiles'))?'declared':'not-declared':pdf.catalog.has(N('Names'))?'unknown':'not-declared'},
    {kind:'JavaScript name-tree entry',presence:names?names.has(N('JavaScript'))?'declared':'not-declared':pdf.catalog.has(N('Names'))?'unknown':'not-declared'},
    {kind:'XFA form entry',presence:form?form.has(N('XFA'))?'declared':'not-declared':pdf.catalog.has(N('AcroForm'))?'unknown':'not-declared'})
  const oc=dictionary(pdf.catalog.get(N('OCProperties'),true),docWarning)
  if(oc){const groups=field(oc,'OCGs',docWarning);if(groups instanceof PDFArray){for(let i=0;i<groups.size();i++){if(!globalBudget())break;layer(groups.get(i),true,undefined,docWarning,globalBudget)}}else docWarning(UNRESOLVED)}
  const pages=pdf.getPages()
  if(pages.length!==pageCount)throw toolError('E-INPUT-03','The PDF readers disagree on page count.','retry-file')
  for(let i=0;i<pages.length;i++){
    check()
    const page:InventoryPage={page:i+1,status:'scanned-declarations',fonts:[],images:[],annotations:[],layers:[],forms:0,otherResources:{ExtGState:0,ColorSpace:0,Pattern:0,Shading:0,Properties:0},warnings:[]}
    report.pages.push(page)
    const warn:Notice=message=>{report.partial=true;page.status='partial';if(!page.warnings.includes(message))page.warnings.push(message)}
    let pageVisits=0
    const budget=()=>{if(pageVisits>=INVENTORY_LIMITS.pageVisits||!globalBudget()){warn(ITEM_WARNING);return false}pageVisits++;return true}
    if(visits>=INVENTORY_LIMITS.visits){page.status='not-inspected';page.warnings.push(ITEM_WARNING);report.partial=true;continue}
    const seenResources=new Set<PDFDict>(),activeResources=new Set<PDFDict>(),seenForms=new Set<PDFObject>(),activeForms=new Set<PDFObject>(),seenImages=new Set<PDFObject>(),activeImages=new Set<PDFObject>()
    function resources(raw:PDFObject|undefined,depth:number){
      if(!budget())return
      if(depth>INVENTORY_LIMITS.depth){warn(DEPTH_WARNING);return}
      const dict=dictionary(raw,warn);if(!dict)return
      if(activeResources.has(dict)){warn(DEPTH_WARNING);return}
      if(seenResources.has(dict))return;seenResources.add(dict);activeResources.add(dict)
      for(const [,fontRaw] of entries(dict,'Font',warn)){
        if(!budget())break
        const font=dictionary(fontRaw,warn);if(!font)continue
        const item=record(maps.fonts,report.fonts,font,fontRaw,page,warn,base=>{const subtype=knownName(field(font,'Subtype',warn),FONT_TYPES);return {...base,subtype,embedding:embedding(font,subtype,warn,budget)}})
        if(item){add(page.fonts,item.id);if(item.embedding==='unknown'||item.subtype==='unknown')warn('A font type or embedding declaration is unknown.')}
      }
      for(const key of OTHER_RESOURCES){for(const [,value] of entries(dict,key,warn)){
        if(!budget())break
        page.otherResources[key]++
        if(key==='Properties')layer(value,false,page,warn,budget)
      }}
      for(const [,xRaw] of entries(dict,'XObject',warn)){
        if(!budget())break
        const obj=resolve(xRaw,warn)
        if(!(obj instanceof PDFRawStream)){warn(UNRESOLVED);continue}
        const type=knownName(field(obj.dict,'Subtype',warn),['Image','Form','PS'])
        if(obj.dict.has(N('OC')))layer(obj.dict.get(N('OC'),true),false,page,warn,budget,0,true)
        if(type==='Image')image(xRaw,page,warn,budget,seenImages,activeImages,depth)
        else if(type==='Form'){
          if(activeForms.has(obj)){warn(DEPTH_WARNING);continue}
          if(seenForms.has(obj))continue;seenForms.add(obj);activeForms.add(obj);page.forms++
          const nested=obj.dict.get(N('Resources'),true)
          if(nested!==undefined)resources(nested,depth+1)
          else warn('A Form XObject has no explicit resources; its content and inherited usage were not inspected.')
          activeForms.delete(obj)
        }else warn('An unsupported XObject subtype was not inspected.')
      }
      activeResources.delete(dict)
    }
    // Walk the inheritable Resources entry with a bounded parent traversal.
    let leaf:PDFDict|undefined=pages[i].node
    const parents=new Set<PDFDict>()
    for(let depth=0;leaf;depth++){
      if(!budget())break
      if(depth>INVENTORY_LIMITS.depth||parents.has(leaf)){warn(DEPTH_WARNING);break}
      parents.add(leaf)
      if(leaf.has(N('Resources'))){resources(leaf.get(N('Resources'),true),0);break}
      leaf=dictionary(leaf.get(N('Parent'),true),warn)
    }
    const annotationArray=field(pages[i].node,'Annots',warn)
    if(annotationArray instanceof PDFArray){for(let j=0;j<annotationArray.size();j++){
      if(!budget())break
      const raw=annotationArray.get(j),obj=dictionary(raw,warn);if(!obj)continue
      const item=record(maps.annotations,report.annotations,obj,raw,page,warn,base=>({...base,subtype:knownName(field(obj,'Subtype',warn),ANNOTATIONS)}))
      if(item){add(page.annotations,item.id);if(item.subtype==='unknown')warn('An annotation subtype is unknown.')}
      if(obj.has(N('OC')))layer(obj.get(N('OC'),true),false,page,warn,budget,0,true)
    }}else if(pages[i].node.has(N('Annots')))warn(UNRESOLVED)
    progress((i+1)/pages.length)
    await new Promise(resolve=>setTimeout(resolve,0))
  }
  if(report.layers.some(item=>!item.registered))docWarning('A referenced optional-content group was not found in the catalog registration list.')
  check();return report
}

export function startDocumentInventory(input:DocumentInfoInput,events:JobEvents={}){
  return runJob('doc-info-inventory',{file:{...input.file}},async(request,ctx):Promise<InventoryResult>=>{
    validateFile(request.file.displayName,request.file.bytes,'pdf')
    const controller=new AbortController(),timer=setInterval(()=>{if(ctx.isCancelled())controller.abort()},20)
    const check=()=>{if(ctx.isCancelled())throw new CancelledError()}
    try{
      const reader=await openDocument(request.file.bytes,{strict:true,quiet:true,signal:controller.signal}) as Awaited<ReturnType<typeof openDocument>>&Pick<PDFDocumentProxy,'getMetadata'>
      let count:number,version='unknown'
      try{count=reader.numPages;if(count<1)throw toolError('E-INPUT-03','The PDF has no readable pages.','retry-file');const info=(await reader.getMetadata()).info as Record<string,unknown>;if(typeof info.PDFFormatVersion==='string'&&/^\d\.\d$/.test(info.PDFFormatVersion))version=info.PDFFormatVersion
        if(info.EncryptFilterName!==null)throw toolError('E-INPUT-02','Encrypted PDF inventory is unavailable.','retry-file')
      }finally{await reader.destroy()}
      // Read-only parse: retain unresolved graphs for bounded partial inventory; never save or mutate.
      check();let pdf:PDFDocument
      try{pdf=await PDFDocument.load(toOffsetZeroU8(request.file.bytes),{updateMetadata:false,ignoreEncryption:false,throwOnInvalidObject:false})}catch{throw toolError('E-INPUT-03','This file could not be read as a PDF.','retry-file')}
      check()
      const report=await scan(pdf,count,version,check,fraction=>ctx.reportProgress(.15+.75*fraction,'Inspecting declared page resources…'))
      // Fixed output name and controlled labels only; never export the input filename or arbitrary PDF strings.
      const output=await verifyOutput({name:'pdf-object-inventory.txt',mimeType:'text/plain',bytes:new TextEncoder().encode(JSON.stringify(report,null,2)+'\n')})
      check();return {report,output}
    }finally{clearInterval(timer)}
  },events)
}
