import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, readdir, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, firefox, webkit } from '@playwright/test'
import { createServer } from 'vite'
import { zipSync, strToU8 } from 'fflate'

const app = fileURLToPath(new URL('../..',import.meta.url))
const root = path.dirname(app), fixtureRoot=path.join(root,'fixtures')
const verifier=fileURLToPath(new URL('./verify-docx.py',import.meta.url))
const wrappedVerifier=fileURLToPath(new URL('../office-reflow/reflow_fixture.py',import.meta.url))
const engines={chromium,firefox,webkit}
const name=process.argv[2]??'chromium',outDir=process.argv[3]
assert.ok(Object.hasOwn(engines,name)&&outDir&&process.argv.length===4,'Usage: node run.mjs <chromium|firefox|webkit> <synthetic-output-dir>')
await mkdir(outDir,{recursive:true})
const fixturePaths={
  word:['office/O-01-basic.docx','office/O-02-table-columns.docx','office/O-03-wrapped-paragraphs.docx'],
  xlsx:['office/O-04-basic.xlsx','office/O-05-print-area.xlsx','office/O-05-chart.xlsx'],
  pptx:['office/O-06-basic.pptx','office/O-07-chart-group-notes.pptx'],
  pdf:['pdf/F-001-plain-text-3p.pdf','office/O-08-embedded-font.pdf','office/O-08-two-columns.pdf','pdf/F-008-scan-like.pdf'],
}
const fixtures=Object.fromEntries(await Promise.all(Object.entries(fixturePaths).map(async([kind,files])=>[kind,await Promise.all(files.map(async file=>[...await readFile(path.join(fixtureRoot,file))]))])))
const hostile=[['path-traversal',zipSync({'../sheet1.xml':strToU8('<x/>')})],['malformed-xml',zipSync({'xl/workbook.xml':strToU8('<workbook')})],['compressed-expansion',zipSync({'xl/workbook.xml':new Uint8Array(1024*1024).fill(65)},{level:9})],['oversized-input',new Uint8Array(256*1024+1)],['empty-input',new Uint8Array()]].map(([label,bytes])=>[label,[...bytes]])
const hashes=Object.fromEntries(Object.values(fixturePaths).flat().map(file=>[file,null]))
for(const [kind,files] of Object.entries(fixturePaths)) for(const [index,file] of files.entries()) hashes[file]=createHash('sha256').update(Uint8Array.from(fixtures[kind][index])).digest('hex')
// Only trusted package assets served from fixed, enumerated paths; no dynamic
// file reads based on document data. Browser worker code is local, not a CDN.
const assetRoot=path.join(app,'node_modules/pdfjs-dist')
const staticAssets=new Map([['/_office-probe-assets/worker.mjs',{file:path.join(assetRoot,'legacy/build/pdf.worker.min.mjs'),type:'text/javascript'}]])
for(const file of await readdir(path.join(assetRoot,'standard_fonts'))) if(/\.(pfb|ttf)$/.test(file)) staticAssets.set('/_office-probe-assets/fonts/'+file,{file:path.join(assetRoot,'standard_fonts',file),type:'application/octet-stream'})
const server=await createServer({root:app,configFile:false,logLevel:'error',plugins:[{name:'office-synthetic-worker-assets',configureServer(server){
  server.middlewares.use(async(req,res,next)=>{const entry=staticAssets.get(req.url);if(req.method!=='GET'||!entry)return next();try{const bytes=await readFile(entry.file);res.setHeader('Content-Type',entry.type);res.end(bytes)}catch{res.statusCode=404;res.end()}})
}}], server:{host:'127.0.0.1',port:0,hmr:false}})
const report={engine:name,fixtures:hashes,downloads:[],refusals:[],comparisons:[]}
try {
  await server.listen()
  const origin='http://127.0.0.1:'+server.httpServer.address().port
  const browser=await engines[name].launch({executablePath:name==='chromium'?process.env.PDF_TOOLS_CHROMIUM_PATH:undefined})
  report.version=browser.version()
  try {
    const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'})
    const page=await context.newPage()
    // Reproduce engines without the optional ReadableStream async iterator on
    // every profile; the probe consumes PDF.js chunks with getReader().
    await page.addInitScript(()=>{Object.defineProperty(ReadableStream.prototype,Symbol.asyncIterator,{value:undefined,configurable:true})})
    let converting=false
    const blocked=[], allowedAssets=[], external=[]
    context.on('request',req=>{if(new URL(req.url()).origin!==origin)external.push(req.method()+' '+new URL(req.url()).origin)})
    await context.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url())
      if(req.method()==='GET'&&url.origin===origin&&(!converting||staticAssets.has(url.pathname)&&!url.search)){
        if(converting)allowedAssets.push(url.pathname)
        return route.continue()
      }
      blocked.push(req.method()+' '+url.origin)
      return route.abort()
    })
    await page.goto(origin+'/spikes/office-input-inverse/probe.html')
    await page.evaluate(async()=>{
      window.inputProbe=await import('/spikes/office-input-inverse/input-probe.mjs')
      window.inverse=await import('/spikes/office-input-inverse/inverse-probe.mjs')
      await window.inverse.initializeInverseProbe()
    })
    converting=true
    // Only a test harness retains the generated, already-known fixture outputs;
    // a failure must never publish a downloadable result.
    const response=await page.evaluate(async({word,xlsx,pptx,pdf,hostile})=>{
      window.results=new Map()
      const refusals=[]
      const run=async(label,operation)=>{
        try{const result=await operation();if(result.refusal){refusals.push({label,reason:result.refusal,inspection:result.inspection});return null}
          const bytes=result.bytes??result;window.results.set(label,bytes);return result.inspection??result.pages??null
        }catch(error){refusals.push({label,reason:error.message});return null}
      }
      await run('word-basic.pdf',()=>window.inputProbe.documentProbe(new Uint8Array(word[0])))
      await run('word-layout.pdf',()=>window.inputProbe.documentProbe(new Uint8Array(word[1])))
      await run('word-wrapped.pdf',()=>window.inputProbe.documentProbe(new Uint8Array(word[2])))
      const sheet=await run('sheet-basic.pdf',()=>window.inputProbe.spreadsheetProbe(new Uint8Array(xlsx[0])))
      await run('sheet-layout.pdf',()=>window.inputProbe.spreadsheetProbe(new Uint8Array(xlsx[1])))
      await run('sheet-chart.pdf',()=>window.inputProbe.spreadsheetProbe(new Uint8Array(xlsx[2])))
      const deck=await run('deck-basic.pdf',()=>window.inputProbe.presentationProbe(new Uint8Array(pptx[0])))
      await run('deck-complex.pdf',()=>window.inputProbe.presentationProbe(new Uint8Array(pptx[1])))
      const basic=await run('inverse-basic.docx',()=>window.inverse.inverseProbe(new Uint8Array(pdf[0])))
      const embedded=await run('inverse-embedded.docx',()=>window.inverse.inverseProbe(new Uint8Array(pdf[1])))
      await run('inverse-columns.docx',()=>window.inverse.inverseProbe(new Uint8Array(pdf[2])))
      await run('inverse-scan.docx',()=>window.inverse.inverseProbe(new Uint8Array(pdf[3])))
      // All three input APIs and inverse API refuse arbitrary/changed input bytes before extraction.
      for(const [label,bytes,fn] of [['changed-word',word[0],window.inputProbe.documentProbe],['changed-sheet',xlsx[0],window.inputProbe.spreadsheetProbe],['changed-deck',pptx[0],window.inputProbe.presentationProbe],['changed-pdf',pdf[0],window.inverse.inverseProbe]]){
        const changed=new Uint8Array(bytes);changed[changed.length-1]^=1;await run(label,()=>fn(changed))
      }
      for(const [label,bytes] of hostile) await run(label,()=>window.inputProbe.spreadsheetProbe(new Uint8Array(bytes)))
      const retry=await run('inverse-retry.docx',()=>window.inverse.inverseProbe(new Uint8Array(pdf[1])))
      window.inverse.disposeInverseProbe()
      return {filenames:[...window.results.keys()],refusals,sheet,deck,basic,embedded,retry}
    },{...fixtures,hostile})
    const filenames=['word-basic.pdf','word-wrapped.pdf','sheet-basic.pdf','deck-basic.pdf','inverse-basic.docx','inverse-embedded.docx','inverse-retry.docx']
    assert.deepEqual(response.filenames,filenames,JSON.stringify(response))
    assert.deepEqual(response.refusals.map(({label,reason})=>[label,reason]),[
      ['word-layout.pdf','unsupported layout'],['sheet-layout.pdf','unsupported spreadsheet layout'],['sheet-chart.pdf','unsupported spreadsheet layout'],
      ['deck-complex.pdf','unsupported presentation objects'],['inverse-columns.docx','unsupported multiple text columns or overlap'],['inverse-scan.docx','no qualifying selectable text; OCR not performed'],
      ['changed-word','fixture refused'],['changed-sheet','fixture refused'],['changed-deck','fixture refused'],['changed-pdf','fixture refused'],
      ['path-traversal','fixture refused'],['malformed-xml','fixture refused'],['compressed-expansion','fixture refused'],['oversized-input','fixture refused'],['empty-input','fixture refused']])
    assert.deepEqual(response.sheet.cells,[{address:'A1',kind:'string',value:'Probe'},{address:'B1',kind:'number',value:'42'}])
    assert.deepEqual(response.deck.box,{x:72,y:72,width:576,height:144})
    assert.equal(response.deck.width,720);assert.equal(response.deck.height,405)
    assert.deepEqual(response.refusals.find(r=>r.label==='sheet-layout.pdf').inspection,{merges:['A1:B1'],hiddenRows:['3'],printArea:'PrintProbe!$A$1:$B$4',drawings:0,formulas:0})
    assert.equal(response.refusals.find(r=>r.label==='sheet-chart.pdf').inspection.drawings,1)
    const complex=response.refusals.find(r=>r.label==='deck-complex.pdf').inspection
    assert.equal(complex.groups,1);assert.equal(complex.graphicFrames,1);assert.ok(complex.notesMasters>=1)
    assert.deepEqual(response.embedded,response.retry)
    report.refusals=response.refusals
    report.positiveInspections={sheet:response.sheet,deck:response.deck}
    for(const filename of filenames){
      await page.evaluate(filename=>{const link=document.querySelector('#result');link.href=URL.createObjectURL(new Blob([window.results.get(filename)],{type:filename.endsWith('.pdf')?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}));link.download=filename;link.hidden=false},filename)
      const downloading=page.waitForEvent('download');await page.getByRole('link',{name:'Download synthetic result'}).click();const output=path.join(outDir,filename)
      await (await downloading).saveAs(output)
      await page.evaluate(()=>{const link=document.querySelector('#result');URL.revokeObjectURL(link.href);link.removeAttribute('href');link.hidden=true})
      if(filename.endsWith('.pdf')){
        assert.match(execFileSync('pdfinfo',[output],{encoding:'utf8'}),/^Pages:\s+1\s*$/m)
        const text=execFileSync('pdftotext',['-enc','UTF-8',output,'-'],{encoding:'utf8'}).trim().replace(/\s+/gu,' ')
        if(filename==='word-basic.pdf') assert.equal(text,'Synthetic Grüße 2026 — office probe')
        if(filename==='word-wrapped.pdf') execFileSync('python3',[wrappedVerifier,'--verify',output])
        if(filename==='sheet-basic.pdf') assert.equal(text,'Probe 42')
        if(filename==='deck-basic.pdf'){
          assert.equal(text,'Office slide probe')
          const bbox=execFileSync('pdftotext',['-bbox',output,'-'],{encoding:'utf8'})
          assert.match(bbox,/<page width="720\.000000" height="405\.000000">/u)
          const coords=[...bbox.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)"/gu)]
          assert.equal(coords.length,3);assert.ok(coords.every(row=>+row[1]>=72&&+row[2]>=72&&+row[3]<=648&&+row[4]<=216))
        }
      }else{
        const source=filename==='inverse-basic.docx'?'pdf/F-001-plain-text-3p.pdf':'office/O-08-embedded-font.pdf'
        report.comparisons.push({filename,...JSON.parse(execFileSync('python3',[verifier,path.join(fixtureRoot,source),output],{encoding:'utf8'}))})
      }
      report.downloads.push({filename,sha256:createHash('sha256').update(await readFile(output)).digest('hex')})
    }
    assert.deepEqual(blocked,[]);assert.deepEqual(external,[])
    report.requests={blocked,external,allowedLocalPdfjsAssets:[...new Set(allowedAssets)]}
    console.log(JSON.stringify(report))
  }finally{await browser.close()}
}finally{await server.close()}
