/** Nonshipping local review candidate. Only ordinary unannotated originals;
 * removal regenerates a copy from the original, never rewrites an imported
 * annotation graph. Source and contents stay in memory. */
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, type PDFObject } from 'pdf-lib'
import { loadWritable } from '../../src/engines/pdflib'
import { parseReviewPlan, REVIEW_LIMITS, type PageSize, type ReviewEntry, type ReviewPlan } from './reviewPlan'
const N = PDFName.of
const fail = (): never => { throw new Error('Review candidate requires a small ordinary unannotated PDF and valid review notes.') }
// Refuse active/interactively structured sources and annotation graphs, including
// orphan dictionaries. This is intentionally a restrictive candidate, not a sanitizer.
const refused = ['A','AA','OpenAction','JS','JavaScript','AcroForm','XFA','Names','Outlines','StructTreeRoot','OCProperties','Collection','EmbeddedFiles','AF','RichMedia','PieceInfo','UserUnit']
const annotationSubtypes = new Set(['Text','Link','FreeText','Line','Square','Circle','Polygon','PolyLine','Highlight','Underline','Squiggly','StrikeOut','Stamp','Caret','Ink','Popup','FileAttachment','Sound','Movie','Widget','Screen','PrinterMark','TrapNet','Watermark','3D','Redact','Projection','RichMedia'].map(N))
function optionalName(doc: PDFDocument, dict: PDFDict, key: string): PDFName | undefined {
  const raw = dict.get(N(key), true)
  if (raw === undefined) return undefined
  const resolved = doc.context.lookup(raw)
  if (!(resolved instanceof PDFName)) return fail()
  return resolved
}
function admit(doc: PDFDocument): PageSize[] {
  const pending: PDFObject[] = doc.context.enumerateIndirectObjects().map(([,value]) => value)
  const seen = new Set<PDFObject>()
  while (pending.length) {
    const value = pending.pop()!
    if (seen.has(value)) continue
    if (seen.size >= 100_000) fail()
    seen.add(value)
    if (value instanceof PDFDict) {
      const type = optionalName(doc, value, 'Type'), subtype = optionalName(doc, value, 'Subtype')
      // Annotation Type is optional. Refuse known annotation subtypes and
      // ambiguous rectangular subtype dictionaries even if orphaned, including
      // indirect names. Ordinary source admission is deliberately narrow.
      if ((value.has(N('Annots')) && !(value.lookupMaybe(N('Annots'), PDFArray)?.size()===0)) || refused.some(key => value.has(N(key))) || type === N('Annot') || (subtype && (annotationSubtypes.has(subtype) || value.has(N('Rect'))))) fail()
      for (const [,child] of value.entries()) pending.push(child)
    } else if (value instanceof PDFArray) {
      for (let i=0;i<value.size();i++) pending.push(value.get(i))
    } else if (value instanceof PDFRawStream) pending.push(value.dict)
  }
  const pages = doc.getPages()
  if (pages.length < 1 || pages.length > REVIEW_LIMITS.pages) fail()
  return pages.map(page => {
    const media = page.getMediaBox(), crop = page.getCropBox()
    if (page.getRotation().angle !== 0 || media.x !== 0 || media.y !== 0 || crop.x !== 0 || crop.y !== 0 || crop.width !== media.width || crop.height !== media.height) fail()
    if (![media.width, media.height].every(n => Number.isSafeInteger(n) && n >= REVIEW_LIMITS.extent && n <= REVIEW_LIMITS.points)) fail()
    return { width: media.width, height: media.height }
  })
}
function planFor(sizes: PageSize[], entries: ReviewEntry[]): ReviewPlan {
  return parseReviewPlan(JSON.stringify({version:1,pages:sizes.length,pageSizes:sizes,entries}), sizes)
}
const text = (d: PDFDict,key: string) => d.lookup(N(key),PDFHexString).decodeText()
async function verifyCopy(bytes: Uint8Array, plan: ReviewPlan) {
  const doc = await loadWritable(bytes,{updateMetadata:false})
  if (doc.getPageCount() !== plan.pages) fail()
  const refs = new Map<string,PDFRef>()
  for (const [pageIndex,page] of doc.getPages().entries()) {
    const expected = plan.entries.filter(e=>e.page===pageIndex), actual = page.node.lookupMaybe(N('Annots'), PDFArray)
    const {width,height}=page.getSize(), size=plan.pageSizes[pageIndex]
    if(width!==size.width||height!==size.height||page.getRotation().angle!==0)fail()
    if ((actual?.size()??0)!==expected.length) fail()
    for (const [i,e] of expected.entries()) {
      const ref=actual!.get(i)
      if (!(ref instanceof PDFRef)) return fail()
      const d=doc.context.lookup(ref,PDFDict)
      const rect=d.lookup(N('Rect'),PDFArray)
      if (d.get(N('Type'))!==N('Annot') || d.get(N('Subtype'))!==N('Text') || d.get(N('P'))!==page.ref || text(d,'NM')!==e.id || text(d,'T')!==e.author || text(d,'Contents')!==e.contents || rect.size()!==4 || [e.x,e.y,e.x+20,e.y+20].some((v,j)=>rect.lookup(j,PDFNumber).asNumber()!==v)) fail()
      if (e.kind==='note') { if (d.has(N('IRT'))||d.has(N('RT'))) fail() }
      else if (d.get(N('IRT'))!==refs.get(e.parentId)||d.get(N('RT'))!==N('R')) fail()
      if(e.kind==='status') { if(d.get(N('StateModel'))!==N('Review')||d.get(N('State'))!==N(e.state)) fail() }
      else if(d.has(N('StateModel'))||d.has(N('State'))) fail()
      refs.set(e.id,ref)
    }
  }
}
export async function openReviewSession(input: Uint8Array) {
  if (!(input instanceof Uint8Array)||!input.length||input.length>REVIEW_LIMITS.sourceBytes) return fail()
  const source=Uint8Array.from(input), sizes=admit(await loadWritable(source,{updateMetadata:false}))
  let plan=planFor(sizes,[])
  return {
    snapshot:()=>structuredClone(plan),
    add:(entry:ReviewEntry)=>{plan=planFor(sizes,[...plan.entries,entry])},
    removeThread:(id:string,confirmed:boolean)=>{
      if(confirmed!==true||!plan.entries.some(e=>e.kind==='note'&&e.id===id)) return fail()
      plan=planFor(sizes,plan.entries.filter(e=>e.id!==id&&(e.kind==='note'||e.parentId!==id)))
    },
    async prepareCopy(confirmed:boolean) {
      if(confirmed!==true) return fail()
      const snapshot=structuredClone(plan), doc=await loadWritable(source,{updateMetadata:false})
      admit(doc)
      const refs=new Map<string,PDFRef>()
      for(const entry of snapshot.entries){
        const {id,x,y,author,contents}=entry, page=doc.getPage(entry.page)
        const d=doc.context.obj({Type:'Annot',Subtype:'Text',P:page.ref,Rect:[x,y,x+20,y+20],Name:'Note',Open:false,F:0,NM:PDFHexString.fromText(id),T:PDFHexString.fromText(author),Contents:PDFHexString.fromText(contents)})
        if(entry.kind!=='note') {const parent=refs.get(entry.parentId);if(!parent)return fail();d.set(N('IRT'),parent);d.set(N('RT'),N('R'))}
        if(entry.kind==='status'){d.set(N('StateModel'),N('Review'));d.set(N('State'),N(entry.state))}
        const ref=doc.context.register(d);refs.set(id,ref)
        let annots=page.node.lookupMaybe(N('Annots'),PDFArray)
        if(!annots){annots=doc.context.obj([]);page.node.set(N('Annots'),annots)}
        annots.push(ref)
      }
      const bytes=await doc.save({updateFieldAppearances:false})
      await verifyCopy(bytes,snapshot)
      return bytes
    },
  }
}
