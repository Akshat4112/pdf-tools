import {PDFDocument,PDFName,PDFString,type PDFRef} from 'pdf-lib'
export const nestedText=new TextEncoder().encode('Synthetic second leaf: Grüße.\n')
export type NestedVariant='ordinary'|'bad-limits'|'root-limits'|'duplicate-key'|'out-of-order'|'leaf-alias'|'spec-alias'|'deep'|'non-ascii'|'compressed'|'portfolio'|'oversize'|'too-many-leaves'|'spec-value'|'spec-type'|'spec-missing-type'
export async function makeNestedAttachmentFixture(variant:NestedVariant='ordinary'){
 const doc=await PDFDocument.create({updateMetadata:false}),ctx=doc.context
 doc.addPage([180,240]);doc.addPage([240,180])
 const name=(key:string)=>PDFString.of(key)
 const firstText=new TextEncoder().encode('Synthetic first leaf.\n')
 function spec(key:string,bytes:Uint8Array,compressed=false){
  const properties={Type:'EmbeddedFile',Subtype:PDFName.of('text/plain'),Params:{Size:bytes.length}}
  const stream=ctx.register(compressed?ctx.flateStream(bytes,properties):ctx.stream(bytes,properties))
  return ctx.register(ctx.obj({Type:'Filespec',F:name(key),UF:name(key),EF:{F:stream}}))
 }
 function leaf(key:string,file:PDFRef,limit=key){
  return ctx.register(ctx.obj({Names:[name(key),file],Limits:[name(limit),name(limit)]}))
 }
 const first=spec('alpha.txt',firstText),secondKey=variant==='duplicate-key'?'alpha.txt':variant==='non-ascii'?'über.txt':'zulu.txt'
 const payload=variant==='oversize'?new Uint8Array(256*1024+1).fill(65):nestedText
 const second=variant==='spec-alias'?first:variant==='spec-value'?ctx.register(ctx.obj(17)):
  variant==='spec-type'?ctx.register(ctx.obj({Type:'Page'})):variant==='spec-missing-type'?ctx.register(ctx.obj({F:name(secondKey)})):
  spec(secondKey,payload,variant==='compressed')
 const a=leaf('alpha.txt',first),z=leaf(secondKey,second,variant==='bad-limits'?'wrong.txt':secondKey)
 let children=[a,z]
 if(variant==='out-of-order')children=[z,a]
 if(variant==='leaf-alias')children=[a,a]
 if(variant==='deep')children=[a,ctx.register(ctx.obj({Kids:[z],Limits:[name(secondKey),name(secondKey)]}))]
 if(variant==='too-many-leaves')children=Array.from({length:9},(_,i)=>leaf('a'+i+'.txt',spec('a'+i+'.txt',firstText)))
 const root=ctx.obj({Kids:children,Limits:[name('alpha.txt'),name(variant==='root-limits'?'wrong.txt':secondKey)]})
 doc.catalog.set(PDFName.of('Names'),ctx.obj({EmbeddedFiles:root}))
 if(variant==='portfolio')doc.catalog.set(PDFName.of('Collection'),ctx.obj({Type:'Collection',View:'D'}))
 return doc.save({useObjectStreams:false})
}
