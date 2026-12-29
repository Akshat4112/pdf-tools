import {PDFArray,PDFDict,PDFDocument,PDFName,PDFRawStream,PDFRef,PDFString} from 'pdf-lib'
import {added} from './fixture.mjs'

const N=PDFName.of
export const HASHES=Object.freeze({
 ordinary:'a38ec3674c8a70be6f7a1292bd366ff8485f6b0403498b3b0b1f92d639cb7655',
 portfolio:'e19b1ccf2de4a7d659281e042572ab80128c1e8a435d1a01f13f21c47f5ec766',
 pages:'05ae1833ba4b8983b0b93bcc2515976e23ebbbeebe17dcb2f4e3d3e53aec0956',
})
const MAX_SOURCE=64*1024,MAX_OUTPUT=128*1024,MAX_TEXT=256
const sha=async input=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',input)),byte=>byte.toString(16).padStart(2,'0')).join('')
const refuse=()=>{throw Error('outside synthetic edit scope; no output')}
const check=condition=>{if(!condition)refuse()}
const only=(dict,keys)=>dict instanceof PDFDict&&dict.keys().every(k=>keys.includes(k.decodeText()))
const decode=value=>value instanceof PDFString?value.decodeText():undefined
const count=doc=>doc.context.enumerateIndirectObjects().length

async function inspect(input){
 check(input instanceof Uint8Array&&input.length>0&&input.length<=MAX_SOURCE)
 // Freeze admission and parse the exact same copy, never caller-mutated data.
 const source=input.slice(),digest=await sha(source),kind=Object.keys(HASHES).find(k=>HASHES[k]===digest)
 check(kind)
 const doc=await PDFDocument.load(source,{updateMetadata:false,ignoreEncryption:false,throwOnInvalidObject:true})
 check(doc.getPageCount()===2&&count(doc)<=50)
 if(kind==='pages'){
  check(!doc.catalog.has(N('Names'))&&!doc.catalog.has(N('Collection')))
  return {source,doc,kind,records:[]}
 }
 check(doc.catalog.has(N('Collection'))===(kind==='portfolio'))
 const names=doc.catalog.lookup(N('Names')),tree=names?.lookup(N('EmbeddedFiles')),pairs=tree?.lookup(N('Names'))
 check(only(names,['EmbeddedFiles'])&&only(tree,['Names'])&&pairs instanceof PDFArray&&pairs.size()===4)
 const records=[]
 for(let i=0;i<4;i+=2){
  const key=decode(pairs.get(i)),specRef=pairs.get(i+1),spec=pairs.lookup(i+1)
  check(key===['original.txt','retained.txt'][i/2]&&specRef instanceof PDFRef&&only(spec,['Type','F','UF','EF']))
  check(spec.lookup(N('Type'))===N('Filespec')&&decode(spec.lookup(N('F')))===key&&decode(spec.lookup(N('UF')))===key)
  const ef=spec.lookup(N('EF')),streamRef=ef?.get(N('F')),stream=ef?.lookup(N('F'))
  check(only(ef,['F'])&&streamRef instanceof PDFRef&&stream instanceof PDFRawStream&&only(stream.dict,['Type','Subtype','Length','Params']))
  check(stream.dict.lookup(N('Type'))===N('EmbeddedFile')&&stream.dict.lookup(N('Subtype'))===N('text/plain'))
  const bytes=stream.getContents(),length=stream.dict.lookup(N('Length'))?.asNumber(),size=stream.dict.lookup(N('Params'))?.lookup(N('Size'))?.asNumber()
  check(bytes.length>0&&bytes.length<=MAX_TEXT&&length===bytes.length&&size===length)
  records.push({key,specRef,streamRef,bytes:bytes.slice()})
 }
 check(new Set(records.flatMap(r=>[r.specRef.toString(),r.streamRef.toString()])).size===4)
 return {source,doc,kind,records,pairs}
}

/** Research-only exact fixture session. No file picker, arbitrary documents,
 * source-driven names, parser decompression, attachment execution or preview. */
export function createSyntheticAttachmentSession(){
 let current,consent
 return Object.freeze({
  async list(input){
   current=consent=undefined
   const token={};current=token
   const state=await inspect(input)
   check(current===token)
   const view=Object.freeze({kind:state.kind,pages:state.doc.getPageCount(),items:Object.freeze(state.records.map((r,i)=>Object.freeze({number:i+1,name:r.key,size:r.bytes.length})))})
   current={state,view};return view
  },
  authorize(view,action,{confirmed=false}={}){
   if(!current?.state||view!==current.view||view.kind!=='ordinary'||!['add','remove','extract'].includes(action)||confirmed!==true)return null
   const token=Object.freeze({});consent={token,action};return token
  },
  async execute(view,token,{signal}={}){
   check(current?.state&&view===current.view&&consent&&token===consent.token)
   const action=consent.action,{state}=current
   const snapshot=current;consent=undefined
   check(!signal?.aborted)
   const {doc,pairs,records}=await inspect(state.source)
   check(current===snapshot&&!signal?.aborted)
   if(action==='extract')return {name:'attachment-1.txt',mime:'text/plain',bytes:records[0].bytes.slice()}
   if(action==='add'){
    const ctx=doc.context
    // Fixed authored inert text, never an externally chosen name or payload.
    const stream=ctx.register(ctx.stream(added,{Type:'EmbeddedFile',Subtype:N('text/plain'),Params:{Size:added.length}}))
    const spec=ctx.register(ctx.obj({Type:'Filespec',F:PDFString.of('added.txt'),UF:PDFString.of('added.txt'),EF:{F:stream}}))
    // Name-tree keys stay lexicographically sorted.
    pairs.insert(0,spec);pairs.insert(0,PDFString.of('added.txt'))
   }else{
    // Exact frozen source has private unique refs known to the fixture; no
    // generalized graph deletion claim. Drop both named entry AND raw objects.
    pairs.remove(1);pairs.remove(0)
    check(doc.context.delete(records[0].specRef)&&doc.context.delete(records[0].streamRef))
   }
   const bytes=await doc.save({useObjectStreams:false,addDefaultPage:false})
   check(current===snapshot&&!signal?.aborted&&bytes.length>0&&bytes.length<=MAX_OUTPUT)
   return {name:action==='add'?'synthetic-added.pdf':'synthetic-removed.pdf',mime:'application/pdf',bytes}
  },
  reset(){current=consent=undefined},
 })
}
