import assert from 'node:assert/strict'
import {test} from 'node:test'
import {fixtureAsset,verifiedManifest,fixtureWorker} from './verified-policy.mjs'
const scope='/pdf-tools/'
const assets=()=>[fixtureAsset(scope,'shell','html','<html>fixture</html>','shell'),fixtureAsset(scope,'engine','wasm',Buffer.from([0,97,115,109,1,0,0,0]))]
test('names, roles, MIME, length and digest bind exact sorted allowlist',()=>{
 const list=assets(),manifest=verifiedManifest({scope,assets:list})
 assert.deepEqual(manifest,verifiedManifest({scope,assets:[...list].reverse()}))
 assert.equal(manifest.assets.length,2)
 assert.match(manifest.cacheName,/^pdf-tools:verified-fixture:[a-f0-9]{64}$/)
 assert.equal(manifest.totalBytes,list.reduce((a,b)=>a+b.bytes,0))
 assert.throws(()=>fixtureWorker({...manifest,totalBytes:0}),/changed/)
 assert.throws(()=>fixtureWorker(manifest,['portfolio:control']),/explicit fixture/)
})
test('rejects unknown API/document/cross-origin/query/unversioned and bad metadata',()=>{
 for(const patch of [
  {path:'/portfolio/assets/shell.aaaaaaaaaaaaaaaa.html'},{path:'https://example.test/a'},
  {path:assets()[0].path+'?query=1'},{path:scope+'assets/synthetic.pdf'},
  {path:scope+'assets/shell.html'},{sha256:'bad'},{type:'application/pdf'},{role:'asset'},
  {bytes:300_000},{bytes:0}
 ]) assert.throws(()=>verifiedManifest({scope,assets:[{...assets()[0],...patch},assets()[1]]}))
 assert.throws(()=>verifiedManifest({scope,assets:[assets()[1],assets()[1]]}),/Unsafe/)
 assert.throws(()=>verifiedManifest({scope:'/',assets:assets()}),/scope/)
})
test('dedicated apex root is explicit, never inferred from legacy path',()=>{
 const root=[fixtureAsset('/','shell','html','<html>fixture</html>','shell'),fixtureAsset('/','app','js','const x=1')]
 assert.throws(()=>verifiedManifest({scope:'/',assets:root}),/scope/)
 assert.equal(verifiedManifest({scope:'/',dedicatedOrigin:true,assets:root}).scope,'/')
})

test('emitted dedicated-root worker rejects a corrupt update and refuses poisoned or unapproved reads',async()=>{
 const {runInNewContext}=await import('node:vm')
 const {webcrypto}=await import('node:crypto')
 const origin='http://127.0.0.1:12345'
 const root='/'
 const bundle=revision=>{
  const shell='<html>'+revision+'</html>', app='const version="'+revision+'"'
  const inventory=[fixtureAsset(root,'shell','html',shell,'shell'),fixtureAsset(root,'app','js',app)]
  const manifest=verifiedManifest({scope:root,dedicatedOrigin:true,assets:inventory})
  return {manifest,responses:new Map(inventory.map((entry,i)=>[origin+entry.path,{entry,body:[shell,app][i]}]))}
 }
 const first=bundle('v1'),next=bundle('v2')
 assert.notEqual(first.manifest.cacheName,next.manifest.cacheName)
 const unrelated='portfolio:control'
 const stores=new Map([[unrelated,new Map()]])
 const key=request=>typeof request==='string'?new URL(request,origin).href:request.url
 function clone(response){
  const copy=response.clone()
  Object.defineProperty(copy,'url',{value:response.url})
  return copy
 }
 const caches={
  keys:async()=>[...stores.keys()],
  delete:async name=>stores.delete(name),
  open:async name=>{
   if(!stores.has(name))stores.set(name,new Map())
   const entries=stores.get(name)
   return {
    keys:async()=>[...entries.keys()].map(url=>({url})),
    put:async(request,response)=>{entries.set(key(request),clone(response))},
    match:async request=>{const value=entries.get(key(request));return value?clone(value):undefined},
   }
  },
 }
 const names=[first.manifest.cacheName,next.manifest.cacheName]
 const response=(url,body,type)=>{
  const result=new Response(body,{status:200,headers:{'Content-Type':type}})
  Object.defineProperty(result,'url',{value:url})
  return result
 }
 async function start(bundle,corrupt=false){
  const handlers=new Map()
  runInNewContext(fixtureWorker(bundle.manifest,names),{
   self:{location:{origin},addEventListener:(type,fn)=>handlers.set(type,fn)},
   URL,Request,Response,caches,crypto:webcrypto,
   fetch:async request=>{
    assert.equal(request.credentials,'omit')
    assert.equal(request.cache,'no-store')
    assert.equal(request.redirect,'error')
    const {entry,body}=bundle.responses.get(request.url)
    return response(request.url,corrupt&&entry.role==='shell'?'X'+body.slice(1):body,entry.type)
   },
  })
  const dispatch=async type=>{
   let pending
   handlers.get(type)({waitUntil:value=>{pending=value}})
   assert.ok(pending)
   await pending
  }
  const read=async(path,mode='same-origin',headers={})=>{
   let pending
   handlers.get('fetch')({
    request:{url:origin+path,method:'GET',mode,headers:new Headers(headers)},
    respondWith:value=>{pending=value},
   })
   return pending?await pending:null
  }
  return {dispatch,read}
 }
 const old=await start(first)
 await old.dispatch('install')
 await old.dispatch('activate')
 assert.equal(await (await old.read('/','navigate')).text(),'<html>v1</html>')
 const failed=await start(next,true)
 await assert.rejects(failed.dispatch('install'),/Static digest mismatch/)
 assert.deepEqual((await caches.keys()).sort(),[unrelated,first.manifest.cacheName].sort())
 assert.equal(await (await old.read('/','navigate')).text(),'<html>v1</html>')
 const updated=await start(next)
 await updated.dispatch('install')
 assert.deepEqual((await caches.keys()).sort(),[unrelated,...names].sort())
 await updated.dispatch('activate')
 assert.deepEqual((await caches.keys()).sort(),[unrelated,next.manifest.cacheName].sort())
 assert.equal(await (await updated.read('/','navigate')).text(),'<html>v2</html>')
 const previous=first.manifest.assets.find(asset=>asset.role==='asset')
 const current=next.manifest.assets.find(asset=>asset.role==='asset')
 assert.equal(await updated.read(previous.path),null)
 for(const path of ['/portfolio/','/examples/synthetic.pdf','/api/fixture','/?query=1'])
  assert.equal(await updated.read(path,'navigate'),null)
 assert.equal(await updated.read(current.path,'same-origin',{Authorization:'synthetic'}),null)
 assert.equal(await updated.read(current.path,'same-origin',{Range:'bytes=0-0'}),null)
 const store=await caches.open(next.manifest.cacheName)
 const good=next.responses.get(origin+current.path)
 await store.put(current.path,response(origin+current.path,'X'+good.body.slice(1),good.entry.type))
 assert.equal((await updated.read(current.path)).status,503)
})
