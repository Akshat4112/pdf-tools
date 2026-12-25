import { AnnotationMode, getDocument, GlobalWorkerOptions, version } from 'pdfjs-dist/legacy/build/pdf.mjs'
import 'pdfjs-dist/legacy/web/pdf_viewer.css'
import { PDF_DOCUMENT_SAFETY, restrictPdfLinks } from '../../src/security/pdfPolicy'

// Gated test-only module: no picker, URL, event or general document input.
// The Playwright test supplies its freshly downloaded, independently
// inspected synthetic output and digest via a one-shot direct module call.
const { AnnotationLayerBuilder, SimpleLinkService, EventBus } = await import('pdfjs-dist/legacy/web/pdf_viewer.mjs')
GlobalWorkerOptions.workerSrc='/assets/pdf.worker.min.mjs'
const viewer=document.querySelector<HTMLElement>('#viewer')!
const status=document.querySelector<HTMLElement>('#status')!
const before=document.querySelector<HTMLButtonElement>('#before')!
const after=document.querySelector<HTMLButtonElement>('#after')!
let started=false,disposed=false
let loading:ReturnType<typeof getDocument>|undefined
let service:InstanceType<typeof SimpleLinkService>|undefined
const layers:InstanceType<typeof AnnotationLayerBuilder>[]=[]
const tasks:ReturnType<Awaited<ReturnType<Awaited<ReturnType<typeof getDocument>['promise']>['getPage']>>['render']>[]=[]
function check(){if(disposed)throw Error('Synthetic evidence closed')}
export async function disposeSyntheticEvidence(){
  disposed=true
  before.disabled=true;after.disabled=true
  for(const task of tasks.splice(0)){try{task.cancel()}catch{/* continue cleanup */}}
  for(const layer of layers.splice(0)){try{layer.cancel()}catch{/* continue cleanup */}}
  for(const canvas of viewer.querySelectorAll('canvas')){canvas.width=0;canvas.height=0}
  viewer.replaceChildren()
  try{service?.setDocument(null)}catch{/* continue cleanup */}finally{service=undefined}
  const task=loading;loading=undefined
  if(task)await task.destroy().catch(()=>{})
  status.textContent='Synthetic reading session closed'
}
window.addEventListener('pagehide',()=>{void disposeSyntheticEvidence()})
window.addEventListener('pageshow',event=>{if(event.persisted)void disposeSyntheticEvidence()})

export async function runSyntheticEvidence(handoff:{role:string;bytes:number[];digest:string;length:number}){
  if(started||disposed)return
  started=true
  let bytes:Uint8Array<ArrayBuffer>|undefined
  let stage:'handoff'|'digest'|'document-load'|'fixture'|'field-objects'|'widget-annotations'|'page-render'|'annotation-layer'='handoff'
  try{
    if(handoff.role!=='authoring-tab-order376-controlled-test'||!Number.isInteger(handoff.length)||handoff.length<1||handoff.length>2_000_000||handoff.bytes.length!==handoff.length||!/^[a-f0-9]{64}$/.test(handoff.digest)||!handoff.bytes.every(n=>Number.isInteger(n)&&n>=0&&n<=255))throw Error('Unexpected handoff')
    bytes=Uint8Array.from(handoff.bytes)
    handoff.bytes.length=0
    stage='digest'
    const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(v=>v.toString(16).padStart(2,'0')).join('')
    check()
    if(actual!==handoff.digest)throw Error('Synthetic fixture digest differs')
    // Exact bytes are verified before parser entry. This proves test transfer,
    // not authentication or a safe general PDF-input interface.
    stage='document-load'
    loading=getDocument({data:bytes,...PDF_DOCUMENT_SAFETY,standardFontDataUrl:'/assets/standard_fonts/',cMapUrl:'/assets/cmaps/',cMapPacked:true,wasmUrl:'/assets/wasm/',iccUrl:'/assets/iccs/',stopAtErrors:true})
    bytes=undefined
    const doc=await loading.promise;check()
    stage='fixture'
    if(doc.numPages!==4||await doc.hasJSActions()) throw Error('Unexpected synthetic fixture')
    check()
    stage='field-objects'
    // PDF.js 6.4 returns Map<name, records>; a flat authored field
    // has one parent record (type '', page -1) plus one widget record.
    const fieldObjects=await doc.getFieldObjects();check()
    const expected=[{name:'Right',type:'text',page:0,value:'Right'},{name:'Lower',type:'checkbox',page:0,value:'Yes'},{name:'Left',type:'text',page:0,value:'Left'},{name:'Next',type:'text',page:1,value:'Next'}]
    if(!(fieldObjects instanceof Map)||fieldObjects.size!==expected.length)throw Error('Unexpected synthetic fields')
    for(const field of expected){
      const records=fieldObjects.get(field.name) as Array<{type:string;page:number;value?:unknown}>|undefined
      if(records?.length!==2||records.filter(r=>r.type===''&&r.page===-1).length!==1||records.filter(r=>r.type===field.type&&r.page===field.page&&r.value===field.value).length!==1)throw Error('Unexpected synthetic field records')
    }
    stage='widget-annotations'
    for(let i=1;i<=4;i++){
      const pdfPage=await doc.getPage(i);check()
      const annotations=await pdfPage.getAnnotations({intent:'display'});check()
      const fields=expected.filter(f=>f.page===i-1)
      if(annotations.length!==fields.length||annotations.some((a,j)=>a.subtype!=='Widget'||a.fieldName!==fields[j].name||a.alternativeText!==fields[j].name+' label'||a.fieldType!==(fields[j].type==='checkbox'?'Btn':'Tx')))throw Error('Unexpected synthetic page widgets')
    }
    service=new SimpleLinkService({eventBus:new EventBus()})
    service.setDocument(doc)
    restrictPdfLinks(service)
    for(let i=1;i<=2;i++){
      stage='page-render'
      const pdfPage=await doc.getPage(i);check()
      const viewport=pdfPage.getViewport({scale:1}),container=document.createElement('section')
      container.className='page'
      container.style.position='relative'
      container.style.width=viewport.width+'px'
      container.style.height=viewport.height+'px'
      container.style.setProperty('--scale-factor','1')
      container.style.setProperty('--total-scale-factor','1')
      container.style.setProperty('--user-unit','1')
      container.dataset.page=String(i)
      viewer.append(container)
      const canvas=document.createElement('canvas')
      canvas.width=viewport.width;canvas.height=viewport.height
      container.append(canvas)
      const render=pdfPage.render({canvas,viewport,annotationMode:AnnotationMode.ENABLE_FORMS});tasks.push(render)
      await render.promise;check();tasks.splice(tasks.indexOf(render),1)
      stage='annotation-layer'
      const layer=new AnnotationLayerBuilder({pdfPage,linkService:service,annotationStorage:doc.annotationStorage,renderForms:true,enableScripting:false,onAppend:(div:HTMLDivElement)=>{if(!disposed)container.append(div)}})
      layers.push(layer)
      await layer.render({viewport,optionalContentConfigPromise:doc.getOptionalContentConfig()});check()
    }
    before.disabled=false;after.disabled=false
    status.textContent='PDF.js '+version+' annotation layers ready'
  }catch{
    await disposeSyntheticEvidence()
    status.textContent='Synthetic reader could not render the controlled copy ('+stage+')'
  }finally{bytes?.fill(0);handoff.bytes.length=0}
}
