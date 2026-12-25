import type {PDFDocumentProxy,PDFPageProxy} from 'pdfjs-dist/legacy/build/pdf.mjs'
import type {PDFDocument,PDFDict,PDFRef} from 'pdf-lib'
import {loadWritable} from '../engines/pdflib'
import {openDocument} from '../engines/pdfjs'
import {assertDeleteCopySupported,assertPageCopyGraph} from '../engines/pageCopyGuard'
import {inspectPdfNavigation,type NavigationTarget} from '../engines/pdfNavigation'
import {independentContentEvidence,MAX_DOCUMENT_EVIDENCE} from '../engines/pdfRewriteSafety'
import {CancelledError,runJob,type JobEvents} from '../jobs/orchestrator'
import {verifyOutput,type VerifiedOutput} from '../outputs/verify'
import {validateFile} from '../validation/validate'
import {toolError} from '../registry'
import {readableOutputStem} from '../security/fileNames'
import {planToc,TOC_LIMITS,type TocOptions,type TocPlan,type TocEntry} from './tocOutlinePlan'
export interface TocInput {file:{displayName:string;bytes:Uint8Array};options:TocOptions;reviewOnly?:boolean;reviewedPlan?:TocPlan}
export interface TocResult {plan:TocPlan;output?:VerifiedOutput}
const unsupported=()=>toolError('E-CONFIG-01','Use unsigned static PDF pages with no existing outline, annotations, named destinations or unsupported declared document structures. No copy was prepared.','retry-file')
const failed=()=>toolError('E-OUT-01','The new document did not pass independent page, TOC or navigation verification. No download was prepared.','retry-job')
const target=(page:number):NavigationTarget=>({kind:'page',page,view:'Fit',args:[]})
type Evidence={content:string;geometry:string}
const geometry=(p:PDFPageProxy)=>JSON.stringify([p.view,p.rotate,p.userUnit])
async function readEvidence(page:PDFPageProxy,check:()=>void):Promise<Evidence>{
  if(page.userUnit!==1||![0,90,180,270].includes(page.rotate))throw unsupported()
  return {content:await independentContentEvidence(page,check),geometry:geometry(page)}
}
async function inspect(input:TocInput,signal:AbortSignal,check:()=>void){
  if(input.file.bytes.length>TOC_LIMITS.bytes)throw toolError('E-INPUT-04','Choose one PDF up to 20 MiB.','reduce-scope')
  validateFile(input.file.displayName,input.file.bytes,'pdf')
  const doc=await loadWritable(input.file.bytes,{updateMetadata:false}),lib=await import('pdf-lib'),N=lib.PDFName.of
  assertDeleteCopySupported(doc,lib)
  const count=doc.getPageCount(),plan=planToc(count,input.options)
  if(doc.getPages().some(page=>{const raw=page.node.get(N('Annots')),value=raw&&doc.context.lookup(raw);return Boolean(raw&&(!(value instanceof lib.PDFArray)||value.size()>0))||['AA','AF','StructParents','Group','Dur','Trans'].some(key=>page.node.has(N(key))) }))throw unsupported()
  assertPageCopyGraph(doc,plan.order.map(page=>page-1),lib);check()
  const reader=await openDocument(input.file.bytes,{signal,strict:true,quiet:true,maxPages:TOC_LIMITS.pages,maxBytes:TOC_LIMITS.bytes}) as unknown as PDFDocumentProxy&{destroy():Promise<void>}
  const evidence:Evidence[]=[];let total=0
  try{if(reader.numPages!==count||(await reader.getOutline())?.length)throw unsupported()
    for(let i=1;i<=count;i++){check();const page=await reader.getPage(i);try{if((await page.getAnnotations()).length)throw unsupported();const item=await readEvidence(page,check);total+=item.content.length;if(total>MAX_DOCUMENT_EVIDENCE)throw unsupported();evidence.push(item)}finally{page.cleanup()}}
  }finally{await reader.destroy()}
  // Preview fit before accepting a reviewed plan, using the exact built-in font.
  const draft=await lib.PDFDocument.create(),font=await draft.embedFont(lib.StandardFonts.Helvetica)
  for(const entry of plan.entries)if(font.widthOfTextAtSize(entry.title,12)>500-entry.rect[0])throw toolError('E-CONFIG-01','A heading is too wide for the TOC row. Shorten it before generating.','fix-field')
  return {doc,lib,plan,evidence}
}
/** Write only the reviewed two-level generated tree in a newly-created document. Destinations are explicit local page references, never imported actions. The established navigation parser and independent PDF.js verify every target. */
function writeNavigation(out:PDFDocument,lib:typeof import('pdf-lib'),plan:TocPlan){
  const N=lib.PDFName.of,ctx=out.context,toc=out.getPage(0),root=ctx.obj({Type:'Outlines',Count:plan.entries.length}),rootRef=ctx.register(root)
  type Branch={node:PDFDict;ref:PDFRef;children:Branch[]}
  const top:Branch[]=[];let parent:Branch|undefined
  const links:PDFRef[]=[]
  for(const entry of plan.entries){
    const destination=ctx.obj([out.getPage(entry.outputPage-1).ref,N('Fit')])
    const node=ctx.obj({Title:lib.PDFHexString.fromText(entry.title),Dest:destination}),ref=ctx.register(node),branch={node,ref,children:[]}
    if(entry.level===1){top.push(branch);parent=branch}else parent!.children.push(branch)
    const link=ctx.obj({Type:'Annot',Subtype:'Link',P:toc.ref,Rect:entry.rect,Dest:destination,Border:[0,0,0]});links.push(ctx.register(link))
  }
  function linkChildren(node:PDFDict,ref:PDFRef,children:Branch[]){
    if(!children.length)return
    node.set(N('First'),children[0].ref);node.set(N('Last'),children.at(-1)!.ref)
    for(const [i,child] of children.entries()){
      child.node.set(N('Parent'),ref);if(i)child.node.set(N('Prev'),children[i-1].ref);if(i+1<children.length)child.node.set(N('Next'),children[i+1].ref)
      if(child.children.length){child.node.set(N('Count'),lib.PDFNumber.of(child.children.length));linkChildren(child.node,child.ref,child.children)}
    }
  }
  linkChildren(root,rootRef,top);out.catalog.set(N('Outlines'),rootRef);toc.node.set(N('Annots'),ctx.obj(links))
}
async function verifyGenerated(bytes:Uint8Array,plan:TocPlan,source:Evidence[],signal:AbortSignal,check:()=>void){
  const navigation=await inspectPdfNavigation(bytes);check()
  const expected={pageCount:plan.pageCount+1,bookmarks:plan.entries.map(e=>({title:e.title,depth:e.level-1,target:target(e.outputPage)})),links:plan.entries.map(e=>({page:1,rect:e.rect,target:target(e.outputPage)}))}
  if(JSON.stringify(navigation)!==JSON.stringify(expected))throw failed()
  const reader=await openDocument(bytes,{signal,strict:true,quiet:true,maxPages:TOC_LIMITS.pages+1,maxBytes:TOC_LIMITS.bytes}) as unknown as PDFDocumentProxy&{destroy():Promise<void>}
  try{
    if(reader.numPages!==plan.pageCount+1)throw failed()
    async function verifyDestination(dest:unknown,entry:TocEntry){
      if(!Array.isArray(dest)||dest.length!==2||dest[1]?.name!=='Fit'||!dest[0]||typeof dest[0]!=='object'||!Number.isInteger(dest[0].num)||!Number.isInteger(dest[0].gen)||await reader.getPageIndex(dest[0])+1!==entry.outputPage)throw failed()
    }
    let index=0
    type Outline={title:string;dest:unknown;url?:unknown;unsafeUrl?:unknown;items:unknown}
    async function walk(items:unknown,level:number){if(!Array.isArray(items)||level>2)throw failed();for(const raw of items){check();const item=raw as Outline,entry=plan.entries[index++];if(!entry||entry.level!==level||item.title!==entry.title||item.url||item.unsafeUrl)throw failed();await verifyDestination(item.dest,entry);if(!Array.isArray(item.items))throw failed();if(item.items.length)await walk(item.items,level+1)}}
    await walk(await reader.getOutline(),1);if(index!==plan.entries.length)throw failed()
    const toc=await reader.getPage(1)
    try{const anns=await toc.getAnnotations();if(anns.length!==plan.entries.length)throw failed()
      for(const [i,entry] of plan.entries.entries()){const annot=anns[i];if(annot.subtype!=='Link'||annot.url||annot.unsafeUrl||JSON.stringify(annot.rect)!==JSON.stringify(entry.rect))throw failed();await verifyDestination(annot.dest,entry)}
      const content=await independentContentEvidence(toc,check),[runs]=JSON.parse(content) as [Array<[string,unknown,unknown,unknown,number[]]>]
      const actual=runs.map(run=>run[0]).filter(str=>str.trim()),expectedText=['Contents',...plan.entries.flatMap(entry=>[entry.title,String(entry.outputPage)])]
      if(JSON.stringify(actual)!==JSON.stringify(expectedText))throw failed()
    }finally{toc.cleanup()}
    for(const [i,original] of plan.order.entries()){
      check();const page=await reader.getPage(i+2);try{const current=await readEvidence(page,check);if(current.geometry!==source[original-1].geometry||current.content!==source[original-1].content||(await page.getAnnotations()).length)throw failed()}finally{page.cleanup()}
    }
  }finally{await reader.destroy()}
}
export function startTocOutline(input:TocInput,events:JobEvents={}){
  const request={file:{...input.file},options:{...input.options},reviewOnly:input.reviewOnly,reviewedPlan:input.reviewedPlan?structuredClone(input.reviewedPlan):undefined}
  return runJob('toc-outline-copy',request,async(req,ctx):Promise<TocResult>=>{
    const controller=new AbortController(),timer=setInterval(()=>{if(ctx.isCancelled())controller.abort()},20),check=()=>{if(ctx.isCancelled())throw new CancelledError()}
    try{check();const {doc,lib,plan,evidence}=await inspect(req,controller.signal,check);check();if(req.reviewOnly)return {plan}
      if(!req.reviewedPlan||JSON.stringify(req.reviewedPlan)!==JSON.stringify(plan))throw toolError('E-CONFIG-01','Review the current heading levels, source order and output destinations before creating a copy.','fix-field')
      const out=await lib.PDFDocument.create({updateMetadata:false}),toc=out.addPage([612,792]),font=await out.embedFont(lib.StandardFonts.Helvetica),fontBold=await out.embedFont(lib.StandardFonts.HelveticaBold)
      toc.drawText('Contents',{x:48,y:750,size:22,font:fontBold,color:lib.rgb(.1,.1,.1)})
      for(const entry of plan.entries){const [x,y]=entry.rect;toc.drawText(entry.title,{x,y:y+5,size:12,font,color:lib.rgb(.1,.2,.6)});toc.drawText(String(entry.outputPage),{x:564-font.widthOfTextAtSize(String(entry.outputPage),12),y:y+5,size:12,font,color:lib.rgb(.1,.2,.6)})}
      check();const pages=await out.copyPages(doc,plan.order.map(page=>page-1));pages.forEach(page=>out.addPage(page));writeNavigation(out,lib,plan)
      check();const bytes=await out.save({updateFieldAppearances:false});check();if(bytes.length>TOC_LIMITS.bytes)throw toolError('E-PROC-02','The resulting copy exceeds 20 MiB. Use a smaller source.','reduce-scope')
      await verifyGenerated(bytes,plan,evidence,controller.signal,check);check()
      return {plan,output:await verifyOutput({name:readableOutputStem(req.file.displayName,'document')+'-contents.pdf',mimeType:'application/pdf',bytes,expectedPages:plan.pageCount+1})}
    }finally{clearInterval(timer)}
  },events)
}
