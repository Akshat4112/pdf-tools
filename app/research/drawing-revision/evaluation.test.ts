import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {PDFDocument,degrees,rgb} from 'pdf-lib'
import * as lib from 'pdf-lib'
import type {PDFDocumentProxy,PDFPageProxy} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {expect,test} from 'vitest'
import {openDocument} from '../../src/engines/pdfjs'
import {loadWritable} from '../../src/engines/pdflib'
import {assertDeleteCopySupported,assertPageCopyGraph} from '../../src/engines/pageCopyGuard'
import {startEditorExport} from '../../src/tools/editorFlow'
import type {NativeShape} from '../../src/editor/nativeMarks'

// Fixed project-owned drawings only; no external source or general transfer API.
const refused=()=>new Error('Outside fixed synthetic drawing revision evaluation')
const mark:NativeShape={kind:'rectangle',id:'review-a101',pageNumber:1,rect:{x:65,y:70,width:42,height:32},color:'#e02020',strokeWidth:2,opacity:.75}
const anchors=[[35,40],[135,65],[85,195]] as const
const colors=[[255,0,0],[0,255,0],[0,0,255]] as const
type SheetId='A101'|'A102'|'A103'
type PageSpec={id:SheetId;rev:'A'|'B';shift?:number;width?:number}
async function fixture(specs:PageSpec[]){
 const d=await PDFDocument.create({updateMetadata:false}), font=await d.embedFont(lib.StandardFonts.Helvetica)
 for(const s of specs){
  const p=d.addPage([210,270]);p.setCropBox(10,15,s.width??180,240);p.setRotation(degrees(90))
  p.drawText(s.id+' REV '+s.rev,{x:30,y:220,size:12,font})
  p.drawText(s.rev==='A'?'ORIGINAL':'REVISED',{x:30,y:165,size:12,font})
  for(const [i,[x,y]] of anchors.entries())p.drawRectangle({x:x-5+(s.shift??0),y:y-5,width:10,height:10,color:rgb(colors[i][0]/255,colors[i][1]/255,colors[i][2]/255)})
 }
 return d.save()
}
type Factory={create(w:number,h:number):{canvas:{toBuffer(mime:'image/png'):Uint8Array};context:{getImageData(x:number,y:number,w:number,h:number):{data:Uint8ClampedArray}}};destroy(pair:unknown):void}
type Point=number[]
type Sheet={id:string;rev:string;view:number[];rotation:number;anchors:Point[];rect:number[]|null;png:Uint8Array}
async function inspect(bytes:Uint8Array):Promise<Sheet[]>{
 const doc=await openDocument(bytes,{strict:true,quiet:true,maxPages:3,maxBytes:128*1024,maxCanvasBytes:512*512*4})
 try{
  const result:Sheet[]=[]
  const factory=(doc as unknown as PDFDocumentProxy).canvasFactory as Factory
  for(let i=1;i<=doc.numPages;i++){
   const p=await doc.getPage(i) as unknown as PDFPageProxy
   const v=p.getViewport({scale:1}), pair=factory.create(v.width,v.height)
   try{
    if(p.userUnit!==1||p.rotate!==90||v.width!==240||v.height>180)throw refused()
    const text=await p.getTextContent(), labels=text.items.flatMap(item=>'str' in item?[item]:[]).filter(item=>/^A10[123] REV [AB]$/.test(item.str))
    if(labels.length!==1||labels[0].transform[4]!==30||labels[0].transform[5]!==220)throw refused()
    const [id,,rev]=labels[0].str.split(' ')
    const annotations=await p.getAnnotations()
    if(annotations.length>1||annotations.some(a=>a.subtype!=='Square'||!a.hasAppearance))throw refused()
    await p.render({canvas:pair.canvas,canvasContext:pair.context,viewport:v,background:'#fff'} as never).promise
    // Actual rendered interiors at known drawn physical positions, not just metadata.
    const registered=anchors.map(([x,y],j)=>{
     const q=v.convertToViewportPoint(x,y)
     if(!q.every(Number.isFinite)||q[0]<0||q[0]>=v.width||q[1]<0||q[1]>=v.height)throw refused()
     const rgba=pair.context.getImageData(Math.floor(q[0]),Math.floor(q[1]),1,1).data
     if(!colors[j].every((c,k)=>Math.abs(c-rgba[k])<=3)||rgba[3]!==255)throw refused()
     expect(v.convertToPdfPoint(q[0],q[1])).toEqual([x,y]);return q
    })
    const rect=annotations[0]?.rect??null
    if(rect){
     for(const [x,y] of [[rect[0],rect[1]],[rect[0],rect[3]],[rect[2],rect[1]],[rect[2],rect[3]]]){
      const q=v.convertToViewportPoint(x,y)
      if(!q.every(Number.isFinite)||q[0]<0||q[1]<0||q[0]>v.width||q[1]>v.height)throw refused()
      expect(v.convertToPdfPoint(q[0],q[1])).toEqual([x,y])
     }
    }
    result.push({id,rev,view:[...p.view],rotation:p.rotate,anchors:registered,rect,png:pair.canvas.toBuffer('image/png')})
   }finally{factory.destroy(pair);p.cleanup()}
  }
  return result
 }finally{await doc.destroy()}
}
function mapping(old:Sheet[],donor:Sheet[]){
 if(new Set(old.map(p=>p.id)).size!==old.length||new Set(donor.map(p=>p.id)).size!==donor.length||old.some(p=>p.rev!=='A')||donor.some(p=>p.rev!=='B'||p.rect)||donor.some(p=>!old.some(q=>q.id===p.id)))throw refused()
 return old.map((p,i)=>{
  const j=donor.findIndex(q=>q.id===p.id)
  if(j<0){if(p.rect)throw refused();return {id:p.id,slot:i,donor:null}}
  const q=donor[j]
  if(JSON.stringify([p.view,p.rotation,p.anchors])!==JSON.stringify([q.view,q.rotation,q.anchors]))throw refused()
  return {id:p.id,slot:i,donor:j}
 })
}
async function native(bytes:Uint8Array){
 const job=startEditorExport({file:{displayName:'fixed-drawing.pdf',bytes},assets:[],objects:[mark],markOutput:'native-shapes'})
 await job.completion;expect(job.error).toBeUndefined();expect(job.result?.verified).toBe(true)
 return job.result!.bytes
}
const originalSpecs:PageSpec[]=[{id:'A101',rev:'A'},{id:'A102',rev:'A'},{id:'A103',rev:'A'}]
const revisedSpecs:PageSpec[]=[{id:'A103',rev:'B'},{id:'A101',rev:'B'}]
async function preview(originalStatic:Uint8Array,oldBytes:Uint8Array,donorBytes:Uint8Array){
 const old=await inspect(oldBytes),donor=await inspect(donorBytes),map=mapping(old,donor)
 // Only the expected authored mark is recreated; never copy annotated graph.
 if(JSON.stringify(old.map(p=>p.rect))!==JSON.stringify([[73,151,119,187],null,null]))throw refused()
 const source=await loadWritable(donorBytes,{updateMetadata:false})
 const fresh=await PDFDocument.create({updateMetadata:false})
 assertDeleteCopySupported(source,lib);assertPageCopyGraph(source,[0,1],lib)
 const unchangedDoc=await loadWritable(originalStatic,{updateMetadata:false})
 const N=lib.PDFName.of
 assertDeleteCopySupported(unchangedDoc,lib);assertPageCopyGraph(unchangedDoc,[1],lib)
 for(const row of map){
  if(row.donor===null){
   if(row.slot!==1)throw refused()
   fresh.addPage((await fresh.copyPages(unchangedDoc,[1]))[0])
  }else{
   const p=(await fresh.copyPages(source,[row.donor]))[0]
   expect(p.node.lookupMaybe(N('Annots'),lib.PDFArray)?.size()??0).toBe(0);fresh.addPage(p)
  }
 }
 const bytes=await native(await fresh.save()),sheets=await inspect(bytes)
 return {map,bytes,sheets,accept:(confirmed:boolean)=>{if(!confirmed)throw refused();return bytes.slice()}}
}
test('fixed verified sheet IDs and rendered preview of reordered donors; native rectangle and independent source/unchanged page readback',async()=>{
 const originalStatic=await fixture(originalSpecs),staticBefore=originalStatic.slice(),old=await native(originalStatic),donor=await fixture(revisedSpecs),oldBefore=old.slice(),donorBefore=donor.slice()
 const p=await preview(originalStatic,old,donor)
 expect(p.map).toEqual([{id:'A101',slot:0,donor:1},{id:'A102',slot:1,donor:null},{id:'A103',slot:2,donor:0}])
 expect(p.sheets.map(s=>[s.id,s.rev])).toEqual([['A101','B'],['A102','A'],['A103','B']])
 expect(()=>p.accept(false)).toThrow('Outside fixed')
 const output=p.accept(true);expect(output).toEqual(p.bytes)
 const b64=(b:Uint8Array)=>Buffer.from(b).toString('base64')
 const report=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./verify.py',import.meta.url))],{encoding:'utf8',input:JSON.stringify({old:b64(old),donor:b64(donor),output:b64(output),previews:p.sheets.map(s=>b64(s.png))}),maxBuffer:10_000}))
 expect(report).toEqual({reader:'PyMuPDF+Pillow',pageIds:['A101','A102','A103'],revisions:['B','A','B'],exactContentPixels:3,nativeRectangle:true,previewPages:3})
 expect(originalStatic).toEqual(staticBefore);expect(old).toEqual(oldBefore);expect(donor).toEqual(donorBefore)
 console.info(JSON.stringify(report))
})
test('fixed ordinary alignment, duplicate, missing marked sheet and mismatched geometry controls refuse',async()=>{
 const old=await inspect(await native(await fixture(originalSpecs)))
 for(const specs of [[revisedSpecs[0],revisedSpecs[0]],[revisedSpecs[0]],[{...revisedSpecs[1],width:170},revisedSpecs[0]],[{...revisedSpecs[1],shift:15},revisedSpecs[0]]] as PageSpec[][]){
  await expect((async()=>mapping(old,await inspect(await fixture(specs))))()).rejects.toThrow('Outside fixed')
 }
 const validDonors=await inspect(await fixture(revisedSpecs))
 const duplicate=await inspect(await fixture([originalSpecs[0],originalSpecs[0]]))
 expect(()=>mapping(duplicate,validDonors)).toThrow('Outside fixed')
 expect(()=>mapping(old.slice(0,2),validDonors)).toThrow('Outside fixed')
})
