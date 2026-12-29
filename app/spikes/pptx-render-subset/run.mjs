import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile,writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium,firefox,webkit } from '@playwright/test'
import { createServer } from 'vite'

const engines={chromium,firefox,webkit},[name,out]=process.argv.slice(2)
assert.ok(Object.hasOwn(engines,name)&&out&&process.argv.length===4)
const app=fileURLToPath(new URL('../..',import.meta.url))
const fixtureNames=['supported','rotated','font']
const inputs=Object.fromEntries(await Promise.all(fixtureNames.map(async k=>[k,await readFile(path.join(out,k+'.pptx'))])))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const server=await createServer({root:app,configFile:false,logLevel:'error',server:{host:'127.0.0.1',port:0,hmr:false}})
try{
  await server.listen()
  const origin='http://127.0.0.1:'+server.httpServer.address().port
  const browser=await engines[name].launch({executablePath:name==='chromium'?process.env.PDF_TOOLS_CHROMIUM_PATH:undefined})
  try{
    const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'}),page=await context.newPage()
    let rendering=false
    const blocked=[],external=[]
    context.on('request',req=>{if(new URL(req.url()).origin!==origin)external.push(req.method()+' '+new URL(req.url()).origin)})
    await context.route('**/*',route=>{
      const req=route.request()
      if(!rendering&&req.method()==='GET'&&new URL(req.url()).origin===origin)return route.continue()
      blocked.push(req.method()+' '+new URL(req.url()).origin)
      return route.abort()
    })
    await page.goto(origin+'/spikes/pptx-render-subset/probe.html')
    await page.evaluate(async()=>{window.probe=await import('/spikes/pptx-render-subset/probe.mjs')})
    rendering=true
    const result=await page.evaluate(async inputs=>{
      const convert=window.probe.renderKnownSlides
      const bytes=k=>new Uint8Array(inputs[k])
      const outputs=window.outputs=new Map(),refusals=[],inspection={}
      const run=async(label,source,selection)=>{
        try{const result=await convert(source,selection);outputs.set(label,result.bytes);inspection[label]=result.inspection}
        catch(error){refusals.push({label,reason:error.message})}
      }
      await run('all.pdf',bytes('supported'),[1,2])
      await run('selected.pdf',bytes('supported'),[2])
      await run('reversed.pdf',bytes('supported'),[2,1])
      await run('rotated',bytes('rotated'),[2])
      await run('font',bytes('font'),[1])
      await run('empty-selection',bytes('supported'),[])
      await run('duplicate-selection',bytes('supported'),[1,1])
      await run('out-of-range',bytes('supported'),[3])
      const modified=bytes('supported');modified[modified.length-1]^=1
      await run('changed-bytes',modified,[1])
      await run('oversized',new Uint8Array(256*1024+1),[1])
      return {filenames:[...outputs.keys()],refusals,inspection}
    },Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,[...v]])))
    assert.deepEqual(result.filenames,['all.pdf','selected.pdf','reversed.pdf'])
    assert.deepEqual(result.refusals,[{label:'rotated',reason:'unsupported rotation or flip'},{label:'font',reason:'unsupported font'},
      ...['empty-selection','duplicate-selection','out-of-range'].map(label=>({label,reason:'invalid selected slides'})),
      ...['changed-bytes','oversized'].map(label=>({label,reason:'fixture refused'}))])
    assert.deepEqual(result.inspection['all.pdf'].map(x=>x.slide),[1,2])
    assert.deepEqual(result.inspection['selected.pdf'].map(x=>x.slide),[2])
    assert.deepEqual(result.inspection['reversed.pdf'].map(x=>x.slide),[2,1])
    const downloads=[]
    for(const filename of result.filenames){
      await page.evaluate(filename=>{const link=document.querySelector('#result');link.href=URL.createObjectURL(new Blob([window.outputs.get(filename)],{type:'application/pdf'}));link.download=filename;link.hidden=false},filename)
      const pending=page.waitForEvent('download');await page.getByRole('link',{name:'Download synthetic result'}).click()
      const target=path.join(out,filename);await(await pending).saveAs(target)
      await page.evaluate(()=>{const link=document.querySelector('#result');URL.revokeObjectURL(link.href);link.removeAttribute('href');link.hidden=true})
      const data=await readFile(target);downloads.push({filename,sha256:sha(data),bytes:data.length})
    }
    assert.deepEqual(blocked,[]);assert.deepEqual(external,[])
    const report={engine:name,version:browser.version(),fixtures:Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,sha(v)])),downloads,...result,requests:{blocked,external}}
    await writeFile(path.join(out,'browser-report.json'),JSON.stringify(report,null,2))
    report.independent=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./verify.py',import.meta.url)),out],{encoding:'utf8'}))
    await writeFile(path.join(out,'browser-report.json'),JSON.stringify(report,null,2))
    console.log(JSON.stringify(report))
  }finally{await browser.close()}
}finally{await server.close()}
