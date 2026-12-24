import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {PDFDocument,degrees,rgb} from 'pdf-lib'
import type {PDFDocumentProxy} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {expect,test} from 'vitest'
import {assertRenderedImages,openDocument} from '../../src/engines/pdfjs'
import {normalizePdfImageOptions,planPdfImagePage} from '../../src/tools/pdfImagePlan'

// Fixed generated outputs only. No user source, decoder, general SVG
// admission, arbitrary markup, or production export API.
const cap={side:512,pixels:262144,png:512*1024,output:1024*1024,pdf:64*1024,pages:2,dpi:96} as const
const fail=()=>new Error('Outside the fixed synthetic raster output bounds')
function frameBounds(width:number,height:number){
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width>cap.side||height>cap.side||width*height>cap.pixels)throw fail()
 return width*height
}
function fixedSvg(png:Uint8Array,width:number,height:number){
 frameBounds(width,height)
 if(png.length<33||png.length>cap.png||!Buffer.from(png.subarray(0,8)).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw fail()
 const h=new DataView(png.buffer,png.byteOffset,png.byteLength)
 if(h.getUint32(8)!==13||h.getUint32(12)!==0x49484452||h.getUint32(16)!==width||h.getUint32(20)!==height)throw fail()
 // Only a fixed image element with bytes produced by our own renderer.
 // No text, script, style, external reference, input markup or URL to parse.
 const xml='<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'"><image x="0" y="0" width="'+width+'" height="'+height+'" xlink:href="data:image/png;base64,'+Buffer.from(png).toString('base64')+'"/></svg>'
 const bytes=new TextEncoder().encode(xml)
 if(bytes.length>cap.output)throw fail()
 return bytes
}
function fixedRgbTiff(rgba:Uint8Array|Uint8ClampedArray,width:number,height:number){
 const pixels=frameBounds(width,height)
 if(rgba.length!==4*pixels)throw fail()
 // This subset requires opaque renders. Never silently discard transparency.
 for(let i=3;i<rgba.length;i+=4)if(rgba[i]!==255)throw fail()
 // Classic TIFF little endian, one IFD, one chunky RGB strip, no metadata,
 // alpha, compression, palette, arbitrary tags or multi-image chains.
 const short=3,long=4,rational=5
 const fields=14,ifd=8,bits=ifd+2+fields*12+4,xres=bits+6,yres=xres+8,strip=yres+8
 const bytes=new Uint8Array(strip+pixels*3)
 if(bytes.length>cap.output)throw fail()
 const d=new DataView(bytes.buffer)
 d.setUint16(0,0x4949,true);d.setUint16(2,42,true);d.setUint32(4,ifd,true);d.setUint16(ifd,fields,true)
 const entries=[
  [256,long,1,width],[257,long,1,height],[258,short,3,bits],[259,short,1,1],[262,short,1,2],
  [273,long,1,strip],[274,short,1,1],[277,short,1,3],[278,long,1,height],[279,long,1,pixels*3],
  [282,rational,1,xres],[283,rational,1,yres],[284,short,1,1],[296,short,1,2]
 ]
 for(const [i,[tag,type,count,value]] of entries.entries()){
  const o=ifd+2+i*12;d.setUint16(o,tag,true);d.setUint16(o+2,type,true);d.setUint32(o+4,count,true)
  if(type===short&&count===1)d.setUint16(o+8,value,true);else d.setUint32(o+8,value,true)
 }
 d.setUint32(ifd+2+fields*12,0,true)
 for(let i=0;i<3;i++)d.setUint16(bits+i*2,8,true)
 for(const o of [xres,yres]){d.setUint32(o,cap.dpi,true);d.setUint32(o+4,1,true)}
 for(let i=0,j=strip;i<rgba.length;i+=4,j+=3){bytes[j]=rgba[i];bytes[j+1]=rgba[i+1];bytes[j+2]=rgba[i+2]}
 return bytes
}
async function fixture(){
 const d=await PDFDocument.create({updateMetadata:false})
 for(const [crop,rotate] of [[[12,12,180,144],90],[[9,15,150,180],270]] as const){
  const p=d.addPage([240,240]);p.setCropBox(crop[0],crop[1],crop[2],crop[3]);p.setRotation(degrees(rotate))
  p.drawRectangle({x:30,y:30,width:36,height:36,color:rgb(1,0,0)})
  p.drawRectangle({x:90,y:90,width:42,height:36,color:rgb(0,0,1)})
  p.drawRectangle({x:105,y:30,width:30,height:36,color:rgb(0,1,0)})
 }
 return d.save()
}
// PDF.js's already locked Node canvas factory (its optional native canvas
// dependency is in the existing lockfile). Use the existing document adapter,
// image planning and missing-image guard; this is not browser-specific proof.
type Factory={create(width:number,height:number):{canvas:{toBuffer(mime:'image/png'):Uint8Array};context:{getImageData(x:number,y:number,w:number,h:number):{data:Uint8ClampedArray}}};destroy(pair:unknown):void}
test('fixed mixed crop/rotation PDF.js renders, inert SVG raster wrapper and uncompressed single-page RGB TIFF independently reopen',async()=>{
 const bytes=await fixture(),original=bytes.slice(),options=normalizePdfImageOptions({format:'png',background:'white',dpi:cap.dpi})
 const doc=await openDocument(bytes,{strict:true,quiet:true,signal:new AbortController().signal,maxPages:cap.pages,maxBytes:cap.pdf,maxCanvasBytes:cap.pixels*4})
 try{
  expect(doc.numPages).toBe(2)
  const factory=(doc as unknown as PDFDocumentProxy).canvasFactory as Factory
  for(let i=1;i<=doc.numPages;i++){
   const p=await doc.getPage(i)
   const plan=planPdfImagePage(p,i,options)
   frameBounds(plan.width,plan.height)
   expect([plan.width,plan.height,plan.rotation]).toEqual(i===1?[192,240,90]:[240,200,270])
   const pair=factory.create(plan.width,plan.height)
   try{
    await p.render({canvas:pair.canvas,canvasContext:pair.context,viewport:plan.viewport,background:'#fff'}).promise
    await assertRenderedImages(p,()=>false)
    const png=pair.canvas.toBuffer('image/png'),rgba=pair.context.getImageData(0,0,plan.width,plan.height).data
    const svg=fixedSvg(png,plan.width,plan.height),tiff=fixedRgbTiff(rgba,plan.width,plan.height)
    expect(fixedSvg(png,plan.width,plan.height)).toEqual(svg);expect(fixedRgbTiff(rgba,plan.width,plan.height)).toEqual(tiff)
    expect(()=>fixedSvg(png,plan.width-1,plan.height)).toThrow('Outside the fixed')
    expect(tiff.length).toBe(204+plan.width*plan.height*3)
    const result=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./verify.py',import.meta.url))],{
     input:JSON.stringify({pdf:Buffer.from(bytes).toString('base64'),page:i,png:Buffer.from(png).toString('base64'),svg:Buffer.from(svg).toString('base64'),tiff:Buffer.from(tiff).toString('base64')}),
     encoding:'utf8',maxBuffer:10_000
    }))
    expect(result).toEqual({reader:'PyMuPDF+Pillow+ElementTree',page:i,width:plan.width,height:plan.height,rotation:plan.rotation,svgRasterEqual:true,tiffRasterEqual:true,independentSourceInteriors:true,svgBytes:svg.length,tiffBytes:tiff.length})
    console.info(JSON.stringify({fixturePage:i,width:plan.width,height:plan.height,pngBytes:png.length,svgBytes:svg.length,tiffBytes:tiff.length,independentReadback:'passed'}))
   }finally{factory.destroy(pair);p.cleanup()}
  }
 }finally{await doc.destroy()}
 expect(bytes).toEqual(original)
})
test('fixed export caps and opaque RGB subset refuse impossible dimensions or wrong frame shape before output',()=>{
 for(const dim of [[0,1],[513,1],[1,513],[1.5,2],[-1,12],[NaN,1]])expect(()=>frameBounds(dim[0],dim[1])).toThrow('Outside the fixed')
 expect(frameBounds(512,512)).toBe(cap.pixels)
 expect(fixedRgbTiff(new Uint8Array(cap.pixels*4).fill(255),512,512).length).toBe(204+cap.pixels*3)
 expect(()=>fixedRgbTiff(new Uint8Array([0,0,0,255]),2,1)).toThrow()
 expect(()=>fixedRgbTiff(new Uint8Array([0,0,0,128]),1,1)).toThrow()
 expect(()=>fixedSvg(new Uint8Array(33),1,1)).toThrow()
 expect(()=>fixedSvg(new Uint8Array(cap.png+1),1,1)).toThrow()
})
