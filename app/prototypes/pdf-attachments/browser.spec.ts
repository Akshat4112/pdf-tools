import {test,expect} from '@playwright/test'
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {attachmentFixture,expectedAttachments} from './fixture'

test('fixed metadata and explicit selected text download; independent byte readback; privacy, cancel and retry',async({page,context},info)=>{
 if(info.project.name.includes('mobile'))await page.setViewportSize({width:320,height:780})
 const violations:string[]=[]
 await context.route('**/*',route=>{
  const req=route.request(),url=req.url()
  if(!(url.startsWith('http://127.0.0.1:43393/')||url.startsWith('blob:')||url.startsWith('data:'))||req.method()!=='GET'||req.postDataBuffer()!==null){violations.push('unexpected request');return route.abort()}
  return route.continue()
 })
 await page.addInitScript(()=>{
  const audit={writes:[] as string[],textUrls:new Set<string>()}
  ;(window as unknown as {attachmentAudit:typeof audit}).attachmentAudit=audit
  for(const key of ['setItem','removeItem','clear'] as const){
   const native=Storage.prototype[key]
   Object.defineProperty(Storage.prototype,key,{value:function(this:Storage,...args:string[]){audit.writes.push(key);return Reflect.apply(native,this,args)}})
  }
  const openDb=indexedDB.open.bind(indexedDB)
  indexedDB.open=(...args:Parameters<IDBFactory['open']>)=>{audit.writes.push('indexedDB');return openDb(...args)}
  const openCache=caches.open.bind(caches)
  caches.open=(...args:Parameters<CacheStorage['open']>)=>{audit.writes.push('cache');return openCache(...args)}
  const sw=navigator.serviceWorker.register.bind(navigator.serviceWorker)
  navigator.serviceWorker.register=(...args:Parameters<ServiceWorkerContainer['register']>)=>{audit.writes.push('serviceWorker');return sw(...args)}
  const cookie=Object.getOwnPropertyDescriptor(Document.prototype,'cookie')!
  Object.defineProperty(Document.prototype,'cookie',{...cookie,set(value:string){audit.writes.push('cookie');cookie.set!.call(this,value)}})
  const beacon=navigator.sendBeacon.bind(navigator)
  navigator.sendBeacon=(...args:Parameters<Navigator['sendBeacon']>)=>{audit.writes.push('beacon');return beacon(...args)}
  const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL)
  URL.createObjectURL=obj=>{const url=create(obj);if(obj instanceof Blob&&obj.type==='text/plain')audit.textUrls.add(url);return url}
  URL.revokeObjectURL=url=>{audit.textUrls.delete(url);return revoke(url)}
 })
 await page.goto('/prototypes/pdf-attachments/')
 await expect(page.locator('input[type=file]')).toHaveCount(0)
 const snapshot=()=>page.evaluate(async()=>({local:{...localStorage},session:{...sessionStorage},db:(await indexedDB.databases()).map(x=>x.name),cache:await caches.keys(),workers:(await navigator.serviceWorker.getRegistrations()).length,cookie:document.cookie}))
 const baseline=await snapshot(),cookies=await context.cookies()
 const inspect=page.getByRole('button',{name:'Inspect synthetic metadata'}),link=page.getByRole('link',{name:/Download selected text/})
 await page.evaluate(()=>new Promise<void>(resolve=>{
  const find=(text:string)=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent===text)
  const observer=new MutationObserver(()=>{const cancel=find('Cancel');if(cancel){observer.disconnect();cancel.click();resolve()}})
  observer.observe(document.body,{childList:true,subtree:true})
  find('Inspect synthetic metadata')!.click()
 }))
 await expect(page.getByRole('status')).toContainText('Cancelled. No output prepared.')
 await inspect.click()
 await expect(page.getByRole('heading',{name:'Ordinary PDF: 2 pages'})).toBeVisible()
 await expect(page.getByText('2 embedded text attachments, not additional PDF pages.',{exact:false})).toBeVisible()
 await expect(link).toHaveCount(0)
 const verify=page.getByRole('button',{name:'Verify selected text'})
 await expect(verify).toBeDisabled()
 const dir=await mkdtemp(join(tmpdir(),'attachment-synthetic-proof-'))
 try{
  await writeFile(join(dir,'attached.pdf'),attachmentFixture('attached'))
  await writeFile(join(dir,'pages.pdf'),attachmentFixture('pages'))
  for(const item of expectedAttachments){
   await page.getByRole('radio',{name:new RegExp(item.name.replace('.','\\.')+' · '+item.size+' bytes')}).check()
   await expect(link).toHaveCount(0)
   await verify.click()
   await expect(page.getByRole('status')).toContainText('Selected text verified.')
   const [download]=await Promise.all([page.waitForEvent('download'),link.click()])
   expect(download.suggestedFilename()).toBe(item.name)
   const output=join(dir,item.name);await download.saveAs(output)
   const bytes=await readFile(output);expect(bytes.length).toBe(item.size);expect(createHash('sha256').update(bytes).digest('hex')).toBe(item.sha256)
  }
  execFileSync('python3',[resolve('prototypes/pdf-attachments/verify_bytes.py'),dir],{stdio:'pipe'})
 }finally{await rm(dir,{recursive:true,force:true})}
 await page.getByLabel('Built-in specimen').selectOption('pages')
 await expect(link).toHaveCount(0)
 await inspect.click()
 await expect(page.getByText('No embedded attachments in this ordinary pages-only specimen.',{exact:false})).toBeVisible()
 await expect(link).toHaveCount(0)
 await expect(verify).toHaveCount(0)
 await page.getByRole('button',{name:'Start over'}).click()
 await inspect.click()
 await expect(page.getByRole('radio',{name:/checklist.txt/})).toBeVisible()
 await page.getByRole('button',{name:'Start over'}).click()
 await expect(page.getByRole('region',{name:'Synthetic attachment metadata'})).toHaveCount(0)
 await expect(link).toHaveCount(0)
 const audit=()=>page.evaluate(()=>{const a=(window as unknown as {attachmentAudit:{writes:string[];textUrls:Set<string>}}).attachmentAudit;return {writes:a.writes,textUrls:a.textUrls.size}})
 await expect.poll(audit).toEqual({writes:[],textUrls:0})
 expect(await snapshot()).toEqual(baseline)
 expect(await context.cookies()).toEqual(cookies)
 expect(violations).toEqual([])
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
