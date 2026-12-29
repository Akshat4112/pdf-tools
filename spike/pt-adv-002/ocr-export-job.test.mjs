import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createOcrExportJob, validateOcrSelection, OCR_EXPORT_LIMITS } from './ocr-export-job.mjs'

const shape = page => ({ page, width: 3, height: 2 })
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }
function setup(overrides = {}, timeoutMs = 250) {
  const events = [], disposed = [], terminated = [], publications = []
  const job = createOcrExportJob({
    timeoutMs,
    clear: () => events.push('clear'),
    progress: p => events.push(p),
    publish: result => publications.push(result),
  })
  const inputs = {
    lang:'deu', selected:[shape(2),shape(3),shape(1)],
    renderRaster: async s => {
      const rgba = new Uint8ClampedArray(s.width*s.height*4).fill(255)
      if (s.page !== 3) rgba[0]=254
      return { ...s, rgba, dispose:() => disposed.push(s.page) }
    },
    allocate: (lang,raster) => {
      assert.equal(lang,'deu')
      return { ready:Promise.resolve(raster.page), terminate:()=>terminated.push(raster.page) }
    },
    recognize: async page => ({ text:page===1?'Grüße\r\n':'Straße 14\n', confidence:page===1?98:73 }),
    ...overrides,
  }
  return { events, disposed, terminated, publications, job, inputs }
}
test('exact selected order, pure-white skip, raw scores, UTF-8 bytes and bounded progress', async () => {
  const {job,inputs,events,disposed,terminated,publications}=setup()
  const result=await job.run({...inputs,reviewBelow:80})
  assert.deepEqual(events,['clear',{completed:1,total:3},{completed:2,total:3},{completed:3,total:3}])
  assert.deepEqual(terminated,[2,1])
  assert.deepEqual(disposed,[2,3,1])
  assert.deepEqual(result.pages.map(p=>[p.page,p.state,p.confidence]),[[2,'low-confidence',73],[3,'empty',null],[1,'recognized',98]])
  assert.deepEqual(new Uint8Array(await result.blob.arrayBuffer()),new TextEncoder().encode('Page 2\nStraße 14\n\n\nPage 3\n\n\nPage 1\nGrüße\r\n'))
  assert.deepEqual(publications,[result])
})
test('all-white selection performs no recognition and provides no download', async () => {
  const {job,inputs,terminated}=setup({selected:[shape(3)]})
  const result=await job.run(inputs)
  assert.equal(result.blob,null); assert.deepEqual(terminated,[])
})
test('bounded shape and language refusal precede allocation and clear stale output', async () => {
  for (const [lang,rows] of [['fra',[shape(1)]],['eng',[shape(1),shape(1)]],['eng',[{page:1,width:1601,height:2}]],
    ['deu',Array.from({length:8},(_,i)=>({page:i+1,width:1200,height:1000}))]]) {
    assert.throws(()=>validateOcrSelection(lang,rows),RangeError)
  }
  const {job,inputs,events,publications}=setup({lang:'fra'})
  await assert.rejects(job.run(inputs),RangeError)
  assert.deepEqual(events,['clear']);assert.deepEqual(publications,[])
})
test('cancel after one page, terminate in-progress allocation, retry without stale result',async()=>{
  const ready=deferred(),started=deferred(),held=deferred()
  const {job,inputs,publications,terminated,events}=setup()
  const pending=job.run({...inputs,selected:[shape(2),shape(1)],allocate:(lang,r)=>{
    if(r.page===2)return inputs.allocate(lang,r)
    started.resolve();return {ready:ready.promise,terminate:()=>terminated.push(1)}
  },recognize:async page=>page===1?held.promise:inputs.recognize(page)})
  await started.promise;job.cancel()
  await assert.rejects(pending,{name:'AbortError'})
  assert.deepEqual(publications,[]);assert.ok(terminated.includes(1))
  assert.ok(events.some(e=>e.completed===1))
  ready.resolve(1);held.resolve({text:'stale',confidence:100})
  const retry=await job.run(inputs)
  assert.equal(publications.length,1);assert.equal(publications[0],retry)
})
test('cancel during asynchronous render and late release, without stale progress',async()=>{
  const render=deferred(),started=deferred(),disposed=[]
  const {job,inputs,publications,events}=setup()
  const pending=job.run({...inputs,selected:[shape(1)],renderRaster:async()=>{started.resolve();return render.promise}})
  await started.promise;job.cancel();await assert.rejects(pending,{name:'AbortError'})
  render.resolve({...shape(1),rgba:new Uint8ClampedArray(24),dispose:()=>disposed.push(1)})
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(disposed,[1]);assert.deepEqual(publications,[]);assert.equal(events.filter(x=>x.completed).length,0)
})
test('outer deadline settles a hung renderer and no partial output',async()=>{
  const {job,inputs,publications}=setup({renderRaster:()=>new Promise(()=>{})},15)
  await assert.rejects(job.run(inputs),{name:'TimeoutError'})
  assert.deepEqual(publications,[])
})
test('oversize or wrong-shape raster and raw text fail closed; no output',async()=>{
  for (const overrides of [
    {renderRaster:async s=>({...s,rgba:new Uint8ClampedArray(1),dispose(){}})},
    {recognize:async()=>({text:'€'.repeat(OCR_EXPORT_LIMITS.textBytes),confidence:90})},
    {recognize:async()=>({text:null})},
  ]) {
    const {job,inputs,publications}=setup(overrides)
    await assert.rejects(job.run(inputs),RangeError)
    assert.deepEqual(publications,[])
  }
})
test('invalid scores stay unscored and no default threshold is applied',async()=>{
  const {job,inputs}=setup({recognize:async page=>({text:'text',confidence:page===2?42:undefined})})
  const result=await job.run(inputs)
  assert.deepEqual(result.pages.map(p=>p.state),['recognized','empty','unscored'])
})
