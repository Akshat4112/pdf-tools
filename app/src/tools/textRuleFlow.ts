import type {PDFPageProxy} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {openDocument} from '../engines/pdfjs'
import {loadWritable} from '../engines/pdflib'
import {assertDeleteCopySupported,assertPageCopyGraph} from '../engines/pageCopyGuard'
import {independentContentEvidence,MAX_DOCUMENT_EVIDENCE} from '../engines/pdfRewriteSafety'
import {CancelledError,runJob,type JobEvents} from '../jobs/orchestrator'
import {buildZip,verifyOutput,type VerifiedOutput} from '../outputs/verify'
import {toolError} from '../registry'
import {validateFile} from '../validation/validate'
import {matchTextRulePage,planTextRule,TEXT_RULE_LIMITS,validateTextRule,type TextRuleOptions,type TextRulePage,type TextRulePlan} from './textRulePlan'

interface File {displayName:string;bytes:Uint8Array}
export interface TextRuleInput {file:File;options:TextRuleOptions;reviewOnly?:boolean;reviewedPlan?:TextRulePlan}
export interface TextRuleResult {plan:TextRulePlan;output?:VerifiedOutput}
const unsupported=()=>toolError('E-CONFIG-01','Use unsigned static PDF pages without unsupported document declarations or annotations. No copy was prepared.','retry-file')
const invalid=()=>toolError('E-OUT-01','The generated copy did not pass independent page or archive verification. No download was prepared.','retry-job')
type Evidence={content:string;geometry:string}
function evidenceGeometry(page:PDFPageProxy){return JSON.stringify([page.view,page.rotate,page.userUnit])}
/** The shared bounded evidence contains reader text runs. Only derived identifiers and status leave this function, never source text. */
function evidenceLines(content:string):string[]{
  const [runs]=JSON.parse(content) as [Array<[string,string,number,number,number[],boolean]>,unknown]
  const lines:string[]=[];let current=''
  for(const run of runs){
    const pieces=run[0].split(/\r\n|[\r\n\u2028\u2029]/u)
    for(let i=0;i<pieces.length;i++){if(i){lines.push(current);current=''}current+=pieces[i]}
    if(run[5]){lines.push(current);current=''}
  }
  if(current)lines.push(current)
  return lines
}
async function loadStatic(file:File){
  validateFile(file.displayName,file.bytes,'pdf')
  const doc=await loadWritable(file.bytes,{updateMetadata:false}),lib=await import('pdf-lib')
  assertDeleteCopySupported(doc,lib)
  const {PDFName,PDFArray}=lib,N=PDFName.of
  if(doc.getPages().some(page=>{const raw=page.node.get(N('Annots')),value=raw&&doc.context.lookup(raw);return Boolean(raw&&(!(value instanceof PDFArray)||value.size()>0))||['AA','AF','StructParents','Group','Dur','Trans'].some(key=>page.node.has(N(key))) }))throw unsupported()
  return {doc,lib}
}
async function inspect(file:File,marker:string,signal:AbortSignal,check:()=>void){
  const {doc,lib}=await loadStatic(file);check()
  const reader=await openDocument(file.bytes,{strict:true,quiet:true,signal,maxPages:TEXT_RULE_LIMITS.pages})
  const evidence:Evidence[]=[],matches:TextRulePage[]=[];let total=0
  try{
    if(!reader.numPages||reader.numPages!==doc.getPageCount())throw unsupported()
    for(let index=1;index<=reader.numPages;index++){
      check();const page=await reader.getPage(index) as unknown as PDFPageProxy
      try{
        if(page.userUnit!==1||![0,90,180,270].includes(page.rotate))throw unsupported()
        const content=await independentContentEvidence(page,check);total+=content.length
        if(total>MAX_DOCUMENT_EVIDENCE)throw toolError('E-INPUT-04','The source exceeds the bounded text review limit. Use a smaller PDF.','reduce-scope')
        evidence.push({content,geometry:evidenceGeometry(page)})
        matches.push(matchTextRulePage(index,evidenceLines(content),marker))
      }finally{page.cleanup()}
    }
    return {doc,lib,evidence,matches}
  }finally{await reader.destroy()}
}
async function verifyPart(bytes:Uint8Array,expected:readonly Evidence[],signal:AbortSignal,check:()=>void){
  const reader=await openDocument(bytes,{strict:true,quiet:true,signal,maxPages:TEXT_RULE_LIMITS.pages})
  try{
    if(reader.numPages!==expected.length)throw invalid()
    for(let i=0;i<expected.length;i++){
      check();const page=await reader.getPage(i+1) as unknown as PDFPageProxy
      try{if(evidenceGeometry(page)!==expected[i].geometry||await independentContentEvidence(page,check)!==expected[i].content)throw invalid()}finally{page.cleanup()}
    }
  }finally{await reader.destroy()}
}
async function verifyArchive(bytes:Uint8Array,parts:readonly VerifiedOutput[],check:()=>void){
  const {ZipReader,Uint8ArrayReader,Uint8ArrayWriter}=await import('@zip.js/zip.js'),reader=new ZipReader(new Uint8ArrayReader(bytes),{useWebWorkers:false})
  try{
    const entries=await reader.getEntries();if(entries.length!==parts.length)throw invalid()
    for(let i=0;i<entries.length;i++){
      check();const entry=entries[i],part=parts[i]
      if(entry.directory||entry.filename!==part.name||entry.uncompressedSize!==part.bytes.length||!entry.getData)throw invalid()
      const reopened=await entry.getData(new Uint8ArrayWriter(),{checkSignature:true,useWebWorkers:false})
      if(reopened.length!==part.bytes.length||!reopened.every((b,j)=>b===part.bytes[j]))throw invalid()
    }
  }finally{await reader.close()}
}
export function startTextRule(input:TextRuleInput,events:JobEvents={}){
  const request:TextRuleInput={file:{...input.file},options:{...input.options},reviewOnly:input.reviewOnly,reviewedPlan:input.reviewedPlan?structuredClone(input.reviewedPlan):undefined}
  return runJob('text-rule-copy',request,async(req,ctx):Promise<TextRuleResult>=>{
    const controller=new AbortController(),timer=setInterval(()=>{if(ctx.isCancelled())controller.abort()},20)
    const check=()=>{if(ctx.isCancelled())throw new CancelledError()}
    try{
      check();const marker=validateTextRule(req.options),{doc,lib,evidence,matches}=await inspect(req.file,marker,controller.signal,check),plan=planTextRule(matches,req.options)
      check();if(req.reviewOnly)return {plan}
      if(!plan.ready||!req.reviewedPlan||JSON.stringify(req.reviewedPlan)!==JSON.stringify(plan))throw toolError('E-CONFIG-01','Review the current page matches, boundaries and names before generating a copy.','fix-field')
      const groups=plan.parts.map(part=>Array.from({length:part.end-part.start+1},(_,i)=>part.start+i-1))
      // Established bounded selected-page guard before copying; reject unsupported cross-page graph structures.
      for(const indices of groups){check();assertPageCopyGraph(doc,indices,lib)}
      if(plan.mode==='rename'){
        const bytes=req.file.bytes.slice();await verifyPart(bytes,evidence,controller.signal,check)
        check();return {plan,output:await verifyOutput({name:plan.parts[0].name,mimeType:'application/pdf',bytes,expectedPages:evidence.length})}
      }
      const outputs:VerifiedOutput[]=[];let total=0
      for(const [i,indices] of groups.entries()){
        check();const copy=await lib.PDFDocument.create(),copied=await copy.copyPages(doc,indices)
        copied.forEach(page=>copy.addPage(page));const bytes=await copy.save();total+=bytes.length
        if(total>TEXT_RULE_LIMITS.bytes)throw toolError('E-PROC-02','The combined split exceeds 50 MiB. Reduce the input.','reduce-scope')
        await verifyPart(bytes,indices.map(index=>evidence[index]),controller.signal,check)
        outputs.push(await verifyOutput({name:plan.parts[i].name,mimeType:'application/pdf',bytes,expectedPages:indices.length}))
        ctx.reportProgress(.2+.65*(i+1)/groups.length,'Verified a named section…')
      }
      check();const zip=await buildZip(outputs)
      if(zip.length>TEXT_RULE_LIMITS.bytes)throw toolError('E-PROC-02','The archive exceeds 50 MiB. Reduce the input.','reduce-scope')
      await verifyArchive(zip,outputs,check);check()
      return {plan,output:await verifyOutput({name:'text-rule-split.zip',mimeType:'application/zip',bytes:zip})}
    }finally{clearInterval(timer)}
  },events)
}
