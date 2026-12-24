/** Bounded local authoring candidate. No production registry or route. */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { PDFArray,PDFDict,PDFHexString,PDFName,PDFRawStream,PDFString,degrees,rgb,type PDFDocument,type PDFFont,type PDFField } from 'pdf-lib'
import { pageRectToPdf,viewportRectToPage,viewportSize,type PageGeometry,type Rect } from '../editor/geometry'
import { verifyOutput,type VerifiedOutput } from '../outputs/verify'
import { QUOTAS,toolError } from '../registry'
import { readableOutputStem } from '../security/fileNames'
import { validateFile } from '../validation/validate'
import { runJob,CancelledError,type JobEvents } from '../jobs/orchestrator'
import { openDocument } from './pdfjs'
import { loadWritable } from './pdflib'
import { parsedRewriteHazard,independentContentEvidence,MAX_DOCUMENT_EVIDENCE } from './pdfRewriteSafety'

export const MAX_AUTHORED_FIELDS=50
const MAX_LABEL=100,MAX_NAME=64,MAX_DEFAULT=100
const N=PDFName.of
const unsupported=()=>toolError('E-CONFIG-01','Authoring requires a readable unsigned static PDF without existing forms, annotations, tagged structure, or document actions.','retry-file')
const invalid=(message='Check the field name, label, page, position and default value.')=>toolError('E-CONFIG-01',message,'fix-field')
const failed=()=>toolError('E-OUT-01','The new editable PDF did not pass field and page verification.','retry-job')
interface FileInput{displayName:string;bytes:Uint8Array}
export type AuthoredField={name:string;label:string;page:number;rect:Rect;required:boolean}&({kind:'text';defaultValue:string}|{kind:'checkbox';defaultValue:boolean})
export interface AuthoringSource{pages:PageGeometry[]}
export interface AuthoringInput{file:FileInput;fields:AuthoredField[]}
type Reader=Awaited<ReturnType<typeof openDocument>>&Pick<PDFDocumentProxy,'getMetadata'|'getSignatures'|'getFieldObjects'|'hasJSActions'>
const unsafeText=/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u
export function normalField(field:AuthoredField):AuthoredField{
  const name=typeof field.name==='string'?field.name.trim().normalize('NFC'):'',label=typeof field.label==='string'?field.label.trim().normalize('NFC'):''
  if(!name||name.length>MAX_NAME||name.includes('.')||unsafeText.test(name)||!label||label.length>MAX_LABEL||unsafeText.test(label)||typeof field.required!=='boolean')throw invalid('Use a unique flat field name (no dots) and a single-line accessible label.')
  if(field.kind==='text'){
    const value=typeof field.defaultValue==='string'?field.defaultValue.normalize('NFC'):undefined
    if(value===undefined||value.length>MAX_DEFAULT||unsafeText.test(value))throw invalid('Use a single-line text default of up to 100 characters.')
    return {...field,name,label,defaultValue:value,rect:{...field.rect}}
  }
  if(field.kind==='checkbox'&&typeof field.defaultValue==='boolean')return {...field,name,label,rect:{...field.rect}}
  throw invalid('Choose a supported text field or checkbox.')
}
export function validateAuthoringFields(fields:readonly AuthoredField[],pages:readonly PageGeometry[]):AuthoredField[]{
  if(!fields.length||fields.length>MAX_AUTHORED_FIELDS)throw invalid('Choose between 1 and 50 fields.')
  const names=new Set<string>(),normalized=fields.map(normalField)
  for(const field of normalized){
    if(names.has(field.name))throw invalid('Field names must be unique after Unicode normalization.');names.add(field.name)
    if(!Number.isInteger(field.page)||field.page<1||field.page>pages.length)throw invalid()
    const geometry=pages[field.page-1],size=viewportSize(geometry,{scale:1}),r=field.rect
    if(geometry.userUnit!==1||!r||![r.x,r.y,r.width,r.height].every(Number.isFinite)||r.x<0||r.y<0||r.x+r.width>size.width+.00001||r.y+r.height>size.height+.00001)throw invalid('Keep each field inside the visible page using ordinary PDF point units.')
    if(field.kind==='checkbox'?(r.width<12||r.height<12||Math.abs(r.width-r.height)>.00001):(r.width<40||r.height<16))throw invalid('Use square checkboxes at least 12 pt across, or text fields at least 40 × 16 pt.')
  }
  for(let i=0;i<normalized.length;i++)for(let j=i+1;j<normalized.length;j++){
    const a=normalized[i],b=normalized[j]
    if(a.page===b.page&&a.rect.x<b.rect.x+b.rect.width&&b.rect.x<a.rect.x+a.rect.width&&a.rect.y<b.rect.y+b.rect.height&&b.rect.y<a.rect.y+a.rect.height)throw invalid('Fields may not overlap on the same page.')
  }
  // PDF tab order is page-by-page, then the explicit within-page reviewed list.
  return normalized.map((field,i)=>({field,i})).sort((a,b)=>a.field.page-b.field.page||a.i-b.i).map(({field})=>field)
}
async function readGeometry(reader:Reader,check:()=>void,evidence?:string[]):Promise<PageGeometry[]>{
  const pages:PageGeometry[]=[];let totalEvidence=0
  if(!reader.numPages||reader.numPages>QUOTAS.maxPages)throw unsupported()
  for(let i=1;i<=reader.numPages;i++){
    check();const page=await reader.getPage(i) as unknown as PDFPageProxy
    try{const item={view:[page.view[0],page.view[1],page.view[2],page.view[3]] as PageGeometry['view'],rotation:page.rotate,userUnit:page.userUnit};const size=viewportSize(item,{scale:1});if(size.width>14_400||size.height>14_400)throw unsupported();pages.push(item);if(evidence){const proof=await independentContentEvidence(page,check);totalEvidence+=proof.length;if(totalEvidence>MAX_DOCUMENT_EVIDENCE)throw unsupported();evidence.push(proof)}}finally{page.cleanup()}
  }
  return pages
}
async function staticSource(file:FileInput,signal:AbortSignal,check:()=>void){
  validateFile(file.displayName,file.bytes,'pdf')
  const reader=await openDocument(file.bytes,{strict:true,quiet:true,signal}) as Reader
  try{
    const [meta,signatures,scripts]=await Promise.all([reader.getMetadata(),reader.getSignatures(),reader.hasJSActions()]);check()
    if((meta.info as Record<string,unknown>).EncryptFilterName!==null||(meta.info as Record<string,unknown>).IsSignaturesPresent!==false||signatures?.length||scripts!==false)throw unsupported()
    const evidence:string[]=[],pages=await readGeometry(reader,check,evidence),doc=await loadWritable(file.bytes,{updateMetadata:false});check()
    if(parsedRewriteHazard(doc,check))throw unsupported()
    if(doc.getPageCount()!==pages.length||['AcroForm','Perms','OpenAction','AA','Names','AF','StructTreeRoot','Collection','OCProperties'].some(key=>doc.catalog.has(N(key))))throw unsupported()
    for(const page of doc.getPages()){
      const raw=page.node.get(N('Annots'),true),annots=doc.context.lookup(raw)
      if(raw!==undefined&&(!(annots instanceof PDFArray)||annots.size()>0)||['AA','AF','StructParents','Group'].some(key=>page.node.has(N(key))))throw unsupported()
    }
    return {doc,pages,evidence}
  }finally{await reader.destroy()}
}
export async function inspectAuthoringSource(file:FileInput,signal:AbortSignal):Promise<AuthoringSource>{const check=()=>{if(signal.aborted)throw new CancelledError()};return {pages:(await staticSource(file,signal,check)).pages}}

/** Inverse of pdf-lib createWidget/rotateRectangle (includes half-border inset). */
export function authoredWidgetOptions(geometry:PageGeometry,displayed:Rect){
  const rect=pageRectToPdf(geometry,viewportRectToPage(geometry,displayed,{scale:1})),rotation=((geometry.rotation%360)+360)%360
  const swap=rotation===90||rotation===270,fullW=swap?rect.height:rect.width,fullH=swap?rect.width:rect.height,b=.5
  return {rect,rotation,options:{x:rotation===90?rect.x+fullH-b:rotation===180?rect.x+fullW-b:rect.x+b,
    y:rotation===180?rect.y+fullH-b:rotation===270?rect.y+fullW-b:rect.y+b,width:fullW-1,height:fullH-1,borderWidth:1,rotate:degrees(rotation),textColor:rgb(0,0,0),backgroundColor:rgb(1,1,1),borderColor:rgb(.15,.26,.45)}}
}
async function appearanceFont(doc:PDFDocument,acro:PDFDict):Promise<PDFFont>{
  const [{default:fontkit},{OVERLAY_FONT_BASE64}]=await Promise.all([import('@pdf-lib/fontkit'),import('../assets/overlayFont')]);doc.registerFontkit(fontkit)
  const bytes=Uint8Array.from(atob(OVERLAY_FONT_BASE64),c=>c.charCodeAt(0)),font=await doc.embedFont(bytes,{subset:false,features:{liga:false}})
  acro.set(N('DR'),doc.context.obj({Font:{PDFToolsAuthoring:font.ref}}));acro.set(N('DA'),PDFString.of('/PDFToolsAuthoring 0 Tf 0 g'))
  return new Proxy(font,{get(target,key,receiver){return key==='name'?'PDFToolsAuthoring':Reflect.get(target,key,receiver)}})
}
const closeRect=(a:Rect,b:Rect)=>['x','y','width','height'].every(key=>Math.abs(a[key as keyof Rect]-b[key as keyof Rect])<.01)
function textKey(dict:PDFDict,key:string){const value=dict.lookup(N(key));return value instanceof PDFHexString?value.decodeText():undefined}
async function verifyAuthored(bytes:Uint8Array,pages:PageGeometry[],sourceEvidence:string[],fields:AuthoredField[],check:()=>void,signal:AbortSignal){
  const out=await loadWritable(bytes,{updateMetadata:false}),form=out.getForm(),actual=form.getFields(),acro=out.catalog.lookup(N('AcroForm'),PDFDict)
  if(out.getPageCount()!==pages.length||actual.length!==fields.length||actual.some((field,i)=>field.getName()!==fields[i].name)||acro.has(N('XFA'))||acro.has(N('CO')))throw failed()
  for(let i=0;i<fields.length;i++){
    check();const expected=fields[i],field=actual[i],dict=field.acroField.dict,widgets=field.acroField.getWidgets(),widget=widgets[0],target=authoredWidgetOptions(pages[expected.page-1],expected.rect)
    if(widgets.length!==1||field.isRequired()!==expected.required||field.isReadOnly()||textKey(dict,'TU')!==expected.label||!closeRect(widget.getRectangle(),target.rect)||widget.getAppearanceCharacteristics()?.getRotation()!==target.rotation||widget.dict.has(N('A'))||widget.dict.has(N('AA'))||dict.has(N('A'))||dict.has(N('AA')))throw failed()
    if(expected.kind==='text'){
      if(textKey(dict,'DV')!==expected.defaultValue||!(widget.getAppearances()?.normal instanceof PDFRawStream))throw failed()
      const resources=acro.lookup(N('DR'),PDFDict).lookup(N('Font'),PDFDict);if(!resources.has(N('PDFToolsAuthoring'))||!field.acroField.getDefaultAppearance()?.includes('/PDFToolsAuthoring'))throw failed()
    }else{
      const ap=widget.getAppearances()?.normal,on=widget.getOnValue()
      if(!on||!(ap instanceof PDFDict)||!(ap.lookup(on) instanceof PDFRawStream)||!(ap.lookup(N('Off')) instanceof PDFRawStream)||dict.get(N('DV'))!==(expected.defaultValue?on:N('Off')))throw failed()
    }
    if(widget.P()?.tag!==out.getPage(expected.page-1).ref.tag)throw failed()
  }
  for(let i=0;i<pages.length;i++){
    const expected=fields.filter(field=>field.page===i+1).map(field=>field.name),node=out.getPage(i).node,annots=node.lookupMaybe(N('Annots'),PDFArray)
    const names:string[]=[]
    for(let j=0;j<(annots?.size()??0);j++){const widget=out.context.lookup(annots!.get(j),PDFDict);const parent=widget.lookup(N('Parent'),PDFDict);const name=textKey(parent,'T');if(!name)throw failed();names.push(name)}
    if(JSON.stringify(names)!==JSON.stringify(expected)||(expected.length>0&&node.has(N('Tabs'))))throw failed()
  }
  const reader=await openDocument(bytes,{strict:true,quiet:true,signal}) as Reader
  try{
    const evidence:string[]=[]
    if(JSON.stringify(await readGeometry(reader,check,evidence))!==JSON.stringify(pages)||await reader.hasJSActions()!==false)throw failed()
    const {OPS}=await import('pdfjs-dist/legacy/build/pdf.mjs')
    for(let i=0;i<evidence.length;i++){
      if(evidence[i]===sourceEvidence[i])continue
      // pdf-lib's addAnnot normalizes the source page by wrapping its content
      // in a single save/restore pair (q/Q). Only that exact wrapper is allowed.
      if(!fields.some(field=>field.page===i+1))throw failed()
      const [oldText,oldOps]=JSON.parse(sourceEvidence[i]),[newText,newOps]=JSON.parse(evidence[i])
      if(JSON.stringify(oldText)!==JSON.stringify(newText)||newOps[0]!==OPS.save||newOps.at(-1)!==OPS.restore||JSON.stringify(newOps.slice(1,-1))!==JSON.stringify(oldOps))throw failed()
    }
    const read=await reader.getFieldObjects()
    if(read?.size!==fields.length)throw failed()
    for(const expected of fields){
      const records=read?.get(expected.name) as Array<{type:string;value:unknown;exportValues?:string}>|undefined
      const values=records?.filter(item=>item.type!=='')
      if(values?.length!==1||values[0].type!==expected.kind||values[0].value!==(expected.kind==='text'?expected.defaultValue:expected.defaultValue?values[0].exportValues:'Off'))throw failed()
    }
    for(let i=0;i<pages.length;i++){
      check();const page=await reader.getPage(i+1) as unknown as PDFPageProxy
      try{const annotations=(await page.getAnnotations({intent:'display'})).filter(item=>item.subtype==='Widget');const expected=fields.filter(field=>field.page===i+1)
        if(annotations.length!==expected.length)throw failed()
        for(const [j,item] of annotations.entries()){
          const field=expected[j],target=authoredWidgetOptions(pages[i],field.rect).rect,r=item.rect as number[]
          if(item.fieldName!==field.name||item.alternativeText!==field.label||item.required!==field.required||!Array.isArray(r)||r.length!==4||!closeRect({x:r[0],y:r[1],width:r[2]-r[0],height:r[3]-r[1]},target))throw failed()
        }
      }finally{page.cleanup()}
    }
  }finally{await reader.destroy()}
}
export function startFormAuthoring(input:AuthoringInput,events:JobEvents={}){
  return runJob('author-acroform',{file:{...input.file},fields:input.fields.map(field=>({...field,rect:{...field.rect}}))},async(request,ctx):Promise<VerifiedOutput>=>{
    const controller=new AbortController(),timer=setInterval(()=>{if(ctx.isCancelled())controller.abort()},20),check=()=>{if(ctx.isCancelled())throw new CancelledError()}
    try{
      const {doc,pages,evidence}=await staticSource(request.file,controller.signal,check),fields=validateAuthoringFields(request.fields,pages),form=doc.getForm(),acro=doc.catalog.lookup(N('AcroForm'),PDFDict)
      const font=fields.some(field=>field.kind==='text')?await appearanceFont(doc,acro):undefined,supported=new Set(font?.getCharacterSet())
      for(const [i,field] of fields.entries()){
        check();const page=doc.getPage(field.page-1),target=authoredWidgetOptions(pages[field.page-1],field.rect)
        // PDF 1.7 does not define /Tabs /A. Unset the row/column/structure hint
        // on touched static pages; field and Annots arrays store the explicit order.
        page.node.delete(N('Tabs'))
        let created:PDFField
        if(field.kind==='text'){
          const value=field.defaultValue
          if(Array.from(value).some(char=>!supported.has(char.codePointAt(0)!))||font!.widthOfTextAtSize(value,6)>field.rect.width-4||font!.heightAtSize(6)>field.rect.height-4)throw invalid('The default text does not fit the field or uses characters outside the bundled appearance font.')
          const control=form.createTextField(field.name);control.setMaxLength(MAX_DEFAULT)
          control.acroField.setDefaultAppearance('/PDFToolsAuthoring 0 Tf 0 g');control.setText(value)
          control.acroField.dict.set(N('DV'),PDFHexString.fromText(value));control.addToPage(page,{...target.options,font});control.updateAppearances(font!)
          control.acroField.setDefaultAppearance('/PDFToolsAuthoring 0 Tf 0 g');created=control
        }else{
          const control=form.createCheckBox(field.name);control.addToPage(page,target.options)
          if(field.defaultValue)control.check();else control.uncheck();control.updateAppearances()
          const on=control.acroField.getWidgets()[0].getOnValue();if(!on)throw failed()
          control.acroField.dict.set(N('DV'),field.defaultValue?on:N('Off'));created=control
        }
        created.acroField.dict.set(N('TU'),PDFHexString.fromText(field.label));created.acroField.getWidgets()[0].dict.set(N('TU'),PDFHexString.fromText(field.label));if(field.required)created.enableRequired();else created.disableRequired()
        ctx.reportProgress(.15+.65*(i+1)/fields.length,'Preparing editable fields…');await new Promise(resolve=>setTimeout(resolve,0))
      }
      check();const bytes=await doc.save({updateFieldAppearances:false});check();if(bytes.length>QUOTAS.maxInputBytes)throw toolError('E-PROC-02','The editable copy exceeds the 50 MiB output limit. Use a smaller PDF.','reduce-scope')
      ctx.reportProgress(.85,'Verifying editable fields and page order…');await verifyAuthored(bytes,pages,evidence,fields,check,controller.signal);check()
      return verifyOutput({name:`${readableOutputStem(request.file.displayName,'document')}-fillable.pdf`,mimeType:'application/pdf',bytes,expectedPages:pages.length})
    }finally{clearInterval(timer)}
  },events)
}
