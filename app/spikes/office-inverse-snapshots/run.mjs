import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium,firefox,webkit} from '@playwright/test'
import {createServer} from 'vite'
import {makeGridFixture,makeMixedSlideFixture,EXPECTED_ROWS} from './fixtures.mjs'
const app=fileURLToPath(new URL('../..',import.meta.url)),root=path.dirname(app)
const engines={chromium,firefox,webkit},[name,out]=process.argv.slice(2)
const orientationDiagnostic=process.env.PDF_TOOLS_SNAPSHOT_ORIENTATION_DIAGNOSTIC==='1'
assert.ok(!orientationDiagnostic||name==='webkit','orientation diagnostic is only for the fixed WebKit fixture')
assert.ok(Object.hasOwn(engines,name)&&out)
await mkdir(out,{recursive:true})
const inputs={grid:await makeGridFixture(),merged:await makeGridFixture(true),mixed:await makeMixedSlideFixture(),scan:await readFile(path.join(root,'fixtures/pdf/F-008-scan-like.pdf'))}
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const fixtures=Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,sha(v)]))
const assetRoot=path.join(app,'node_modules/pdfjs-dist')
const assets=new Map([['/_office-snapshot-assets/worker.mjs',[path.join(assetRoot,'legacy/build/pdf.worker.min.mjs'),'text/javascript']]])
for(const file of await readdir(path.join(assetRoot,'standard_fonts'))) if(/\.(pfb|ttf)$/.test(file)) assets.set('/_office-snapshot-assets/fonts/'+file,[path.join(assetRoot,'standard_fonts',file),'application/octet-stream'])
const server=await createServer({root:app,configFile:false,logLevel:'error',plugins:[{name:'synthetic-local-assets',configureServer(server){
 server.middlewares.use(async(req,res,next)=>{const entry=assets.get(req.url);if(req.method!=='GET'||!entry)return next();try{res.setHeader('Content-Type',entry[1]);res.end(await readFile(entry[0]))}catch{res.statusCode=404;res.end()}})
}}],server:{host:'127.0.0.1',port:0,hmr:false,fs:{allow:[root]}}})
try{
 await server.listen()
 const origin='http://127.0.0.1:'+server.httpServer.address().port
 const browser=await engines[name].launch({executablePath:name==='chromium'?process.env.PDF_TOOLS_CHROMIUM_PATH:undefined})
 try{
  const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'}),page=await context.newPage()
  await page.addInitScript(()=>Object.defineProperty(ReadableStream.prototype,Symbol.asyncIterator,{value:undefined,configurable:true}))
  let converting=false
  const blocked=[], external=[], allowed=[]
  context.on('request',req=>{if(new URL(req.url()).origin!==origin)external.push(req.method()+' '+new URL(req.url()).origin)})
  await context.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url())
   if(req.method()==='GET'&&url.origin===origin&&(!converting||assets.has(url.pathname)&&!url.search)){
    if(converting)allowed.push(url.pathname);return route.continue()
   }
   blocked.push(req.method()+' '+url.origin);return route.abort()
  })
  await page.goto(origin+'/spikes/office-inverse-snapshots/probe.html')
  await page.evaluate(async()=>{window.probe=await import('/spikes/office-inverse-snapshots/probe.mjs');await window.probe.initialize()})
  converting=true
  const response=await page.evaluate(async({inputs,expected,orientationDiagnostic})=>{
   const {extractReviewedGrid,packageReviewedWorkbook,renderSnapshots}=window.probe
   const bytes=k=>new Uint8Array(inputs[k]),rejects=[],results=window.results=new Map()
   const refuse=async(label,fn)=>{try{await fn()}catch(error){rejects.push({label,reason:error.message});return}throw Error('Unexpected successful '+label)}
   const {review,view,rows,assigned}=await extractReviewedGrid(bytes('grid'))
   if(JSON.stringify(rows)!==JSON.stringify(expected)) throw Error('Manual review differs: '+JSON.stringify(rows))
   await refuse('unapproved',()=>packageReviewedWorkbook(review,view))
   if(!review.approve(view,{comparedWithSource:true}))throw Error('Test fixture review failed')
   const workbook=packageReviewedWorkbook(review,view)
   const edited=review.edit(view,2,2,rows[2][2]);await refuse('stale-review',()=>packageReviewedWorkbook(review,view))
   if(!review.approve(edited,{comparedWithSource:true}))throw Error('Reapproval failed')
   const fresh=packageReviewedWorkbook(review,edited)
   if(fresh.length!==workbook.length||fresh.some((v,i)=>v!==workbook[i]))throw Error('Identical review differs')
   review.begin();await refuse('source-changed',()=>packageReviewedWorkbook(review,edited))
   results.set('reviewed.xlsx',workbook)
   await refuse('merged-grid',()=>extractReviewedGrid(bytes('merged')))
   await refuse('scan-grid',()=>extractReviewedGrid(bytes('scan')))
   let changed=bytes('grid');changed[changed.length-1]^=1
   await refuse('changed-grid',()=>extractReviewedGrid(changed))
   const abort=new AbortController();abort.abort()
   await refuse('pre-cancelled-slide',()=>renderSnapshots(bytes('mixed'),{signal:abort.signal}))
   changed=bytes('mixed');changed[changed.length-1]^=1
   await refuse('changed-slide',()=>renderSnapshots(changed))
   const mixed=await renderSnapshots(bytes('mixed'),{orientationDiagnostic}),scan=await renderSnapshots(bytes('scan'))
   results.set('mixed.pptx',mixed.bytes);results.set('scan.pptx',scan.bytes)
   const repeat=await renderSnapshots(bytes('mixed'),{orientationDiagnostic})
   const geometry=items=>items.map(({pngSha256,...r})=>r)
   if(JSON.stringify(geometry(repeat.inspection))!==JSON.stringify(geometry(mixed.inspection)))throw Error('Repeated snapshot geometry differs')
   results.set('mixed-repeat.pptx',repeat.bytes)
   window.probe.dispose()
   return {rows,assigned,rejects,mixed:mixed.inspection,scan:scan.inspection,repeat:repeat.inspection,filenames:[...results.keys()],...(orientationDiagnostic?{orientationDiagnostics:{mixed:mixed.orientationSamples,repeat:repeat.orientationSamples}}:{})}
  },{inputs:Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,[...v]])),expected:EXPECTED_ROWS,orientationDiagnostic})
  assert.deepEqual(response.rows,EXPECTED_ROWS)
  assert.deepEqual(response.filenames,['reviewed.xlsx','mixed.pptx','scan.pptx','mixed-repeat.pptx'])
  assert.deepEqual(response.rejects.map(r=>r.label),['unapproved','stale-review','source-changed','merged-grid','scan-grid','changed-grid','pre-cancelled-slide','changed-slide'])
  assert.equal(response.rejects.find(r=>r.label==='merged-grid').reason,'crossing-column')
  assert.equal(response.rejects.find(r=>r.label==='scan-grid').reason,'unsupported manual grid geometry')
  assert.equal(response.rejects.find(r=>r.label==='changed-grid').reason,'fixture refused')
  assert.equal(response.rejects.find(r=>r.label==='changed-slide').reason,'fixture refused')
  assert.equal(response.rejects.find(r=>r.label==='pre-cancelled-slide').reason,'cancelled before result')
  const downloads=[]
  for(const filename of response.filenames){
   await page.evaluate(filename=>{const link=document.querySelector('#result');link.href=URL.createObjectURL(new Blob([window.results.get(filename)],{type:filename.endsWith('.xlsx')?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'application/vnd.openxmlformats-officedocument.presentationml.presentation'}));link.download=filename;link.hidden=false},filename)
   const downloading=page.waitForEvent('download');await page.getByRole('link',{name:'Download synthetic result'}).click()
   const output=path.join(out,filename);await(await downloading).saveAs(output)
   await page.evaluate(()=>{const link=document.querySelector('#result');URL.revokeObjectURL(link.href);link.removeAttribute('href');link.hidden=true})
   downloads.push({filename,sha256:sha(await readFile(output))})
  }
  assert.deepEqual(blocked,[]);assert.deepEqual(external,[])
  const report={engine:name,version:browser.version(),fixtures,...response,downloads,requests:{blocked,external,allowedLocalPdfjsAssets:[...new Set(allowed)]}}
  const reportPath=path.join(out,'browser-report.json');await writeFile(reportPath,JSON.stringify(report,null,2))
  report.independent=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./verify_outputs.py',import.meta.url)),out],{encoding:'utf8'}))
  await writeFile(reportPath,JSON.stringify(report,null,2));console.log(JSON.stringify(report))
 }finally{await browser.close()}
}finally{await server.close()}
