import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { inspectPdfNavigation } from '../engines/pdfNavigation'
import { openDocument, type PdfjsDocument } from '../engines/pdfjs'
import { loadWritable } from '../engines/pdflib'
import { assertPageCopyGraph } from '../engines/pageCopyGuard'
import { parsedRewriteHazard, independentContentEvidence, MAX_DOCUMENT_EVIDENCE } from '../engines/pdfRewriteSafety'
import { CancelledError, runJob, type JobEvents } from '../jobs/orchestrator'
import { buildZip, verifyOutput, type VerifiedOutput } from '../outputs/verify'
import { QUOTAS, toolError } from '../registry'
import { readableOutputStem, safeDownloadName } from '../security/fileNames'
import { validateFile } from '../validation/validate'

const MAX_DEPTH=8
const MAX_BOOKMARKS=1000
const unsupported=()=>toolError('E-CONFIG-01','Use an unsigned PDF with plain pages and local explicit bookmark destinations. Named, remote, scripted or ambiguous actions and unsupported document features are not accepted.','retry-file')
const disagreement=()=>toolError('E-CONFIG-01','The PDF readers could not agree on the bookmark destinations.','retry-file')
const noBookmarks=()=>toolError('E-CONFIG-01','This PDF has no supported bookmarks.','retry-file')
const badDepth=()=>toolError('E-CONFIG-01','Choose a bookmark depth with at least one entry.','fix-field')
const invalidTargets=()=>toolError('E-CONFIG-01','The selected bookmark depth contains duplicate, unresolved or out-of-order page targets. Choose a different depth or correct the bookmarks.','fix-field')

export interface SplitBookmark { title:string;depth:number;page:number } // depth 1 = top-level
export interface BookmarkSplitSource { pageCount:number;bookmarks:SplitBookmark[] }
export interface BookmarkPart { name:string;start:number;end:number }
export interface BookmarkSplitInput { file:{displayName:string;bytes:Uint8Array};depth:number }

type Reader=PdfjsDocument&Pick<PDFDocumentProxy,'getOutline'|'getPageIndex'|'getMetadata'|'getSignatures'>
type Outline={title:string;dest:unknown;url?:unknown;unsafeUrl?:unknown;items:unknown}

async function loadPlainSource(bytes:Uint8Array){
  const pdf=await loadWritable(bytes,{updateMetadata:false})
  const hazard=parsedRewriteHazard(pdf)
  if(hazard==='signature-indicator')throw toolError('E-CONFIG-01','This PDF contains a digital signature indicator. Use an unsigned copy.','retry-file')
  if(hazard)throw toolError('E-CONFIG-01','The PDF source stream or object structure cannot be safely rewritten. Choose a different PDF.','retry-file')
  const {PDFName,PDFArray}=await import('pdf-lib')
  const key=PDFName.of
  // Splitting writes page-only documents; prevent dropping interactive and
  // document-level features that this narrow mode cannot preserve. The source
  // outline explicitly supplies boundaries, not a copied output outline.
  const excluded=['AcroForm','Perms','Names','Dests','OpenAction','AA','OCProperties','StructTreeRoot','MarkInfo','Collection','AF','OutputIntents','PageLabels','ViewerPreferences','Threads','PieceInfo','Requirements','Legal','SpiderInfo']
  try{
    if(excluded.some(name=>pdf.catalog.has(key(name))))throw unsupported()
    if(pdf.getPageCount()<1||pdf.getPageCount()>QUOTAS.maxPages)throw toolError('E-INPUT-04','Choose a PDF with 1 to 300 pages.','show-limits')
    for(const page of pdf.getPages()){
      if(['AA','AF','PieceInfo','Dur','Trans'].some(name=>page.node.has(key(name))))throw unsupported()
      if(page.node.has(key('Annots'))){
        const annots=page.node.lookupMaybe(key('Annots'),PDFArray)
        if(!annots||annots.size())throw unsupported()
      }
    }
  }catch(error){if((error as {code?:unknown}).code==='E-INPUT-04')throw error;throw unsupported()}
  return pdf
}

/** Use the strict Reader outline parser first, then independently compare every
 * title, depth and explicit local page/view destination with PDF.js. No
 * automatic actions or named-destination lookup are permitted by this mode. */
export async function inspectBookmarkSplitSource(bytes:Uint8Array,signal:AbortSignal):Promise<BookmarkSplitSource>{
  if(signal.aborted)throw new CancelledError()
  const srcCount=(await loadPlainSource(bytes)).getPageCount()
  if(signal.aborted)throw new CancelledError()
  let snapshot:Awaited<ReturnType<typeof inspectPdfNavigation>>
  try{snapshot=await inspectPdfNavigation(bytes)}catch(error){
    if((error as {code?:unknown}).code==='E-INPUT-04')throw error
    throw unsupported()
  }
  if(!snapshot.bookmarks.length)throw noBookmarks()
  if(snapshot.bookmarks.length>MAX_BOOKMARKS||snapshot.bookmarks.some(b=>b.depth>=MAX_DEPTH||b.target.kind!=='page'))throw unsupported()
  if(snapshot.pageCount!==srcCount)throw disagreement()
  if(signal.aborted)throw new CancelledError()
  const reader=await openDocument(bytes,{strict:true,signal}) as Reader
  try{
    const {info}=await reader.getMetadata(), signatures=await reader.getSignatures()
    if(('IsSignaturesPresent' in info && info.IsSignaturesPresent)||signatures?.length)throw unsupported()
    if(reader.numPages!==srcCount)throw disagreement()
    const outline=await reader.getOutline()
    const resolved:SplitBookmark[]=[]
    async function walk(items:unknown,depth:number):Promise<void>{
      if(!Array.isArray(items)||depth>MAX_DEPTH)throw unsupported()
      for(const value of items){
        if(signal.aborted)throw new CancelledError()
        if(!value||typeof value!=='object'||resolved.length>=MAX_BOOKMARKS)throw unsupported()
        const node=value as Outline
        if(typeof node.title!=='string'||node.url||node.unsafeUrl||!Array.isArray(node.dest))throw unsupported()
        const dest=node.dest
        const ref=dest[0] as {num?:number;gen?:number}|null
        if(!ref||!Number.isInteger(ref.num)||!Number.isInteger(ref.gen))throw unsupported()
        const original=snapshot.bookmarks[resolved.length]
        if(!original||original.target.kind!=='page'||original.depth!==depth-1||original.title!==node.title)throw disagreement()
        const page=await reader.getPageIndex(ref as {num:number;gen:number})+1
        const view=dest[1] as {name?:unknown}|null
        if(page!==original.target.page||view?.name!==original.target.view||
          dest.length!==2+original.target.args.length||original.target.args.some((arg,i)=>arg!==dest[i+2]))throw disagreement()
        resolved.push({title:node.title,depth,page})
        if(!Array.isArray(node.items))throw disagreement()
        if(node.items.length)await walk(node.items,depth+1)
      }
    }
    await walk(outline,1)
    if(resolved.length!==snapshot.bookmarks.length)throw disagreement()
    return {pageCount:srcCount,bookmarks:resolved}
  }catch(error){
    if(signal.aborted)throw new CancelledError()
    if((error as {code?:unknown}).code==='E-CONFIG-01')throw error
    throw disagreement()
  }finally{await reader.destroy()}
}

/** Select exactly one depth. Include any preceding unbookmarked pages, never
 * silently sort, deduplicate or omit a selected boundary. Prefix all names
 * so identical, normalized, truncated and reserved headings cannot collide. */
export function planBookmarkSplit(source:BookmarkSplitSource,depth:number):BookmarkPart[]{
  if(!Number.isInteger(depth)||depth<1||depth>MAX_DEPTH)throw badDepth()
  if(!Number.isInteger(source.pageCount)||source.pageCount<1||source.pageCount>QUOTAS.maxPages||source.bookmarks.length>MAX_BOOKMARKS)throw invalidTargets()
  const selected=source.bookmarks.filter(bookmark=>bookmark.depth===depth)
  if(!selected.length)throw badDepth()
  for(let i=0;i<selected.length;i++){
    const current=selected[i]
    if(!Number.isInteger(current.page)||current.page<1||current.page>source.pageCount||(i>0&&selected[i-1].page>=current.page))throw invalidTargets()
  }
  const starts=selected[0].page>1?[{title:'Opening-pages',page:1},...selected]:selected
  if(starts.length<2)throw toolError('E-CONFIG-01','This bookmark depth would produce only one PDF. Choose another depth or use the ordinary Split tool.','fix-field')
  return starts.map((bookmark,i)=>{
    const prefix=String(i+1).padStart(String(starts.length).length,'0')
    // Limit to 40 Unicode code points before the MIME-bound filename policy.
    const stem=readableOutputStem(bookmark.title,'section',40)
    return {name:safeDownloadName(prefix+'-'+stem+'.pdf','application/pdf'),start:bookmark.page,end:(starts[i+1]?.page??source.pageCount+1)-1}
  })
}

/** Independent ZIP reader verifies actual entry order, names, CRC and exact
 * bytes of the earlier PDF.js-verified part, not just the ZIP signature. */
async function verifyZipEntries(zip:Uint8Array,parts:readonly VerifiedOutput[],check:()=>void){
  const {ZipReader,Uint8ArrayReader,Uint8ArrayWriter}=await import('@zip.js/zip.js')
  const reader=new ZipReader(new Uint8ArrayReader(zip))
  try{
    const entries=await reader.getEntries()
    if(entries.length!==parts.length)throw Error()
    for(let i=0;i<entries.length;i++){
      check()
      const entry=entries[i],part=parts[i]
      if(entry.directory||entry.filename!==part.name||entry.uncompressedSize!==part.bytes.length||!entry.getData)throw Error()
      const bytes=await entry.getData(new Uint8ArrayWriter(),{checkSignature:true,useWebWorkers:false})
      if(bytes.length!==part.bytes.length||!bytes.every((byte,j)=>byte===part.bytes[j]))throw Error()
    }
  }catch{check();throw toolError('E-OUT-01','The bookmark ZIP failed independent entry verification.','retry-job')}
  finally{await reader.close()}
}

export function startBookmarkSplit(input:BookmarkSplitInput,events:JobEvents={}){
  const request={file:{...input.file},depth:input.depth}
  return runJob('bookmark-split',request,async ({file,depth},ctx):Promise<VerifiedOutput>=>{
    const meta=validateFile(file.displayName,file.bytes,'pdf')
    const controller=new AbortController()
    const timer=setInterval(()=>{if(ctx.isCancelled())controller.abort()},20)
    const check=()=>{if(ctx.isCancelled())throw new CancelledError()}
    try{
      check()
      const inspected=await inspectBookmarkSplitSource(file.bytes,controller.signal)
      const plan=planBookmarkSplit(inspected,depth)
      check()
      const sourceReader=await openDocument(file.bytes,{strict:true,signal:controller.signal,quiet:true})
      const contentEvidence:string[]=[]
      let totalEvidence=0
      try{
        if(sourceReader.numPages!==inspected.pageCount)throw disagreement()
        for(let i=1;i<=inspected.pageCount;i++){
          check()
          const page=await sourceReader.getPage(i) as unknown as PDFPageProxy
          try{
            const evidence=await independentContentEvidence(page,check)
            totalEvidence+=evidence.length
            if(totalEvidence>MAX_DOCUMENT_EVIDENCE)throw toolError('E-CONFIG-01','The PDF page-content preservation check exceeds the supported inspection limit.','reduce-scope')
            contentEvidence.push(evidence)
          }finally{page.cleanup()}
        }
      }finally{await sourceReader.destroy()}
      const src=await loadPlainSource(file.bytes)
      const lib=await import('pdf-lib')
      const {PDFDocument}=lib
      if(src.getPageCount()!==inspected.pageCount)throw disagreement()
      const parts:VerifiedOutput[]=[]
      let totalBytes=0
      for(const [index,part] of plan.entries()){
        check()
        const output=await PDFDocument.create({updateMetadata:false})
        const pages=Array.from({length:part.end-part.start+1},(_,i)=>part.start+i-1)
        assertPageCopyGraph(src,pages,lib)
        for(const page of await output.copyPages(src,pages))output.addPage(page)
        const bytes=await output.save({updateFieldAppearances:false})
        check()
        totalBytes+=bytes.length
        if(totalBytes>QUOTAS.maxInputBytes)throw toolError('E-PROC-02','The combined bookmark PDFs exceed the 50 MiB output limit. Use a smaller source or a shallower depth.','reduce-scope')
        const reopened=await openDocument(bytes,{strict:true,signal:controller.signal})
        try{
          if(reopened.numPages!==pages.length)throw toolError('E-OUT-01','A bookmark PDF failed page-count verification.','retry-job')
          for(let j=0;j<pages.length;j++){
            check()
            const page=await reopened.getPage(j+1) as unknown as PDFPageProxy
            try{if(await independentContentEvidence(page,check)!==contentEvidence[pages[j]])throw toolError('E-OUT-01','A bookmark PDF failed independent page-content verification.','retry-job')}
            finally{page.cleanup()}
          }
        }finally{await reopened.destroy()}
        parts.push(await verifyOutput({name:part.name,mimeType:'application/pdf',bytes,expectedPages:pages.length}))
        ctx.reportProgress(.8*(index+1)/plan.length,`verifying part ${index+1} of ${plan.length}…`)
      }
      check()
      const zip=await buildZip(parts)
      check()
      await verifyZipEntries(zip,parts,check)
      check()
      return verifyOutput({name:`${readableOutputStem(meta.displayName,'document')}-bookmarks.zip`,mimeType:'application/zip',bytes:zip})
    }finally{clearInterval(timer)}
  },events)
}
