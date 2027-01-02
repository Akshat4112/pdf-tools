import {toolError} from '../registry'
export type Channel='original'|'red'|'blue'
export interface Options {opacity:number;scale:number;dx:number;dy:number;alignment:'center'|'top-left';baseColor:Channel;topColor:Channel;pageMapping?:string}
export interface Geometry {width:number;height:number}
export const limits=Object.freeze({combinedBytes:10*1048576,outputBytes:20*1048576,pages:4,sidePt:1200,pixels:2_000_000,totalPixels:10_000_000,objects:20_000,sourceImagePixels:8_000_000,dpi:96})
export const defaults:Options={opacity:.5,scale:1,dx:0,dy:0,alignment:'center',baseColor:'original',topColor:'original'}
/** Assign precisely one 1-based overlay page to every original base page.
 * Empty mapping retains legacy equal-count, in-order pairing. Explicit mappings
 * may repeat overlay pages, but never skip or reorder base pages. */
export function resolvePageMapping(baseCount:number,topCount:number,mapping=''):number[]{
 if(![baseCount,topCount].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=limits.pages))
  throw toolError('E-CONFIG-01','Choose ordinary PDFs with 1–4 pages each.','fix-field')
 const invalid=()=>toolError('E-CONFIG-01','Enter one overlay page number for each base page, separated by commas, within the overlay page count.','fix-field')
 if(typeof mapping!=='string'||mapping.length>64)throw invalid()
 if(!mapping.trim()){
  if(baseCount!==topCount)throw toolError('E-CONFIG-01','Choose PDFs with matching page counts or specify an explicit overlay page mapping (1–4 pages each).','fix-field')
  return Array.from({length:baseCount},(_,i)=>i+1)
 }
 const parts=mapping.split(',').map(p=>p.trim())
 if(parts.length!==baseCount||parts.some(p=>!/^[1-4]$/.test(p)||Number(p)>topCount))throw invalid()
 return parts.map(Number)
}
export function placement(base:Geometry,top:Geometry,o:Options){
 if(![base.width,base.height,top.width,top.height].every(n=>Number.isFinite(n)&&n>0&&n<=limits.sidePt)||
 ![o.opacity,o.scale,o.dx,o.dy].every(Number.isFinite)||o.opacity<.05||o.opacity>1||o.scale<.1||o.scale>1||
 !['center','top-left'].includes(o.alignment)||!['original','red','blue'].includes(o.baseColor)||!['original','red','blue'].includes(o.topColor))throw toolError('E-CONFIG-01','Choose valid page geometry, opacity 5–100%, scale 10–100%, alignment and color channels.','fix-field')
 const scale=Math.min(base.width/top.width,base.height/top.height)*o.scale
 const w=top.width*scale,h=top.height*scale
 const x=(o.alignment==='center'?(base.width-w)/2:0)+o.dx
 const y=(o.alignment==='center'?(base.height-h)/2:base.height-h)-o.dy
 if(x < -1e-8||y < -1e-8||x+w>base.width+1e-8||y+h>base.height+1e-8)throw toolError('E-CONFIG-01','Overlay would extend outside a base page. Reduce scale or offsets.','fix-field')
 return {x,y,w,h,scale}
}
/** Luminance-based visual tint: black ink becomes chosen color; white becomes transparent.
 * It is not PDF color management or exact separation of print channels. */
export function tintPixels(data:Uint8ClampedArray,channel:Exclude<Channel,'original'>){
 const [r,g,b]=channel==='red'?[255,0,0]:[0,0,255]
 for(let i=0;i<data.length;i+=4){
  const light=(.2126*data[i]+.7152*data[i+1]+.0722*data[i+2])/255
  data[i+3]=Math.round(data[i+3]*(1-light));data[i]=r;data[i+1]=g;data[i+2]=b
 }
}
