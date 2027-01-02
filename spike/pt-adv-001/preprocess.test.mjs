import test from 'node:test'
import assert from 'node:assert/strict'
import {planPreprocessing,originalBox,preprocessRaster} from './preprocess.mjs'

const image={width:3,height:2,rgba:new Uint8ClampedArray([
  0,0,0,255,255,0,0,255,0,255,0,255,
  0,0,255,255,0,0,0,0,0,0,0,128,
])}
const expected={
  0:[0,76,150,29,255,127],
  90:[29,0,255,76,127,150],
  180:[127,255,29,150,76,0],
  270:[150,127,76,255,0,29],
}
for(const rotation of [0,90,180,270]){
  test('actual grayscale, alpha and pixel ordering at '+rotation,async()=>{
    const before=image.rgba.slice(),{plan,gray}=await preprocessRaster(image,{rotation})
    assert.deepEqual([...gray],expected[rotation])
    assert.deepEqual(image.rgba,before)
    assert.deepEqual(originalBox(plan,[0,0,plan.width,plan.height]),[0,0,3,2])
    // All singleton output pixels map back to their unique original pixel.
    const all=new Set()
    for(let y=0;y<plan.height;y++)for(let x=0;x<plan.width;x++){
      const [l,t,r,b]=originalBox(plan,[x,y,x+1,y+1])
      assert.equal(r-l,1);assert.equal(b-t,1)
      assert.equal(gray[y*plan.width+x],expected[0][t*3+l]);all.add(t*3+l)
    }
    assert.equal(all.size,6)
  })
}
test('rejects invalid rotation, shape, oversized raster, and unsupported buffers before work',async()=>{
  for(const [w,h] of [[0,2],[2,1],[2,2.1],[1601,2],[1600,1000],[NaN,3]])
    assert.throws(()=>planPreprocessing(w,h),RangeError)
  for(const rotation of [-90,45,360,'90',null])
    await assert.rejects(preprocessRaster(image,{rotation}),RangeError)
  await assert.rejects(preprocessRaster({width:3,height:2,rgba:new Uint8ClampedArray(23)}),TypeError)
  await assert.rejects(preprocessRaster({width:3,height:2,rgba:new Uint8Array(24)}),TypeError)
  await assert.rejects(preprocessRaster({width:3,height:2,rgba:new Uint8ClampedArray(new SharedArrayBuffer(24))}),TypeError)
  await assert.rejects(preprocessRaster({width:3,height:2,rgba:new Uint8ClampedArray(new ArrayBuffer(24,{maxByteLength:48}))}),TypeError)
  await assert.rejects(preprocessRaster(image,{signal:{aborted:false}}),TypeError)
})
test('rejects malformed, empty and out-of-scope boxes and inconsistent plans',()=>{
  const plan=planPreprocessing(3,2,90)
  for(const b of [[0,0,0,1],[0,0,3,2],[-1,0,1,2],[0,0,1,NaN],[0,1,1,0]])
    assert.throws(()=>originalBox(plan,b))
  assert.throws(()=>originalBox({...plan,width:99},[0,0,1,1]))
  assert.deepEqual(originalBox(plan,[0.5,0.25,1.5,2.5]),[0.25,0.5,2.5,1.5])
})
test('refuses sparse boxes for every orientation',()=>{
  for(const rotation of [0,90,180,270]){
    const plan=planPreprocessing(3,2,rotation)
    assert.throws(()=>originalBox(plan,[0,,1,1]),TypeError)
    assert.throws(()=>originalBox(plan,Array(4)),TypeError)
  }
})
test('pre-abort and actual inter-turn cancellation publish nothing; explicit retry works',async()=>{
  const large={width:100,height:64,rgba:new Uint8ClampedArray(4*100*64).fill(200)}
  const ac=new AbortController();ac.abort()
  await assert.rejects(preprocessRaster(large,{signal:ac.signal}),{name:'AbortError'})
  const live=new AbortController()
  let result
  const pending=preprocessRaster(large,{signal:live.signal}).then(value=>{result=value})
  live.abort()
  await assert.rejects(pending,{name:'AbortError'})
  assert.equal(result,undefined)
  const retry=await preprocessRaster(large,{rotation:90})
  assert.equal(retry.gray.length,6400)
  assert.ok(retry.gray.every(x=>x===212))
  assert.ok(large.rgba.every(x=>x===200))
})
test('snapshots input before cooperative yield rather than reading a moving raster',async()=>{
  const frame={width:3,height:32,rgba:new Uint8ClampedArray(3*32*4).fill(255)}
  const p=preprocessRaster(frame)
  frame.rgba.fill(0)
  assert.ok((await p).gray.every(x=>x===255))
})
test('exact boundary admitted without relaxing existing per-raster limits',()=>{
  assert.equal(planPreprocessing(1250,1000,90).width,1000)
  assert.throws(()=>planPreprocessing(1251,1000,90),RangeError)
})
