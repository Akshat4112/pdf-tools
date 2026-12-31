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
