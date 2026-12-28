/** Explicit isolated Node OCR -> TXT fixture; no document selector or network. */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import { createOcrExportJob } from '../pt-adv-002/ocr-export-job.mjs'
import { MODEL_SHA256 } from './ocr-export-fixture-worker.mjs'

const expected = {
  eng: { 1: ['Synthetic invoice total 123 euros.', 'Date 14 December 2026.'], 2: ['Quarterly revenue reached 456 euros.', 'Reference B12.'] },
  deu: { 1: ['Grüße aus München und Köln.', 'Die Straße kostet 123 Euro.'], 2: ['Fünf größere Geräte kosten 456 Euro.', 'Referenz B12.'] },
}
const width=1000,height=340
const rawFont=await readFile(new URL('../../app/src/assets/overlayFont.ts',import.meta.url),'utf8')
assert(GlobalFonts.register(Buffer.from(rawFont.match(/BASE64 = '([^']+)'/)[1],'base64'),'Fixture OCR'))
const lock=await readFile(new URL('package-lock.json',import.meta.url))
const lockSha=createHash('sha256').update(lock).digest('hex')
assert.equal(lockSha,'36f7908515939a601fbf582e3bb09b29f8188a0c6e1c230137906405bf288178')
const normalized = text => text.normalize('NFC').trim().replace(/\s+/gu,' ')
const report={ scope:'synthetic Node OCR and local TXT file only',node:process.version, lockSha, languages:[] }
for(const lang of ['eng','deu']){
  const allocations=[], disposals=[], progress=[], publications=[]
  const owner=createOcrExportJob({ timeoutMs:60_000, clear(){},
    publish:r=>publications.push(r),progress:p=>progress.push(p) })
  const selected=[2,3,1].map(page=>({page,width,height}))
  const result=await owner.run({
    lang,selected,
    renderRaster(shape,signal) {
      assert(!signal.aborted)
      const canvas=createCanvas(shape.width,shape.height)
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='white';ctx.fillRect(0,0,width,height)
      ctx.fillStyle='black';ctx.font='34px Fixture OCR'
      for(const [index,line] of (expected[lang][shape.page]??[]).entries())ctx.fillText(line,72,100+index*82)
      return {...shape,rgba:ctx.getImageData(0,0,width,height).data,png:canvas.toBuffer('image/png'),
        dispose(){disposals.push(shape.page);canvas.width=canvas.height=1}}
    },
    allocate(chosen,raster) {
      assert.equal(chosen,lang);allocations.push(raster.page)
      // Outer handle exists before engine initialization so cancellation can
      // terminate the nested worker. This real fixture exercises normal
      // completion only, not a native startup cancellation claim.
      const native=new Worker(new URL('./ocr-export-fixture-worker.mjs',import.meta.url),{workerData:{lang:chosen,png:Uint8Array.from(raster.png)}})
      const ready=new Promise((resolve,reject)=>{
        native.once('message',message=>message.error?reject(new Error(message.error)):resolve(message.result))
        native.once('error',()=>reject(new Error('Fixture worker failed')))
        native.once('exit',()=>reject(new Error('Fixture worker exited')))
      })
      return {ready,terminate(){void native.terminate().catch(()=>{})}}
    },
    recognize:result=>result,
  })
  assert.deepEqual(allocations,[2,1]);assert.deepEqual(disposals,[2,3,1])
  assert.deepEqual(progress,[{completed:1,total:3},{completed:2,total:3},{completed:3,total:3}])
  assert.deepEqual(publications,[result]);assert(result.blob)
  assert.deepEqual(result.pages.map(p=>p.page),[2,3,1])
  for(const row of result.pages){
    assert.equal(normalized(row.text),normalized((expected[lang][row.page]??[]).join(' ')))
    if(row.page===3)assert.equal(row.confidence,null)
    else assert(Number.isFinite(row.confidence))
  }
  // Reopen the actual separately written UTF-8 bytes; do not retain outputs.
  const scratch=await mkdtemp(join(tmpdir(),'synthetic-ocr-export-'))
  let receipt
  try {
    const path=join(scratch,'ocr-text.txt')
    await writeFile(path,new Uint8Array(await result.blob.arrayBuffer()),{flag:'wx',mode:0o600})
    const bytes=await readFile(path)
    const actualText=bytes.toString('utf8')
    const expectedText=result.pages.map(p=>`Page ${p.page}\n${p.state==='empty'?'':p.text}`).join('\n\n')
    assert.deepEqual(bytes,Buffer.from(expectedText,'utf8'))
    assert(actualText.includes('Page 3\n\n\nPage 1\n'))
    receipt={lang, modelSha256:MODEL_SHA256[lang], recognizedPages:2, emptyPages:1,
      exactNormalizedReferences:2, utf8Bytes:bytes.length, bytesSha256:createHash('sha256').update(bytes).digest('hex'),
      progressEvents:progress.length, workerAllocations:allocations.length}
  }finally{await rm(scratch,{recursive:true,force:true})}
  report.languages.push(receipt)
}
console.log(JSON.stringify(report))
