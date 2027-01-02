/** Synthetic generated rasters only. No camera, upload, document picker or OCR. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdtemp,readFile,rm,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFixtureScanSession } from './scan-stack.mjs'

// Reuse the already locked spike's installed canvas/PDF libraries; no new
// runtime dependencies, OCR engine import or model use in this fixture.
const lock=await readFile(new URL('../pt-sp-005/package-lock.json',import.meta.url))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
assert.equal(sha(lock),'36f7908515939a601fbf582e3bb09b29f8188a0c6e1c230137906405bf288178')
const require=createRequire(new URL('../pt-sp-005/package.json',import.meta.url))
const {createCanvas}=require('@napi-rs/canvas')
const {PDFDocument}=require('pdf-lib')
function raster(width,height,color,marker){
  const rgba=new Uint8ClampedArray(width*height*4)
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const c=x<width/2&&y<height/2?marker:color
    rgba.set([...c,255],4*(y*width+x))
  }
  return {width,height,rgba}
}
function png(frame){
  const canvas=createCanvas(frame.width,frame.height)
  try{
    const ctx=canvas.getContext('2d'),image=ctx.createImageData(frame.width,frame.height)
    image.data.set(frame.rgba);ctx.putImageData(image,0,0)
    return canvas.toBuffer('image/png')
  }finally{canvas.width=canvas.height=1}
}
const rgb=frame=>{
  const out=Buffer.alloc(frame.width*frame.height*3)
  for(let i=0,j=0;i<frame.rgba.length;i+=4,j+=3){out[j]=frame.rgba[i];out[j+1]=frame.rgba[i+1];out[j+2]=frame.rgba[i+2]}
  return out
}
const video={srcObject:null}, track={stopped:0,stop(){this.stopped++}}, grants=[]
const stream={getTracks:()=>[track]}
const s=createFixtureScanSession({fixtureOnly:true,video,openMock:async o=>{grants.push(o);return stream}})
const temp=await mkdtemp(join(tmpdir(),'synthetic-scan-pdf-'))
let prepared=[]
try{
  assert.equal(grants.length,0);await assert.rejects(s.requestPreview(false));assert.equal(grants.length,0)
  await s.requestPreview(true)
  const a=s.capture(raster(150,110,[255,210,210],[210,25,25]))
  const b=s.capture(raster(130,100,[220,220,255],[15,15,210]))
  const c=s.capture(raster(170,120,[235,245,210],[110,160,20]))
  const optA={corners:[[5,8],[143,4],[147,104],[3,106]],width:120,height:90}
  const optB={corners:[[5,4],[124,7],[126,95],[2,90]],width:100,height:75,grayscale:true,brightness:10}
  const optC={corners:[[18,10],[160,3],[165,115],[6,112]],width:140,height:96,contrast:1.1,rotation:90}
  s.review(a,optA,true);s.review(b,optB,true);s.review(c,optC,true)
  // Retake replaces the original blue page while preserving its page identity.
  const retake=raster(130,100,[245,235,150],[80,40,10])
  s.retake(b,retake);assert.throws(()=>s.prepare())
  s.review(b,optB,true);s.reorder([c,b,a]);s.stopPreview()
  prepared=s.prepare();assert.deepEqual(prepared.map(p=>p.id),[c,b,a])
  assert.deepEqual(prepared.map(p=>[p.width,p.height]),[[96,140],[100,75],[120,90]])
  // Clear camera session and the captured/review rasters before PDF writing.
  s.exit();assert.equal(track.stopped,1);assert.equal(video.srcObject,null)
  assert.equal(s.summary().storedPixels,0);assert.deepEqual(s.summary().pages,[])
  const pdf=await PDFDocument.create()
  for(const frame of prepared){
    const image=await pdf.embedPng(png(frame)),page=pdf.addPage([frame.width,frame.height])
    page.drawImage(image,{x:0,y:0,width:frame.width,height:frame.height})
  }
  const bytes=Buffer.from(await pdf.save()),file=join(temp,'synthetic-scan.pdf')
  await writeFile(file,bytes,{flag:'wx',mode:0o600})
  const reopened=await readFile(file);assert.deepEqual(reopened,bytes)
  const receipt=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./verify-scan-pdf-fixture.py',import.meta.url))],{
    input:JSON.stringify({pdfBytes:reopened.toString('base64'),pages:prepared.map(frame=>({id:frame.id,
      width:frame.width,height:frame.height,rgbSha256:sha(rgb(frame))}))}),encoding:'utf8',maxBuffer:10_000,
  }))
  console.log(JSON.stringify({scope:'synthetic raster cleanup and actual PDF local-file readback',mockGrants:grants.length,
    mockTracksStopped:track.stopped,sourceCleared:true,retakenPage:b,clockwiseRotatedPage:c,order:prepared.map(p=>p.id),pdfSha256:sha(bytes),...receipt}))
}finally{
  s.exit();for(const frame of prepared)frame.rgba.fill(0)
  await rm(temp,{recursive:true,force:true})
}
