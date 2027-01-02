import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planPerspective,rectifyScan,SCAN_LIMITS } from './scan-cleanup.mjs'
import { createFixtureScanSession } from './scan-stack.mjs'
const frame=(width=20,height=20,fill=255)=>({width,height,rgba:new Uint8ClampedArray(width*height*4).fill(fill)})
const options=(width=20,height=20)=>({corners:[[0,0],[width-1,0],[width-1,height-1],[0,height-1]],width,height})
const at=(r,x,y)=>Array.from(r.rgba.slice((y*r.width+x)*4,(y*r.width+x)*4+4))
const point=(r,x,y,rgba)=>r.rgba.set(rgba,4*(y*r.width+x))
test('identity transform preserves opaque source bytes without mutation',()=>{
  const input=frame();point(input,3,7,[255,50,12,255]);const original=input.rgba.slice()
  const output=rectifyScan(input,options());assert.deepEqual(output.rgba,original)
  assert.deepEqual(input.rgba,original);assert.notEqual(output.rgba,input.rgba)
})
test('manual projective corners sample unique labeled corners and never mutate source',()=>{
  const input=frame(60,50)
  const corners=[[9,7],[49,3],[55,43],[4,47]]
  const colors=[[255,0,0,255],[0,255,0,255],[0,0,255,255],[0,0,0,255]]
  corners.forEach(([x,y],i)=>point(input,x,y,colors[i]))
  const original=input.rgba.slice(),output=rectifyScan(input,{corners,width:31,height:23})
  assert.deepEqual([at(output,0,0),at(output,30,0),at(output,30,22),at(output,0,22)],colors)
  assert.deepEqual(input.rgba,original)
})
test('projective center maps to diagonal intersection, not bilinear quad midpoint',()=>{
  const input=frame(61,51)
  // Diagonals of this symmetric trapezoid meet exactly at (30,20);
  // the bilinear four-corner average would be (30,25).
  point(input,30,20,[14,55,222,255]);point(input,30,25,[255,0,0,255])
  const result=rectifyScan(input,{corners:[[20,10],[40,10],[50,40],[10,40]],width:11,height:11})
  assert.deepEqual(at(result,5,5),[14,55,222,255])
})
test('explicit quarter-turn preserves labeled non-square corners and source pixels',()=>{
  const input=frame(12,8),corners=[[0,0],[11,0],[11,7],[0,7]]
  const red=[255,0,0,255],green=[0,255,0,255],blue=[0,0,255,255],black=[0,0,0,255]
  corners.forEach(([x,y],i)=>point(input,x,y,[red,green,blue,black][i]))
  const original=input.rgba.slice()
  for(const [rotation,w,h,expected] of [
    [0,12,8,[red,green,blue,black]],
    [90,8,12,[black,red,green,blue]],
    [180,12,8,[blue,black,red,green]],
    [270,8,12,[green,blue,black,red]],
  ]){
    const result=rectifyScan(input,{corners,width:12,height:8,rotation})
    assert.deepEqual([result.width,result.height],[w,h])
    assert.deepEqual([at(result,0,0),at(result,w-1,0),at(result,w-1,h-1),at(result,0,h-1)],expected)
    assert.deepEqual(input.rgba,original)
  }
  for(const rotation of [-90,360,45,NaN,'90',null])
    assert.throws(()=>rectifyScan(input,{corners,width:12,height:8,rotation}),RangeError)
})
test('bounded brightness and grayscale, alpha composites with white',()=>{
  const input=frame(20,20);point(input,10,10,[200,100,0,255]);point(input,0,0,[0,0,0,0])
  const result=rectifyScan(input,{...options(),grayscale:true,brightness:10,contrast:1})
  assert.deepEqual(at(result,10,10),[129,129,129,255]);assert.deepEqual(at(result,0,0),[255,255,255,255])
  assert.throws(()=>rectifyScan(input,{...options(),brightness:65}),RangeError)
  assert.throws(()=>rectifyScan(input,{...options(),contrast:0}),RangeError)
})
test('missing, crossed, reversed, degenerate, outside and over-budget geometry refused',()=>{
  for(const corners of [[],[[0,0],[19,19],[19,0],[0,19]],[[0,0],[0,19],[19,19],[19,0]],[[1,1],[2,1],[3,1],[4,1]],[[0,0],[20,0],[19,19],[0,19]]])
    assert.throws(()=>planPerspective(20,20,corners,20,20),RangeError)
  assert.throws(()=>rectifyScan(frame(),{...options(),width:SCAN_LIMITS.side+1}),RangeError)
  assert.throws(()=>rectifyScan({...frame(),rgba:new Uint8ClampedArray(1)},options()),TypeError)
})
function media(){
  const track={stopped:0,stop(){this.stopped++}}
  return {track,stream:{getTracks:()=>[track]}}
}
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise}}
test('mock permission only after explicit gesture, video only, stop on exit',async()=>{
  const video={srcObject:null},m=media(),calls=[]
  const s=createFixtureScanSession({fixtureOnly:true,video,openMock:async o=>{calls.push(o);return m.stream}})
  assert.equal(calls.length,0);await assert.rejects(s.requestPreview(false));assert.equal(calls.length,0)
  assert.throws(()=>s.capture(frame()))
  await s.requestPreview(true);assert.deepEqual(calls,[{video:{facingMode:{ideal:'environment'}},audio:false}])
  s.capture(frame());s.exit();assert.equal(m.track.stopped,1);assert.equal(video.srcObject,null);assert.equal(s.summary().storedPixels,0)
})
test('late mock grant after exit stops without attaching stream; denied grant can retry',async()=>{
  const video={srcObject:null},held=deferred(),m=media(),fresh=media();let calls=0
  const s=createFixtureScanSession({fixtureOnly:true,video,openMock:()=>{calls++;return calls===1?held.promise:calls===2?Promise.reject(new Error('denied')):Promise.resolve(fresh.stream)}})
  const waiting=s.requestPreview(true);s.exit();held.resolve(m.stream);await waiting
  assert.equal(m.track.stopped,1);assert.equal(video.srcObject,null)
  await s.requestPreview(true);assert.equal(s.summary().state,'unavailable')
  await s.requestPreview(true);assert.equal(s.summary().state,'preview');s.exit();assert.equal(fresh.track.stopped,1)
})
test('retake invalidates review; exact order and local copy; stop can still review captured pages',async()=>{
  const m=media(),s=createFixtureScanSession({fixtureOnly:true,video:{srcObject:null},openMock:async()=>m.stream})
  await s.requestPreview(true)
  const a=s.capture(frame()),b=s.capture(frame()),c=s.capture(frame())
  s.review(a,options(),true);s.review(b,options(),true);s.review(c,options(),true)
  s.reorder([c,a,b]);assert.deepEqual(s.prepare().map(p=>p.id),[c,a,b])
  s.retake(a,frame());assert.throws(()=>s.prepare())
  s.stopPreview();assert.throws(()=>s.retake(a,frame()))
  s.review(a,options(),true);const first=s.prepare();first[0].rgba.fill(0);assert.notDeepEqual(first[0].rgba,s.prepare()[0].rgba)
  s.remove(c);assert.deepEqual(s.prepare().map(p=>p.id),[a,b]);assert.throws(()=>s.reorder([a,a]))
  s.exit();assert.deepEqual(s.summary().pages,[]);assert.throws(()=>s.prepare())
})
test('invalid re-review withdraws old result, total pixel budget and page count bounded',async()=>{
  const s=createFixtureScanSession({fixtureOnly:true,video:{srcObject:null},openMock:async()=>media().stream})
  await s.requestPreview(true);const id=s.capture(frame(1000,1000));s.review(id,options(1000,1000),true)
  assert.throws(()=>s.capture(frame(1100,1000)),RangeError);assert.throws(()=>s.review(id,options(1000,1000),false));assert.throws(()=>s.prepare())
  s.exit()
  await s.requestPreview(true);for(let i=0;i<4;i++)s.capture(frame())
  assert.throws(()=>s.capture(frame()),RangeError);s.exit()
})

test('rotated review retains bounded pixel count; bad rotation withdraws the previous reviewed copy',async()=>{
  const s=createFixtureScanSession({fixtureOnly:true,video:{srcObject:null},openMock:async()=>media().stream})
  await s.requestPreview(true)
  const input=frame(12,8),copy=input.rgba.slice(),id=s.capture(input)
  s.review(id,{...options(12,8),rotation:90},true)
  const reviewed=s.prepare()
  assert.deepEqual([reviewed[0].width,reviewed[0].height],[8,12])
  reviewed[0].rgba.fill(0)
  assert.equal(s.summary().storedPixels,12*8*2)
  assert.throws(()=>s.review(id,{...options(12,8),rotation:45},true),RangeError)
  assert.throws(()=>s.prepare());assert.equal(s.summary().storedPixels,12*8)
  s.review(id,{...options(12,8),rotation:270},true)
  s.exit();assert.deepEqual(input.rgba,copy)
  assert.equal(s.summary().storedPixels,0)
})
