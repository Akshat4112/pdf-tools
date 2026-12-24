import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {PDFDocument,degrees,rgb} from 'pdf-lib'
import type {PDFPageProxy} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {test,expect} from 'vitest'
import {openDocument} from '../../src/engines/pdfjs'

// Fixed project-owned synthetic drawing and manually selected reference
// coordinates only. Nothing here is an app input or a general takeoff engine.
type Point=readonly [number,number]
type Bounds={width:number;height:number}
type Drawing={size:Point;crop:readonly [number,number,number,number];rotation:number;reference:readonly [Point,Point];knownM:number;rectangle:readonly [Point,Point,Point,Point];markers:Point[]}
const drawings:Drawing[]=[
 {size:[300,260],crop:[20,10,250,230],rotation:90,reference:[[40,35],[140,35]],knownM:5,rectangle:[[60,85],[140,85],[140,145],[60,145]],markers:[[190,90],[210,110],[190,140]]},
 {size:[340,280],crop:[15,30,300,220],rotation:270,reference:[[35,50],[135,50]],knownM:2,rectangle:[[50,95],[170,95],[170,185],[50,185]],markers:[[210,100],[240,100],[210,140],[240,140]]}
]
const expected=[{distanceM:5,areaM2:12,perimeterM:14,count:3},{distanceM:3,areaM2:4.32,perimeterM:8.4,count:4}]
const near=(a:number,b:number)=>Math.abs(a-b)<1e-8
const distance=(a:Point,b:Point)=>Math.hypot(b[0]-a[0],b[1]-a[1])
const refuse=()=>new Error('Unsupported fixed synthetic measurement')
function inBounds(point:Point,bounds:Bounds){return point.every(Number.isFinite)&&point[0]>=0&&point[0]<=bounds.width&&point[1]>=0&&point[1]<=bounds.height}
function calibration(a:Point,b:Point,knownM:number,bounds:Bounds){
 const pixels=distance(a,b)
 if(!inBounds(a,bounds)||!inBounds(b,bounds)||!Number.isFinite(knownM)||knownM<=0||knownM>100||pixels<=1e-8)throw refuse()
 return knownM/pixels
}
function measuredRectangle(corners:readonly [Point,Point,Point,Point],factor:number,bounds:Bounds){
 if(corners.some(p=>!inBounds(p,bounds))||!Number.isFinite(factor)||factor<=0)throw refuse()
 const lengths=corners.map((p,i)=>distance(p,corners[(i+1)%4]))
 const vectors=corners.map((p,i)=>[corners[(i+1)%4][0]-p[0],corners[(i+1)%4][1]-p[1]])
 if(lengths.some(n=>n<1e-8)||!near(lengths[0],lengths[2])||!near(lengths[1],lengths[3])||
    vectors.some((v,i)=>!near(v[0]*vectors[(i+1)%4][0]+v[1]*vectors[(i+1)%4][1],0)))throw refuse()
 const area=Math.abs(corners.reduce((sum,p,i)=>sum+p[0]*corners[(i+1)%4][1]-p[1]*corners[(i+1)%4][0],0))/2
 if(!near(area,lengths[0]*lengths[1]))throw refuse()
 return {distanceM:distance(corners[0],corners[2])*factor,areaM2:area*factor*factor,perimeterM:lengths.reduce((sum,n)=>sum+n,0)*factor}
}
function selectedCount(points:Point[],bounds:Bounds){
 if(points.length<1||points.length>8||points.some(x=>!inBounds(x,bounds))||points.some((p,i)=>points.slice(0,i).some(q=>distance(p,q)<1e-8)))throw refuse()
 return points.length
}
async function fixture(){
 const pdf=await PDFDocument.create({updateMetadata:false})
 for(const drawing of drawings){
  const p=pdf.addPage([...drawing.size]);p.setCropBox(...drawing.crop);p.setRotation(degrees(drawing.rotation))
  const [a,b]=drawing.reference,[c,,e]=drawing.rectangle
  p.drawLine({start:{x:a[0],y:a[1]},end:{x:b[0],y:b[1]},thickness:2,color:rgb(1,0,0)})
  p.drawRectangle({x:c[0],y:c[1],width:e[0]-c[0],height:e[1]-c[1],borderWidth:1,borderColor:rgb(0,0,1)})
  p.drawLine({start:{x:c[0],y:c[1]},end:{x:e[0],y:e[1]},thickness:1,color:rgb(0,1,0)})
  for(const [x,y] of drawing.markers)p.drawRectangle({x:x-4,y:y-4,width:8,height:8,color:rgb(0,0,0)})
 }
 return pdf.save()
}
const round=(n:number)=>Math.round(n*1e9)/1e9
type Entry={page:number;knownLengthM:number;referenceViewportUnits:number;metresPerViewportUnit:number;distanceM:number;areaM2:number;perimeterM:number;count:number}
const columns=['page','knownLengthM','referenceViewportUnits','metresPerViewportUnit','distanceM','areaM2','perimeterM','count'] as const
function summaries(entries:Entry[]){
 // Fixed numeric-only schema; no document name, path, text or editable data.
 return {json:JSON.stringify({schema:1,scope:'fixed-synthetic',units:{distance:'m',area:'m²',perimeter:'m',count:'items'},entries}),csv:[columns.join(','),...entries.map(e=>columns.map(k=>e[k]).join(','))].join('\n')+'\n'}
}
async function actualViewportMeasurements(bytes:Uint8Array,scale:number):Promise<Entry[]>{
 const doc=await openDocument(bytes,{strict:true,quiet:true,signal:new AbortController().signal,maxPages:2,maxBytes:128*1024})
 try{
  expect(doc.numPages).toBe(2)
  const entries:Entry[]=[]
  for(const [i,drawing] of drawings.entries()){
   const page=await doc.getPage(i+1) as unknown as PDFPageProxy
   try{
    expect(page.rotate).toBe(drawing.rotation);expect(page.userUnit).toBe(1)
    const v=page.getViewport({scale})
    expect(v.width).toBeCloseTo(drawing.crop[3]*scale,8);expect(v.height).toBeCloseTo(drawing.crop[2]*scale,8)
    const project=(p:Point):Point=>{const [x,y]=v.convertToViewportPoint(p[0],p[1]);expect(v.convertToPdfPoint(x,y)).toEqual([p[0],p[1]]);return [x,y]}
    const [a,b]=drawing.reference.map(project),factor=calibration(a,b,drawing.knownM,v)
    const corners=drawing.rectangle.map(project) as unknown as [Point,Point,Point,Point]
    const metrics=measuredRectangle(corners,factor,v),count=selectedCount(drawing.markers.map(project),v)
    const entry={page:i+1,knownLengthM:drawing.knownM,referenceViewportUnits:round(distance(a,b)),metresPerViewportUnit:round(factor),distanceM:round(metrics.distanceM),areaM2:round(metrics.areaM2),perimeterM:round(metrics.perimeterM),count}
    expect({distanceM:entry.distanceM,areaM2:entry.areaM2,perimeterM:entry.perimeterM,count}).toEqual(expected[i])
    entries.push(entry)
   }finally{page.cleanup()}
  }
  return entries
 }finally{await doc.destroy()}
}
test('actual two-page known-scale drawing: calibration, distance, rectangle area/perimeter and manual count at both viewport scales; independently checked JSON and CSV',async()=>{
 const bytes=await fixture(),original=bytes.slice()
 for(const scale of [1,2.5]){
  const entries=await actualViewportMeasurements(bytes,scale),exported=summaries(entries)
  expect(JSON.parse(exported.json).entries).toEqual(entries)
  const report=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./verify.py',import.meta.url))],{
   encoding:'utf8',input:JSON.stringify({pdf:Buffer.from(bytes).toString('base64'),scale,...exported}),maxBuffer:10_000
  }))
  expect(report).toEqual({reader:'PyMuPDF',pages:2,calibrations:2,distances:2,areas:2,perimeters:2,manualCounts:[3,4],exports:['json','csv']})
 }
 expect(bytes).toEqual(original)
})
test('fixed mathematical refusal controls: invalid or zero-length calibration, out-of-bounds vertices, nonrectangular and repeated selections',()=>{
 const bounds={width:200,height:200},a:Point=[10,10],b:Point=[110,10]
 expect(calibration(a,b,5,bounds)).toBeCloseTo(.05,8)
 for(const known of [0,-1,NaN])expect(()=>calibration(a,b,known,bounds)).toThrow('Unsupported fixed synthetic')
 expect(()=>calibration(a,a,5,bounds)).toThrow()
 expect(()=>calibration(a,[201,10],5,bounds)).toThrow()
 expect(()=>measuredRectangle([a,b,[40,150],[10,100]],.05,bounds)).toThrow()
 expect(()=>measuredRectangle([a,b,[110,210],[10,210]],.05,bounds)).toThrow()
 expect(()=>selectedCount([a,a],bounds)).toThrow()
 expect(()=>selectedCount([[201,0]],bounds)).toThrow()
})
