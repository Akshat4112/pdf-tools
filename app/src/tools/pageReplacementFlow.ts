/** Narrow local slot replacement. No remapping, general graph copy, or sanitization. */
import * as lib from 'pdf-lib'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { loadWritable } from '../engines/pdflib'
import { assertDeleteCopySupported, assertPageCopyGraph } from '../engines/pageCopyGuard'
import { inspectPdfNavigation, type DocumentNavigation } from '../engines/pdfNavigation'
import { openDocument } from '../engines/pdfjs'
import { independentContentEvidence, MAX_DOCUMENT_EVIDENCE } from '../engines/pdfRewriteSafety'
import { inspectPageLabels } from './pageLabelFlow'
import { previewPageLabels } from './pageLabelPlan'
import { validateFile } from '../validation/validate'
import { verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { CancelledError, runJob, type JobEvents } from '../jobs/orchestrator'
import { toolError } from '../registry'

type Reader=PDFDocumentProxy&{destroy():Promise<void>}
const N=lib.PDFName.of
export const REPLACEMENT_LIMITS={bytes:8*1024*1024,output:12*1024*1024,pages:8,side:900,entries:100,streamBytes:2*1024*1024}
export interface ReplacementFile{displayName:string;bytes:Uint8Array}
export interface ReplacementMapping{slot:number;donor:number}
type Geometry={media:number[];crop:number[];rotation:number}
export interface ReplacementRow extends ReplacementMapping {label:string;original:Geometry;replacement:Geometry;bookmarks:number;links:number}
export interface ReplacementPlan {targetPages:number;donorPages:number;rows:ReplacementRow[];labels:string[];bookmarks:number;links:number}
export interface ReplacementInput {target:ReplacementFile;donor:ReplacementFile;mapping:string;reviewedPlan?:ReplacementPlan}
export interface ReplacementResult{plan:ReplacementPlan;output?:VerifiedOutput}
const unsupported=()=>toolError('E-CONFIG-01','Use small unsigned ordinary text/vector PDFs with supported standard fonts, simple page labels and direct full-page local links/bookmarks only. No copy was prepared.','retry-file')
const invalid=()=>toolError('E-CONFIG-01','Enter distinct target slots and distinct donor page numbers, one mapping per line.','fix-field')
const failed=()=>toolError('E-OUT-01','The replacement did not pass page or navigation readback. No copy was prepared.','retry-job')
const allowed=(dict:lib.PDFDict,keys:readonly string[])=>dict.keys().every(k=>keys.includes(k.decodeText()))
const get=(d:lib.PDFDict,key:string)=>d.lookup(N(key))
const pageKeys=['Type','Parent','Resources','Contents','MediaBox','CropBox','Rotate','Annots'] as const
const treeKeys=['Type','Parent','Kids','Count','Resources','MediaBox','CropBox','Rotate'] as const
const fonts=new Set(['Courier','Courier-Bold','Courier-Oblique','Courier-BoldOblique','Helvetica','Helvetica-Bold','Helvetica-Oblique','Helvetica-BoldOblique','Times-Roman','Times-Bold','Times-Italic','Times-BoldItalic','Symbol','ZapfDingbats'])
const encodings=new Set(['WinAnsiEncoding','MacRomanEncoding','StandardEncoding','SymbolEncoding','ZapfDingbatsEncoding'])
const rect=(r:{x:number;y:number;width:number;height:number})=>[r.x,r.y,r.width,r.height]
function geometry(p:lib.PDFPage):Geometry{
 const media=rect(p.getMediaBox()),crop=rect(p.getCropBox()),rotation=p.getRotation().angle
 if(![...media,...crop].every(n=>Number.isFinite(n)&&Math.abs(n)<=3600)||media[2]<=0||media[3]<=0||crop[2]<=0||crop[3]<=0||media[2]>REPLACEMENT_LIMITS.side||media[3]>REPLACEMENT_LIMITS.side||crop[0]<media[0]||crop[1]<media[1]||crop[0]+crop[2]>media[0]+media[2]||crop[1]+crop[3]>media[1]+media[3]||![0,90,180,270].includes(rotation))throw unsupported()
 return {media,crop,rotation}
}
function resourceEvidence(value:lib.PDFObject|undefined):string{
 if(!(value instanceof lib.PDFDict)||!allowed(value,['Font','XObject','ExtGState','Pattern','Shading','Properties','ColorSpace','ProcSet']))throw unsupported()
 // Only standard Type1 fonts and ordinary text/vector page material. No images,
 // form XObjects, custom font programs or advanced drawing resources in this slice.
 for(const name of ['XObject','ExtGState','Pattern','Shading','Properties','ColorSpace'])if(value.has(N(name))){const d=get(value,name);if(!(d instanceof lib.PDFDict)||d.keys().length)throw unsupported()}
 if(value.has(N('ProcSet'))){const a=get(value,'ProcSet');if(!(a instanceof lib.PDFArray)||a.size()>2||a.asArray().some(v=>v!==N('PDF')&&v!==N('Text')))throw unsupported()}
 const f=get(value,'Font'),out:string[][]=[]
 if(value.has(N('Font'))){if(!(f instanceof lib.PDFDict)||f.keys().length>32)throw unsupported();for(const [key] of f.entries()){
  const d=f.lookup(key);if(!(d instanceof lib.PDFDict)||!allowed(d,['Type','Subtype','BaseFont','Encoding'])||get(d,'Type')!==N('Font')||get(d,'Subtype')!==N('Type1'))throw unsupported()
  const b=get(d,'BaseFont'),e=get(d,'Encoding');if(!(b instanceof lib.PDFName)||!fonts.has(b.decodeText())||(e!==undefined&&(!(e instanceof lib.PDFName)||!encodings.has(e.decodeText()))))throw unsupported()
  out.push([key.decodeText(),b.decodeText(),e?.toString()??''])
 }}
 return JSON.stringify(out.sort((a,b)=>a[0].localeCompare(b[0])))
}
function streamEvidence(doc:lib.PDFDocument,p:lib.PDFPage){
 const value=doc.context.lookup(p.node.get(N('Contents'))),parts=value instanceof lib.PDFArray?value.asArray().map(x=>doc.context.lookup(x)):[value]
 if(!parts.length||parts.length>64)throw unsupported()
 let total=0;return parts.map(x=>{
  if(!(x instanceof lib.PDFRawStream)||!allowed(x.dict,['Length','Filter'])||(x.dict.has(N('Filter'))&&get(x.dict,'Filter')!==N('FlateDecode')))throw unsupported()
  const bytes=x.getContents();total+=bytes.length;if(total>REPLACEMENT_LIMITS.streamBytes)throw unsupported();return bytes.slice()
 })
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
function sameStreams(a:Uint8Array[],b:Uint8Array[]){return a.length===b.length&&a.every((x,i)=>x.length===b[i].length&&x.every((v,j)=>v===b[i][j]))}
function material(doc:lib.PDFDocument,p:lib.PDFPage){return{geometry:geometry(p),resources:resourceEvidence(doc.context.lookup(p.node.getInheritableAttribute(N('Resources')))),streams:streamEvidence(doc,p)}}
function validateTree(doc:lib.PDFDocument){
 const root=doc.catalog.get(N('Pages')),seen=new Set<string>(),leaves:string[]=[]
 function walk(ref:lib.PDFObject|undefined,parent?:lib.PDFRef,depth=0):number{
  if(!(ref instanceof lib.PDFRef)||depth>16||seen.has(ref.tag)||seen.size>64)throw unsupported();seen.add(ref.tag)
  const node=doc.context.lookup(ref);if(!(node instanceof lib.PDFDict))throw unsupported()
  if(parent?node.get(N('Parent'))?.toString()!==parent.tag:node.has(N('Parent')))throw unsupported()
  if(node.has(N('Resources')))resourceEvidence(get(node,'Resources'))
  if(node instanceof lib.PDFPageLeaf){if(!allowed(node,pageKeys))throw unsupported();leaves.push(ref.tag);return 1}
  if(!(node instanceof lib.PDFPageTree)||!allowed(node,treeKeys))throw unsupported()
  const kids=get(node,'Kids'),count=get(node,'Count');if(!(kids instanceof lib.PDFArray)||!kids.size()||kids.size()>REPLACEMENT_LIMITS.pages||!(count instanceof lib.PDFNumber))throw unsupported()
  let tally=0;for(const child of kids.asArray())tally+=walk(child,ref,depth+1)
  if(tally!==count.asNumber())throw unsupported();return tally
 }
 if(walk(root)!==doc.getPageCount()||!same(leaves,doc.getPages().map(p=>p.ref.tag))||doc.context.enumerateIndirectObjects().filter(([,v])=>v instanceof lib.PDFPageLeaf).length!==leaves.length)throw unsupported()
}
function directFit(doc:lib.PDFDocument,raw:lib.PDFObject|undefined){const a=doc.context.lookup(raw);if(!(a instanceof lib.PDFArray)||a.size()!==2||!(a.get(0) instanceof lib.PDFRef)||a.lookup(1)!==N('Fit')||!doc.getPages().some(p=>p.ref.tag===a.get(0).toString()))throw unsupported()}
function assertNoUnsupportedDeclaredObjects(doc:lib.PDFDocument,knownDestinations:ReadonlySet<lib.PDFDict>,knownLinks:ReadonlySet<lib.PDFDict>){
 const pending=doc.context.enumerateIndirectObjects().map(([,o])=>o),seen=new Set<lib.PDFObject>()
 while(pending.length){const o=pending.pop()!;if(seen.has(o))continue;seen.add(o);if(seen.size>50000||pending.length>50000)throw unsupported()
  if(o instanceof lib.PDFStream)pending.push(o.dict)
  else if(o instanceof lib.PDFArray){for(const v of o.asArray())if(!(v instanceof lib.PDFRef))pending.push(v)}
  else if(o instanceof lib.PDFDict){if((o.has(N('Dest'))&&!knownDestinations.has(o))||((get(o,'Type')===N('Annot')||get(o,'Subtype')===N('Link'))&&!knownLinks.has(o)))throw unsupported();if(['AA','OpenAction','A','JS','JavaScript','Names','Dests','AF','OC','OCProperties','AcroForm','FT','StructTreeRoot','StructParent','StructParents','UserUnit','Group','EmbeddedFiles'].some(key=>o.has(N(key))))throw unsupported()
   if(['/Widget','/FileAttachment','/RichMedia','/Screen','/Movie','/Sound'].includes(get(o,'Subtype')?.toString()??'')||['/OCG','/OCMD','/Action','/Filespec','/EmbeddedFile'].includes(get(o,'Type')?.toString()??''))throw unsupported()
   for(const [,v] of o.entries())if(!(v instanceof lib.PDFRef))pending.push(v)
  }
 }
}
function checkLabels(doc:lib.PDFDocument){
 if(!doc.catalog.has(N('PageLabels')))return
 const d=doc.catalog.lookup(N('PageLabels'));if(!(d instanceof lib.PDFDict)||!allowed(d,['Nums']))throw unsupported()
 const nums=get(d,'Nums');if(!(nums instanceof lib.PDFArray)||!nums.size()||nums.size()%2||nums.size()>2*REPLACEMENT_LIMITS.pages)throw unsupported()
 for(let i=0;i<nums.size();i+=2){const n=nums.lookup(i),v=nums.lookup(i+1);if(!(n instanceof lib.PDFNumber)||!(v instanceof lib.PDFDict)||!allowed(v,['Type','S','P','St']))throw unsupported()}
}
function checkNavigationGraph(doc:lib.PDFDocument,slots:ReadonlySet<number>){
 const rootRaw=doc.catalog.get(N('Outlines')),visited=new Set<string>(),annotSeen=new Set<lib.PDFDict>(),knownDestinations=new Set<lib.PDFDict>()
 if(rootRaw){if(!(rootRaw instanceof lib.PDFRef))throw unsupported();const root=doc.context.lookup(rootRaw);if(!(root instanceof lib.PDFDict)||!allowed(root,['Type','First','Last','Count'])||get(root,'Type')!==N('Outlines'))throw unsupported()
  // Require a coherent explicit sibling tree, not just destinations reached by
  // following First/Next. Count refers to visible descendants when expanded;
  // a negative non-leaf count represents the same descendants when collapsed.
  const countOf=(d:lib.PDFDict)=>{if(!d.has(N('Count')))return undefined;const count=get(d,'Count');if(!(count instanceof lib.PDFNumber)||!Number.isSafeInteger(count.asNumber())||Math.abs(count.asNumber())>REPLACEMENT_LIMITS.entries)throw unsupported();return count.asNumber()}
  const sameRef=(raw:lib.PDFObject|undefined,expected:lib.PDFRef)=>raw instanceof lib.PDFRef&&raw.tag===expected.tag
  const walkChildren=(parent:lib.PDFDict,parentRef:lib.PDFRef,depth:number):number=>{
   const first=parent.get(N('First')),last=parent.get(N('Last'))
   if(!parent.has(N('First'))&&!parent.has(N('Last')))return 0
   if(!(first instanceof lib.PDFRef)||!(last instanceof lib.PDFRef)||depth>12)throw unsupported()
   let ref:lib.PDFRef=first,previous:lib.PDFRef|undefined,visible=0
   for(;;){
    if(visited.has(ref.tag)||visited.size>=REPLACEMENT_LIMITS.entries)throw unsupported();visited.add(ref.tag)
    const d=doc.context.lookup(ref);if(!(d instanceof lib.PDFDict)||!allowed(d,['Title','Parent','Dest','First','Last','Next','Prev','Count'])||!sameRef(d.get(N('Parent')),parentRef)||(previous?!sameRef(d.get(N('Prev')),previous):d.has(N('Prev'))))throw unsupported()
    directFit(doc,d.get(N('Dest')));knownDestinations.add(d)
    const children=walkChildren(d,ref,depth+1),count=countOf(d)
    if(children===0?(count!==undefined&&count!==0):(count===undefined||Math.abs(count)!==children))throw unsupported()
    visible+=1+(count!==undefined&&count>0?children:0)
    if(!d.has(N('Next'))){if(!sameRef(ref,last))throw unsupported();break}
    const next=d.get(N('Next'));if(!(next instanceof lib.PDFRef))throw unsupported();previous=ref;ref=next
   }
   return visible
  }
  const visible=walkChildren(root,rootRaw,0),count=countOf(root)
  if(visible===0?(count!==undefined&&count!==0):count!==visible)throw unsupported()
 }
 for(const [i,p] of doc.getPages().entries()){
  if(!p.node.has(N('Annots')))continue;const a=get(p.node,'Annots');if(!(a instanceof lib.PDFArray)||a.size()>REPLACEMENT_LIMITS.entries||(a.size()>0&&slots.has(i+1)))throw unsupported()
  for(const raw of a.asArray()){const d=doc.context.lookup(raw);if(!(d instanceof lib.PDFDict)||annotSeen.has(d)||annotSeen.size>=REPLACEMENT_LIMITS.entries||!allowed(d,['Type','Subtype','P','Rect','Border','Dest'])||get(d,'Subtype')!==N('Link')||(d.has(N('Type'))&&get(d,'Type')!==N('Annot'))||(d.has(N('P'))&&d.get(N('P'))?.toString()!==p.ref.tag))throw unsupported();annotSeen.add(d);directFit(doc,d.get(N('Dest')));knownDestinations.add(d)
   const r=get(d,'Rect'),crop=p.getCropBox();if(!(r instanceof lib.PDFArray)||r.size()!==4)throw unsupported();const coords=r.asArray().map(x=>x instanceof lib.PDFNumber?x.asNumber():NaN);const [x0,y0,x1,y1]=coords;if(!coords.every(Number.isFinite)||x0<crop.x||y0<crop.y||x1>crop.x+crop.width||y1>crop.y+crop.height||x0>=x1||y0>=y1)throw unsupported()
  }
 }
 return {knownDestinations,knownLinks:annotSeen}
}
function parseMapping(text:string,target:number,donor:number){
 if(text.length>256)throw invalid();const lines=text.trim().split(/\r?\n/),rows:ReplacementMapping[]=[];const a=new Set<number>(),b=new Set<number>()
 for(const line of lines){const match=/^\s*([1-9]\d?)\s*:\s*([1-9]\d?)\s*$/.exec(line);if(!match)throw invalid();const slot=Number(match[1]),d=Number(match[2]);if(slot>target||d>donor||a.has(slot)||b.has(d))throw invalid();a.add(slot);b.add(d);rows.push({slot,donor:d})}
 if(!rows.length||rows.length>REPLACEMENT_LIMITS.pages)throw invalid();return rows.sort((a,b)=>a.slot-b.slot)
}
async function independentNav(reader:PDFDocumentProxy){
 const target=async(dest:unknown)=>{if(!Array.isArray(dest)||dest.length!==2||!dest[0]||typeof dest[0]!=='object'||dest[1]?.name!=='Fit')throw unsupported();return(await reader.getPageIndex(dest[0]))+1}
 const outline:{title:string;depth:number;page:number}[]=[],links:{page:number;target:number;rect:number[]}[]=[]
 const walk=async(nodes:NonNullable<Awaited<ReturnType<PDFDocumentProxy['getOutline']>>>,depth:number)=>{for(const n of nodes){if(outline.length>=REPLACEMENT_LIMITS.entries||depth>12||n.url||n.unsafeUrl)throw unsupported();outline.push({title:n.title,depth,page:await target(n.dest)});await walk(n.items,depth+1)}}
 await walk(await reader.getOutline()??[],0)
 for(let i=1;i<=reader.numPages;i++){const p=await reader.getPage(i);try{const a=await p.getAnnotations();for(const k of a){if(k.subtype!=='Link'||links.length>=REPLACEMENT_LIMITS.entries||!Array.isArray(k.rect))throw unsupported();links.push({page:i,target:await target(k.dest),rect:k.rect})}}finally{p.cleanup()}}
 return {outline,links,labels:await reader.getPageLabels()}
}
function navExpected(nav:DocumentNavigation,labels:string[]|null){return {outline:nav.bookmarks.map(x=>{if(x.target.kind!=='page'||x.target.view!=='Fit')throw unsupported();return {title:x.title,depth:x.depth,page:x.target.page}}),links:nav.links.map(x=>{if(x.target.kind!=='page'||x.target.view!=='Fit')throw unsupported();return{page:x.page,target:x.target.page,rect:x.rect}}),labels}}
const imageOps=new Set(Object.entries(OPS).filter(([name])=>/image|formXObject|shadingFill|beginGroup|setGState/i.test(name)).map(([,v])=>v))
async function evidence(reader:PDFDocumentProxy,check:()=>void){const out:{geometry:string;content:string}[]=[];let total=0
 for(let i=1;i<=reader.numPages;i++){check();const p=await reader.getPage(i);try{if(p.userUnit!==1||![0,90,180,270].includes(p.rotate))throw unsupported();const ops=await p.getOperatorList({intent:'display',annotationMode:0});check();if(ops.fnArray.length>20000||ops.fnArray.some(x=>imageOps.has(x)))throw unsupported();const content=await independentContentEvidence(p as PDFPageProxy,check);total+=content.length;if(total>MAX_DOCUMENT_EVIDENCE)throw unsupported();out.push({geometry:JSON.stringify([p.view,p.rotate,p.userUnit]),content})}finally{p.cleanup()}}
 return out
}
async function inspect(input:ReplacementInput,signal:AbortSignal,check:()=>void){
 if(input.target.bytes.length+input.donor.bytes.length>REPLACEMENT_LIMITS.bytes)throw toolError('E-INPUT-04','Choose two PDFs totaling at most 8 MiB.','show-limits')
 validateFile(input.target.displayName,input.target.bytes,'pdf');validateFile(input.donor.displayName,input.donor.bytes,'pdf')
 const a=await loadWritable(input.target.bytes,{updateMetadata:false}),b=await loadWritable(input.donor.bytes,{updateMetadata:false});check()
 if(!a.getPageCount()||!b.getPageCount()||a.getPageCount()>REPLACEMENT_LIMITS.pages||b.getPageCount()>REPLACEMENT_LIMITS.pages||!allowed(a.catalog,['Type','Pages','Outlines','PageLabels','Version','Lang','PageLayout','PageMode'])||!allowed(b.catalog,['Type','Pages','Version','Lang']))throw unsupported()
 const map=parseMapping(input.mapping,a.getPageCount(),b.getPageCount()),slots=new Set(map.map(x=>x.slot))
 validateTree(a);validateTree(b);checkLabels(a);const graph=checkNavigationGraph(a,slots);assertNoUnsupportedDeclaredObjects(a,graph.knownDestinations,graph.knownLinks);assertNoUnsupportedDeclaredObjects(b,new Set(),new Set())
 for(const p of b.getPages()){if(p.node.has(N('Annots'))){const v=get(p.node,'Annots');if(!(v instanceof lib.PDFArray)||v.size())throw unsupported()}}
 assertDeleteCopySupported(b,lib);assertPageCopyGraph(b,map.map(x=>x.donor-1),lib);check()
 const am=a.getPages().map(p=>material(a,p)),bm=b.getPages().map(p=>material(b,p))
 const nav=await inspectPdfNavigation(input.target.bytes),labelSections=await inspectPageLabels(input.target,signal),labels=previewPageLabels(labelSections.sections,a.getPageCount())
 const expectedNav=navExpected(nav,a.catalog.has(N('PageLabels'))?labels:null)
 let x:Reader|undefined,y:Reader|undefined
 try{x=await openDocument(input.target.bytes,{strict:true,quiet:true,signal,maxPages:REPLACEMENT_LIMITS.pages,maxBytes:REPLACEMENT_LIMITS.bytes}) as unknown as Reader;y=await openDocument(input.donor.bytes,{strict:true,quiet:true,signal,maxPages:REPLACEMENT_LIMITS.pages,maxBytes:REPLACEMENT_LIMITS.bytes}) as unknown as Reader
  if(x.numPages!==a.getPageCount()||y.numPages!==b.getPageCount()||!same(await independentNav(x),expectedNav)||!same(await independentNav(y),{outline:[],links:[],labels:null}))throw unsupported()
  const ae=await evidence(x,check),be=await evidence(y,check),plan:ReplacementPlan={targetPages:a.getPageCount(),donorPages:b.getPageCount(),labels,bookmarks:nav.bookmarks.length,links:nav.links.length,rows:map.map(m=>({...m,label:labels[m.slot-1],original:am[m.slot-1].geometry,replacement:bm[m.donor-1].geometry,bookmarks:nav.bookmarks.filter(n=>n.target.kind==='page'&&n.target.page===m.slot).length,links:nav.links.filter(n=>n.target.kind==='page'&&n.target.page===m.slot).length}))}
  return {a,b,map,am,bm,ae,be,plan,nav,expectedNav}
 }finally{await Promise.all([x?.destroy(),y?.destroy()])}
}
export function startPageReplacement(input:ReplacementInput,events:JobEvents={}){
 const request={...input,target:{...input.target},donor:{...input.donor},reviewedPlan:input.reviewedPlan&&structuredClone(input.reviewedPlan)}
 return runJob('page-replacement',request,async(inp,ctx):Promise<ReplacementResult>=>{
  const controller=new AbortController(),timer=setInterval(()=>{if(ctx.isCancelled())controller.abort()},20),check=()=>{if(ctx.isCancelled())throw new CancelledError()}
  try{const s=await inspect(inp,controller.signal,check);check();if(!inp.reviewedPlan)return {plan:s.plan};if(!same(inp.reviewedPlan,s.plan))throw toolError('E-CONFIG-01','The reviewed mapping changed. Review it again.','fix-field')
   const pages=s.a.getPages(),refs=pages.map(p=>p.ref.tag),parents=pages.map(p=>p.node.get(N('Parent'))?.toString()),copies=await s.a.copyPages(s.b,s.map.map(x=>x.donor-1));check()
   for(const [i,m] of s.map.entries()){const dest=pages[m.slot-1],copy=copies[i],g=s.bm[m.donor-1].geometry
    for(const key of ['Contents','Resources']){const raw=copy.node.get(N(key));if(!raw)throw failed();dest.node.set(N(key),raw)}
    dest.setMediaBox(g.media[0],g.media[1],g.media[2],g.media[3]);dest.setCropBox(g.crop[0],g.crop[1],g.crop[2],g.crop[3]);dest.setRotation(lib.degrees(g.rotation));if(!s.a.context.delete(copy.ref))throw failed()
   }
   const bytes=await s.a.save({updateFieldAppearances:false});check();if(bytes.length>REPLACEMENT_LIMITS.output)throw failed()
   const read=await loadWritable(bytes,{updateMetadata:false}),actual=read.getPages();if(read.context.enumerateIndirectObjects().filter(([,v])=>v instanceof lib.PDFPageLeaf).length!==actual.length||!same(actual.map(p=>p.ref.tag),refs)||!same(actual.map(p=>p.node.get(N('Parent'))?.toString()),parents)||!same(await inspectPdfNavigation(bytes),s.nav))throw failed()
   try{checkNavigationGraph(read,new Set(s.map.map(m=>m.slot)))}catch{throw failed()}
   const expected=s.am.slice(),expectedEvidence=s.ae.slice();for(const m of s.map){expected[m.slot-1]=s.bm[m.donor-1];expectedEvidence[m.slot-1]=s.be[m.donor-1]}
   for(const [i,p] of actual.entries()){check();const v=material(read,p),w=expected[i];if(!same(v.geometry,w.geometry)||v.resources!==w.resources||!sameStreams(v.streams,w.streams))throw failed()}
   const reader=await openDocument(bytes,{strict:true,quiet:true,signal:controller.signal,maxPages:REPLACEMENT_LIMITS.pages,maxBytes:REPLACEMENT_LIMITS.output}) as unknown as Reader
   try{if(reader.numPages!==s.a.getPageCount()||!same(await independentNav(reader),s.expectedNav)||!same(await evidence(reader,check),expectedEvidence))throw failed()}finally{await reader.destroy()}
   check();const output=await verifyOutput({name:'replaced-pages.pdf',mimeType:'application/pdf',bytes,expectedPages:s.a.getPageCount()});check();return {plan:s.plan,output}
  }finally{clearInterval(timer)}
 },{...events,timeoutMs:60_000})
}
