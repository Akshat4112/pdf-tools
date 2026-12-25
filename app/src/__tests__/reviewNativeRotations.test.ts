import {it,expect} from 'vitest'
import {PDFDocument,degrees,rgb} from 'pdf-lib'
import {startEditorExport} from '../tools/editorFlow'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {openDocument} from '../engines/pdfjs'
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
it('all rotation geometry and source invariants',async()=>{
const d=await PDFDocument.create();for(const r of [0,90,180,270]){const p=d.addPage([350,350]);p.setMediaBox(-10,-20,350,380);p.setCropBox(30,40,180,240);p.setRotation(degrees(r));p.drawRectangle({x:40,y:60,width:130,height:180,color:rgb(.8,.3,.2)});p.drawText('Text '+r,{x:45,y:200})}
const bytes=await d.save(); const objects=Array.from({length:4},(_,i)=>({id:'m'+i,pageNumber:i+1,kind:'ellipse' as const,opacity:.6,strokeWidth:8,color:'#1a2b3c',fillColor:'#ffffff',rect:{x:12,y:15,width:100,height:140}}));let j=startEditorExport({file:{displayName:'test.pdf',bytes},assets:[],objects,markOutput:'native-shapes'});await j.completion;expect(j.error).toBeUndefined();const native=j.result!.bytes; const parsed=await openDocument(native,{strict:true});try{expect(parsed.numPages).toBe(4);for(let n=1;n<=4;n++){const page=await parsed.getPage(n) as unknown as PDFPageProxy;expect(page.rotate).toBe((n-1)*90);expect((await page.getAnnotations()).map(a=>a.subtype)).toEqual(['Circle'])}}finally{await parsed.destroy()};j=startEditorExport({file:{displayName:'test.pdf',bytes},assets:[],objects});await j.completion;expect(j.error).toBeUndefined();const proof=process.env.PDF_EDITOR_NATIVE_PROOF_DIR;if(proof){await writeFile(join(proof,'rot-native.pdf'),native);await writeFile(join(proof,'rot-flat.pdf'),j.result!.bytes);await writeFile(join(proof,'rot-source.pdf'),bytes)}
})
