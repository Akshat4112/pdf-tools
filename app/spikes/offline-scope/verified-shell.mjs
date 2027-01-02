import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {chromium,expect} from '@playwright/test'
import {fixtureAsset,verifiedManifest,fixtureWorker} from './verified-policy.mjs'

const htmlType='text/html',scriptType='text/javascript'
const wasm=Buffer.from([0,97,115,109,1,0,0,0])
const sibling='/portfolio/'
const siblingCache='portfolio:control'
const siblingSentinel='unrelated cache sentinel'
const waitOptions={timeout:15_000}
function bundle(scope,revision,dedicatedOrigin){
  // Synthetic public bytes only. No PDFs or real app bundle in the cache.
  const engine=fixtureAsset(scope,'engine','wasm',wasm)
  const js=Buffer.from(`(async()=>{const r=await fetch("${engine.path}");await WebAssembly.compile(await r.arrayBuffer());document.querySelector('#status').textContent="ready ${revision}";})().catch(()=>{document.querySelector('#status').textContent="unavailable"});`)
  const app=fixtureAsset(scope,'app','js',js)
  const css=Buffer.from(`#status{color:${revision==='v1'?'blue':'green'};}`)
  const style=fixtureAsset(scope,'style','css',css)
  const content=Buffer.from(`<!doctype html><meta charset="utf-8"><title>Offline fixture ${revision}</title><link rel="stylesheet" href="${style.path}"><main id="status">initial</main><script src="${app.path}"></script>`)
  const shell=fixtureAsset(scope,'shell','html',content,'shell')
  const manifest=verifiedManifest({scope,dedicatedOrigin,assets:[engine,app,style,shell]})
  return {manifest,engine,app,style,shell,content,files:new Map([[engine.path,wasm],[app.path,js],[style.path,css],[shell.path,content]])}
}
async function run(browser,scope,dedicatedOrigin){
  const one=bundle(scope,'v1',dedicatedOrigin),two=bundle(scope,'v2',dedicatedOrigin)
  const workerPath=scope+'verified-fixture-worker.js',example=scope+'examples/synthetic.pdf',api=scope+'api/fixture'
  let active=one,corruptPath=null
  const seen=[]
  const otherServer=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/plain','Cache-Control':'no-store','Access-Control-Allow-Origin':'*'}).end('unrelated origin')})
  otherServer.listen(0,'127.0.0.1');await once(otherServer,'listening')
  const cross='http://127.0.0.1:'+otherServer.address().port+'/outside'
  const server=createServer((req,res)=>{
    seen.push([req.method,req.url,req.headers['range']??null])
    res.setHeader('Cache-Control','no-store')
    if(req.url===scope)return res.writeHead(200,{'Content-Type':htmlType}).end(active.content)
    if(req.url===sibling)return res.writeHead(200,{'Content-Type':htmlType}).end('<!doctype html><title>unrelated</title>')
    if(req.url===workerPath)return res.writeHead(200,{'Content-Type':scriptType}).end(fixtureWorker(active.manifest,[one.manifest.cacheName,two.manifest.cacheName]))
    if(req.url===example)return res.writeHead(200,{'Content-Type':'application/pdf'}).end('%PDF-synthetic-fixture')
    if(req.url===api)return res.writeHead(200,{'Content-Type':'application/json'}).end('{"fixture":true}')
    const asset=active.manifest.assets.find(x=>x.path===req.url)
    if(asset){
      let bytes=Buffer.from(active.files.get(req.url))
      if(req.headers['range'])return res.writeHead(206,{'Content-Type':asset.type,'Content-Range':'bytes 0-0/'+bytes.length}).end(bytes.subarray(0,1))
      if(corruptPath===req.url)bytes[0]^=1
      return res.writeHead(200,{'Content-Type':asset.type}).end(bytes)
    }
    res.writeHead(404).end('not found')
  })
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port
  const coldContext=await browser.newContext()
  try{
    await coldContext.setOffline(true)
    const cold=await coldContext.newPage()
    await assert.rejects(cold.goto(base+scope,{timeout:10_000}))
  }finally{await coldContext.close()}
  const context=await browser.newContext()
  try{
    const unrelated=await context.newPage()
    await unrelated.goto(base+sibling)
    await unrelated.evaluate(async({name,value})=>{
      const c=await caches.open(name);await c.put(location.href,new Response(value))
    },{name:siblingCache,value:siblingSentinel})
    // Keep an originally uncontrolled same-origin observer for the dedicated
    // case. Unlike the reloaded sibling below, this page is never navigated
    // after registration, and the fixture does not claim existing clients.
    const cacheObserver=dedicatedOrigin?await context.newPage():unrelated
    if(dedicatedOrigin)await cacheObserver.goto(base+sibling)
    const app=await context.newPage()
    await app.goto(base+scope)
    const registrationScope=await app.evaluate(async({workerPath,scope})=>{
      await navigator.serviceWorker.register(workerPath,{scope,updateViaCache:'none'})
      return (await navigator.serviceWorker.ready).scope
    },{workerPath,scope})
    assert.equal(registrationScope,base+scope)
    await app.reload();await expect(app.locator('#status')).toHaveText('ready v1',waitOptions)
    assert.equal(await app.evaluate(()=>navigator.serviceWorker.controller?.scriptURL),base+workerPath)
    // Only the shared-origin /pdf-tools/ scope promises an uncontrolled sibling.
    await unrelated.reload()
    if(!dedicatedOrigin)assert.equal(await unrelated.evaluate(()=>navigator.serviceWorker.controller),null)
    else assert.equal(await unrelated.evaluate(()=>navigator.serviceWorker.controller?.scriptURL),base+workerPath)
    assert.equal(await cacheObserver.evaluate(()=>navigator.serviceWorker.controller),null)
    const keys=()=>app.evaluate(async name=>{
      const cache=await caches.open(name);return (await cache.keys()).map(item=>item.url).sort()
    },active.manifest.cacheName)
    assert.deepEqual(await keys(),one.manifest.assets.map(a=>base+a.path).sort())
    const before=seen.length
    const online=await app.evaluate(async({example,api,sibling,cross,asset})=>
      Promise.all([fetch(example),fetch(api),fetch(sibling),fetch(cross),fetch(asset+'?uncached=1'),
        fetch(asset,{method:'POST',body:'synthetic marker'}),fetch(asset,{headers:{Range:'bytes=0-0'}})]
        .map(async task=>(await task).status)),{example,api,sibling,cross,asset:one.app.path})
    assert.deepEqual(online,[200,200,200,200,404,200,206])
    assert.ok(seen.slice(before).some(([m,u])=>m==='POST'&&u===one.app.path))
    assert.ok(seen.slice(before).some(([,u,r])=>u===one.app.path&&r==='bytes=0-0'))
    assert.deepEqual(await keys(),one.manifest.assets.map(a=>base+a.path).sort())
    // A created/revoked local Blob does not become an HTTP cache or runtime result.
    const blob=await app.evaluate(async()=>{
      const u=URL.createObjectURL(new Blob(['synthetic local result'],{type:'text/plain'}))
      const marker=await (await fetch(u)).text();URL.revokeObjectURL(u)
      let revoked=false;try{await fetch(u)}catch{revoked=true}
      return {marker,revoked}
    })
    assert.deepEqual(blob,{marker:'synthetic local result',revoked:true})
    await context.setOffline(true)
    // A new warm navigation—not merely a loaded tab's static fetch—uses the fixture shell.
    const warm=await context.newPage()
    await warm.goto(base+scope)
    await expect(warm.locator('#status')).toHaveText('ready v1',waitOptions)
    assert.equal(warm.url(),base+scope)
    const refused=await warm.evaluate(async({example,api,sibling,cross,asset})=>{
      const fails=async(u,init)=>{try{await fetch(u,init);return false}catch{return true}}
      return Promise.all([fails(example),fails(api),fails(sibling),fails(cross),fails(asset+'?uncached=1'),
        fails(asset,{method:'POST',body:'synthetic marker'}),fails(asset,{headers:{Range:'bytes=0-0'}})])
    },{example,api,sibling,cross,asset:one.app.path})
    assert.deepEqual(refused,Array(7).fill(true))
    await warm.close()
    const queryNav=await context.newPage()
    await assert.rejects(queryNav.goto(base+scope+'?uncached=1',{timeout:10_000}))
    await queryNav.close()
    await context.setOffline(false)

    // Both origins: same worker URL, immutable content paths. The failed
    // revision has same-size wrong bytes, rather than only a 503.
    {
      async function update(){
        return app.evaluate(async()=>{
          const registration=await navigator.serviceWorker.ready
          const changed=new Promise(resolve=>registration.addEventListener('updatefound',()=>{
            const candidate=registration.installing
            const settle=()=>{if(['installed','redundant'].includes(candidate.state))resolve(candidate.state)}
            candidate.addEventListener('statechange',settle);settle()
          },{once:true}))
          let timer
          try{return await Promise.race([registration.update().then(()=>changed),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Update did not settle')),15_000)})])}
          finally{clearTimeout(timer)}
        })
      }
      active=two;corruptPath=two.style.path
      const updateStart=seen.length
      assert.equal(await update(),'redundant')
      // A late digest mismatch follows earlier verified writes, exercising partial-install cleanup.
      assert.deepEqual(seen.slice(updateStart).filter(([method,path])=>method==='GET'&&two.manifest.assets.some(a=>a.path===path)).map(([,path])=>path),two.manifest.assets.map(a=>a.path))
      assert.deepEqual(await app.evaluate(async()=> (await caches.keys()).sort()),[one.manifest.cacheName,siblingCache].sort())
      await context.setOffline(true)
      await app.reload();await expect(app.locator('#status')).toHaveText('ready v1',waitOptions)
      await context.setOffline(false)
      corruptPath=null
      assert.equal(await update(),'installed')
      assert.equal(await app.evaluate(async()=>!!(await navigator.serviceWorker.ready).waiting),true)
      await context.setOffline(true);await expect(app.locator('#status')).toHaveText('ready v1',waitOptions)
      assert.match(await app.evaluate(async path=>await (await fetch(path)).text(),one.app.path),/ready v1/)
      await context.setOffline(false)
      // A root registration controls the reloaded sibling as well. Closing
      // the app alone must not force v2 to take over that old controlled tab.
      await app.close()
      if(dedicatedOrigin){
        assert.equal(await unrelated.evaluate(async()=>!!(await navigator.serviceWorker.ready).waiting),true)
        await context.setOffline(true)
        assert.match(await unrelated.evaluate(async path=>await (await fetch(path)).text(),one.app.path),/ready v1/)
        await context.setOffline(false)
        await unrelated.close()
      }
      // Only after every old controlled client has closed may v2 activate.
      assert.equal(await cacheObserver.evaluate(()=>navigator.serviceWorker.controller),null)
      await cacheObserver.waitForFunction(async({name,old,scope})=>{
        const reg=await navigator.serviceWorker.getRegistration(scope)
        const keys=await caches.keys();return reg?.active?.state==='activated'&&keys.includes(name)&&!keys.includes(old)
      },{name:two.manifest.cacheName,old:one.manifest.cacheName,scope},waitOptions)
      await context.setOffline(true)
      const newer=await context.newPage();await newer.goto(base+scope)
      await expect(newer.locator('#status')).toHaveText('ready v2',waitOptions)
      const oldUnavailable=await newer.evaluate(async url=>{try{await fetch(url);return false}catch{return true}},one.app.path)
      assert.equal(oldUnavailable,true)
      // Tamper using an uncontrolled sibling's same-origin network Response of correct URL/MIME/length.
      // No automatic replacement is performed on read; receipt digest check must fail closed.
      await context.setOffline(false);corruptPath=two.app.path
      await cacheObserver.evaluate(async({path,name})=>{
        const response=await fetch(path,{cache:'no-store'});const cache=await caches.open(name);await cache.put(path,response)
      },{path:two.app.path,name:two.manifest.cacheName})
      corruptPath=null
      const status=await newer.evaluate(async path=>(await fetch(path)).status,two.app.path)
      assert.equal(status,503)
      await teardown(newer,[two.manifest.cacheName,one.manifest.cacheName])
      await newer.close()
    }
    await cacheObserver.close()
    const after=await context.newPage();await after.goto(base+scope)
    assert.equal(await after.evaluate(()=>navigator.serviceWorker.controller),null)
    const final=await after.evaluate(async({name,path})=>{
      const cache=await caches.open(name)
      return {names:await caches.keys(),sentinel:await (await cache.match(path)).text(),registered:(await navigator.serviceWorker.getRegistrations()).length}
    },{name:siblingCache,path:base+sibling})
    assert.deepEqual(final,{names:[siblingCache],sentinel:siblingSentinel,registered:0})
    await context.setOffline(true)
    const cleared=await context.newPage();await assert.rejects(cleared.goto(base+scope,{timeout:10_000}))
    console.log(JSON.stringify({scope,dedicatedOrigin,coldOfflineUnavailable:true,warmOfflineNavigation:true,
      staticAssets:one.manifest.assets.length,uncachedVariants:7,siblingCachePreserved:true,
      updateHashFailureRejected:true,staleAssetUnavailable:true,
      corruptedCacheReadRejected:true,rootSiblingDelaysActivation:dedicatedOrigin?'verified':'not-applicable',teardownVerified:true}))
  }finally{await context.close();await new Promise(resolve=>server.close(resolve));await new Promise(resolve=>otherServer.close(resolve))}
}
async function teardown(page,names){
  await page.evaluate(async names=>{
    const reg=await navigator.serviceWorker.ready
    if(!await reg.unregister())throw Error('Could not unregister fixture')
    for(const name of names)await caches.delete(name)
  },names)
}
const browser=await chromium.launch({executablePath:process.env.PDF_TOOLS_CHROMIUM_PATH,args:['--no-sandbox']})
try{await run(browser,'/pdf-tools/',false);await run(browser,'/',true)}
finally{await browser.close()}
