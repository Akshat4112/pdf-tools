/** Research-only verified static offline fixture policy. Does not register a worker. */
import {createHash} from 'node:crypto'
const MAX_ASSETS=12, MAX_ASSET_BYTES=256_000, MAX_TOTAL_BYTES=512_000
const SHA=/^[a-f0-9]{64}$/
const TYPES={html:'text/html',js:'text/javascript',css:'text/css',wasm:'application/wasm',woff2:'font/woff2'}
const digest=value=>createHash('sha256').update(value).digest('hex')

/** Paths and lengths come from the build fixture, never from browser requests. */
export function verifiedManifest({scope,dedicatedOrigin=false,assets}) {
  if(typeof dedicatedOrigin!=='boolean'||(scope!=='/pdf-tools/' && !(scope==='/'&&dedicatedOrigin===true))) throw new RangeError('Unapproved offline scope')
  if(!Array.isArray(assets)||assets.length<2||assets.length>MAX_ASSETS) throw new RangeError('Invalid static inventory')
  const seen=new Set(),normalized=[];let total=0,shellCount=0
  for(const entry of assets){
    if(!entry||Object.keys(entry).sort().join(',')!=='bytes,path,role,sha256,type') throw new RangeError('Exact asset manifest fields required')
    const {path,role,sha256,bytes,type}=entry
    const relative=typeof path==='string'&&path.startsWith(scope+'assets/')?path.slice((scope+'assets/').length):''
    const match=/^([a-z0-9-]+)\.([a-f0-9]{16})\.(html|js|css|wasm|woff2)$/.exec(relative)
    if(!match||!SHA.test(sha256)||match[2]!==sha256.slice(0,16)||type!==TYPES[match[3]]||seen.has(path)||
       !['shell','asset'].includes(role)||(role==='shell')!==(match[3]==='html')||
       !Number.isSafeInteger(bytes)||bytes<1||bytes>MAX_ASSET_BYTES) throw new RangeError('Unsafe or unversioned static asset')
    seen.add(path);total+=bytes;if(role==='shell')shellCount++
    normalized.push({path,role,sha256,bytes,type})
  }
  if(shellCount!==1||total>MAX_TOTAL_BYTES) throw new RangeError('Invalid shell or total byte budget')
  normalized.sort((a,b)=>a.path.localeCompare(b.path))
  const manifest={schema:'offline-fixture-v1',scope,dedicatedOrigin,assets:normalized,totalBytes:total}
  const sha256=digest(JSON.stringify(manifest))
  return {...manifest,sha256,cacheName:'pdf-tools:verified-fixture:'+sha256}
}

export function fixtureAsset(scope,name,extension,body,role='asset'){
  const sha256=digest(body)
  return {path:scope+'assets/'+name+'.'+sha256.slice(0,16)+'.'+extension,role,sha256,bytes:Buffer.byteLength(body),type:TYPES[extension]}
}

/** Worker source for a disposable fixture only. Never include a wildcard runtime cache. */
export function fixtureWorker(manifest,previousNames=[]){
  if(!Array.isArray(previousNames)||previousNames.some(n=>typeof n!=='string'||!/^pdf-tools:verified-fixture:[a-f0-9]{64}$/.test(n))) throw new RangeError('Previous cache names must be explicit fixture names')
  const rebuilt=verifiedManifest(manifest)
  if(JSON.stringify(rebuilt)!==JSON.stringify(manifest)) throw new RangeError('Asset manifest changed')
  return `
const MANIFEST=${JSON.stringify(manifest)};
const OLD=${JSON.stringify(previousNames.filter(n=>n!==manifest.cacheName))};
const assets=new Map(MANIFEST.assets.map(entry=>[new URL(entry.path,self.location.origin).href,entry]));
const shell=MANIFEST.assets.find(entry=>entry.role==='shell');
const shellUrl=new URL(shell.path,self.location.origin).href;
const navUrl=new URL(MANIFEST.scope,self.location.origin).href;
const unavailable=()=>new Response('Verified fixture asset unavailable', {status:503,headers:{'Content-Type':'text/plain'}});
async function checked(response,entry,url){
  if(!response||response.status!==200||response.type==='opaque'||response.redirected||response.url!==url||
     response.headers.has('Content-Range')||
     (response.headers.get('Content-Type')||'').split(';',1)[0].trim().toLowerCase()!==entry.type) throw Error('Static response not admissible');
  const reader=response.clone().body?.getReader();
  if(!reader) throw Error('Static response missing body');
  let length=0;const chunks=[];
  try {
    while(true){
      const {done,value}=await reader.read();
      if(done) break;
      length+=value.byteLength;
      if(length>entry.bytes) throw Error('Static byte budget exceeded');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(()=>{}); }
  if(length!==entry.bytes) throw Error('Static length mismatch');
  const raw=new Uint8Array(length);let offset=0;
  for(const chunk of chunks){raw.set(chunk,offset);offset+=chunk.length;}
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),n=>n.toString(16).padStart(2,'0')).join('');
  if(hash!==entry.sha256) throw Error('Static digest mismatch');
  return response;
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
  // Never delete a cache of the same manifest that an active tab may still use.
  if((await caches.keys()).includes(MANIFEST.cacheName)){
    const existing=await caches.open(MANIFEST.cacheName);
    const keys=(await existing.keys()).map(r=>r.url).sort();
    if(JSON.stringify(keys)!==JSON.stringify([...assets.keys()].sort()))throw Error('Existing fixture cache inventory mismatch');
    for(const [url,entry] of assets)await checked(await existing.match(url),entry,url);
    return;
  }
  const cache=await caches.open(MANIFEST.cacheName);
  try{
    for(const [url,entry] of assets){
      const request=new Request(url,{redirect:'error',credentials:'omit',cache:'no-store'});
      const response=await checked(await fetch(request),entry,url);
      await cache.put(request,response);
    }
  }catch(error){await caches.delete(MANIFEST.cacheName);throw error;}
})()));
self.addEventListener('activate',event=>event.waitUntil(Promise.all(OLD.map(name=>caches.delete(name)))));
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET'||request.headers.has('Range')||request.headers.has('Authorization'))return;
  const url=request.url===navUrl && request.mode==='navigate'?shellUrl:request.url;
  const entry=assets.get(url);
  if(!entry)return;
  // No network-to-cache fallback. A missing/stale/modified response fails closed.
  event.respondWith((async()=>{
    try{
      const names=await caches.keys();
      if(!names.includes(MANIFEST.cacheName))return unavailable();
      const cache=await caches.open(MANIFEST.cacheName);
      return await checked(await cache.match(url),entry,url);
    }catch{return unavailable();}
  })());
});
`
}
