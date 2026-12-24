import { PDFArray,PDFDict,PDFHexString,PDFName,PDFNull,PDFNumber,PDFRef,PDFString,type PDFDocument,type PDFObject } from 'pdf-lib'
import type { PDFDocumentProxy,PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'

/** A narrow comparison of two readers' declared order, never real reading order. */
export const ORDER_LIMITS={pages:32,nodes:2000,visits:12000,depth:24,strings:1024,refsPerPage:1000} as const
const N=PDFName.of
export type ReadingOrderStatus='not-declared'|'compared'|'partial'|'unsupported'
export interface ReadingOrderReport {
 status:ReadingOrderStatus
 pagesWithDeclaredReferences:number|null
 matchingPages:number
 differingPages:number
 unavailablePages:number
 pagesWithoutDeclaredReferences:number|null
}
interface PlanPage {number:number;refPrefix:string;refs:number[];structParents?:number}
interface Plan {status:'not-declared'|'supported'|'unsupported';pages:PlanPage[]}
const standardRoles=new Set('Document Part Art Sect Div BlockQuote Caption TOC TOCI Index NonStruct Private P H H1 H2 H3 H4 H5 H6 L LI Lbl LBody Table TR TH TD THead TBody TFoot Span Quote Note Reference BibEntry Code Link Annot Ruby RB RT RP Warichu WT WP Figure Formula Form'.split(' '))
const allowedRoot=new Set(['/Type','/K','/ParentTree','/ParentTreeNextKey'])
const allowedElement=new Set(['/Type','/S','/P','/Pg','/K','/Alt','/Lang','/ActualText'])
const allowedParentTree=new Set(['/Nums'])
const validNumber=(v:PDFObject|undefined):v is PDFNumber=>v instanceof PDFNumber&&Number.isSafeInteger(v.asNumber())&&v.asNumber()>=0
const only=(v:PDFDict,allowed:Set<string>)=>v.keys().every(k=>allowed.has(k.toString()))
const sameRef=(a:PDFObject|undefined,b:PDFRef)=>a instanceof PDFRef&&a.tag===b.tag
const result=(status:ReadingOrderStatus):ReadingOrderReport=>({status,pagesWithDeclaredReferences:0,matchingPages:0,differingPages:0,unavailablePages:0,pagesWithoutDeclaredReferences:0})

/** Preflight before invoking getStructTree, which can inspect annotations and
 * structure attributes/attachment-backed MathML in more general documents.
 * Support only indirect standard-role nodes with explicit parent ownership,
 * local numeric MCIDs and a flat bounded ParentTree; refuse all other graphs. */
function plan(pdf:PDFDocument,check:()=>void):Plan {
 const unsupported:Plan={status:'unsupported',pages:[]}
 if(!pdf.catalog.has(N('StructTreeRoot')))return {status:'not-declared',pages:[]}
 const rawRoot=pdf.catalog.get(N('StructTreeRoot'),true),root=pdf.context.lookup(rawRoot)
 if(!(rawRoot instanceof PDFRef)||!(root instanceof PDFDict)||root.lookup(N('Type'))!==N('StructTreeRoot')||!only(root,allowedRoot))return unsupported
 if(root.has(N('ParentTreeNextKey'))&&!validNumber(root.lookup(N('ParentTreeNextKey'))))return unsupported
 const pages:PlanPage[]=[],byRef=new Map<string,PlanPage>(),parentKeys=new Set<number>(),pageTreeRoot=pdf.catalog.get(N('Pages'),true)
 if(!(pageTreeRoot instanceof PDFRef))return unsupported
 let visits=0,nodes=0
 const charge=(depth:number)=>{check();return ++visits<=ORDER_LIMITS.visits&&depth<=ORDER_LIMITS.depth}
 for(const [index,p] of pdf.getPages().entries()){
  if(!charge(0))return unsupported
  const annots=p.node.lookup(N('Annots'))
  if(p.node.has(N('Annots'))&&(!(annots instanceof PDFArray)||annots.size()!==0))return unsupported
  // PDF.js uses inheritable Annots when preparing its structure tree. Refuse
  // nonstandard ancestor annotation declarations, even if an empty leaf claims
  // to override them; validate the bounded chain reaches the catalog page tree.
  const ancestry=new Set<string>();let parent=p.node.get(N('Parent'),true),depth=0
  for(;;){
   if(!charge(++depth)||!(parent instanceof PDFRef)||ancestry.has(parent.tag))return unsupported
   ancestry.add(parent.tag);const node=pdf.context.lookup(parent)
   if(!(node instanceof PDFDict)||node.lookup(N('Type'))!==N('Pages')||node.has(N('Annots')))return unsupported
   const next=node.get(N('Parent'),true)
   if(parent.tag===pageTreeRoot.tag){if(next!==undefined)return unsupported;break}
   parent=next
  }
  const key=p.node.lookup(N('StructParents'))
  if(p.node.has(N('StructParents'))&&(!validNumber(key)||parentKeys.has(key.asNumber())))return unsupported
  const page={number:index+1,refPrefix:`p${p.ref.objectNumber}R${p.ref.generationNumber||''}_mc`,refs:[],...(validNumber(key)?{structParents:key.asNumber()}: {})}
  if(page.structParents!==undefined)parentKeys.add(page.structParents)
  pages.push(page);byRef.set(p.ref.tag,page)
 }
 const seen=new Set<PDFObject>(),nodeRefs=new Set<string>(),refSets=new Map<number,Set<number>>()
 function inspect(raw:PDFObject|undefined,parent:PDFRef,page:PlanPage|undefined,depth:number):boolean {
  if(raw===undefined)return true
  if(!charge(depth))return false
  const v=pdf.context.lookup(raw)
  if(v instanceof PDFArray){if(seen.has(v)||v.size()>ORDER_LIMITS.visits-visits)return false;seen.add(v);for(let i=0;i<v.size();i++)if(!inspect(v.get(i),parent,page,depth+1))return false;return true}
  if(validNumber(v)){
   if(!page||page.structParents===undefined||page.refs.length>=ORDER_LIMITS.refsPerPage)return false
   const n=v.asNumber(),ids=refSets.get(page.number)??new Set<number>();if(ids.has(n))return false;ids.add(n);refSets.set(page.number,ids);page.refs.push(n);return true
  }
  if(!(raw instanceof PDFRef)||!(v instanceof PDFDict)||seen.has(v)||++nodes>ORDER_LIMITS.nodes||!only(v,allowedElement)||v.lookup(N('Type'))!==N('StructElem')||!sameRef(v.get(N('P'),true),parent))return false
  seen.add(v);nodeRefs.add(raw.tag)
  const role=v.lookup(N('S'));if(!(role instanceof PDFName)||!standardRoles.has(role.decodeText()))return false
  if(v.has(N('Pg'))){const pg=v.get(N('Pg'),true);if(!(pg instanceof PDFRef)||!byRef.has(pg.tag))return false;page=byRef.get(pg.tag)}
  for(const name of ['Alt','Lang','ActualText'])if(v.has(N(name))){const value=v.lookup(N(name));if(!(value instanceof PDFString||value instanceof PDFHexString)||value.asBytes().length>ORDER_LIMITS.strings)return false}
  return inspect(v.get(N('K'),true),raw,page,depth+1)
 }
 if(!root.has(N('K'))||!inspect(root.get(N('K'),true),rawRoot,undefined,0))return unsupported
 const pt=root.lookup(N('ParentTree'));if(!(pt instanceof PDFDict)||!only(pt,allowedParentTree))return unsupported
 const nums=pt.lookup(N('Nums'));if(!(nums instanceof PDFArray)||nums.size()%2!==0||nums.size()>ORDER_LIMITS.visits-visits)return unsupported
 let previous=-1
 for(let i=0;i<nums.size();i+=2){
  if(!charge(1)||!charge(1))return unsupported
  const key=nums.lookup(i),value=nums.lookup(i+1)
  if(!validNumber(key)||key.asNumber()<=previous||!parentKeys.has(key.asNumber())||!(value instanceof PDFArray)||value.size()>ORDER_LIMITS.visits-visits)return unsupported
  previous=key.asNumber()
  for(let j=0;j<value.size();j++){if(!charge(2))return unsupported;const item=value.get(j);if(item!==PDFNull&&(!(item instanceof PDFRef)||!nodeRefs.has(item.tag)))return unsupported}
 }
 return {status:'supported',pages}
}

/** Parse only IDs and child shapes from independent tree, never its raw strings.
 * The parser-returned alt/lang/table attributes are not retained or exported. */
function independentIds(tree:unknown,page:PlanPage,budget:{visits:number;nodes:number},check:()=>void):number[]|null {
 const ids:number[]=[],seen=new Set<object>()
 function walk(raw:unknown,depth:number):boolean {
  check();if(++budget.visits>ORDER_LIMITS.visits||depth>ORDER_LIMITS.depth||!raw||typeof raw!=='object'||seen.has(raw))return false
  seen.add(raw);const v=raw as Record<string,unknown>
  if(v.type==='content'){
   if(typeof v.id!=='string'||v.id.length>64||!v.id.startsWith(page.refPrefix)||ids.length>=ORDER_LIMITS.refsPerPage)return false
   const suffix=v.id.slice(page.refPrefix.length);if(!/^(0|[1-9][0-9]{0,15})$/.test(suffix)||!Number.isSafeInteger(Number(suffix)))return false
   ids.push(Number(suffix));return true
  }
  if(v.type!==undefined||typeof v.role!=='string'||!(depth===0?v.role==='Root':standardRoles.has(v.role))||!Array.isArray(v.children)||++budget.nodes>ORDER_LIMITS.nodes||v.children.length>ORDER_LIMITS.visits-budget.visits)return false
  for(const child of v.children)if(!walk(child,depth+1))return false
  return true
 }
 return walk(tree,0)?ids:null
}

export async function inspectDeclaredOrder(pdf:PDFDocument,native:PDFDocumentProxy,check:()=>void):Promise<ReadingOrderReport>{
 const p=plan(pdf,check)
 if(p.status==='not-declared')return {...result('not-declared'),pagesWithoutDeclaredReferences:pdf.getPageCount()}
 if(p.status==='unsupported')return {...result('unsupported'),pagesWithDeclaredReferences:null,pagesWithoutDeclaredReferences:null,unavailablePages:pdf.getPageCount()}
 const out=result('compared'),budget={visits:0,nodes:0};let inspected=0
 for(const page of p.pages){
  check()
  if(!page.refs.length){out.pagesWithoutDeclaredReferences=(out.pagesWithoutDeclaredReferences??0)+1;continue}
  out.pagesWithDeclaredReferences=(out.pagesWithDeclaredReferences??0)+1
  if(inspected>=ORDER_LIMITS.pages||budget.visits>=ORDER_LIMITS.visits||budget.nodes>=ORDER_LIMITS.nodes){out.unavailablePages++;continue}
  inspected++
  let proxy:PDFPageProxy|undefined
  try{proxy=await native.getPage(page.number);check();const tree=await proxy.getStructTree();check();const ids=independentIds(tree,page,budget,check)
   if(ids===null)out.unavailablePages++
   else if(ids.length===page.refs.length&&ids.every((id,i)=>id===page.refs[i]))out.matchingPages++
   else out.differingPages++
  }catch{check();out.unavailablePages++}finally{proxy?.cleanup()}
 }
 if(out.differingPages||out.unavailablePages)out.status='partial'
 if(!out.pagesWithDeclaredReferences)out.status='not-declared'
 return out
}
