import {test,expect} from '@playwright/test'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {hiddenFixture} from './fixture'

test('fixed declarations and explicit selected/kept review only; independent rendered-UI receipt, reset and privacy',async({page,context},info)=>{
 if(info.project.name.includes('mobile'))await page.setViewportSize({width:320,height:780})
 const violations:string[]=[]
 let downloads=0
 page.on('download',()=>{downloads++})
 await context.route('**/*',route=>{
  const req=route.request(),url=req.url()
  if(!(url.startsWith('http://127.0.0.1:43390/')||url.startsWith('blob:')||url.startsWith('data:'))||req.method()!=='GET'||req.postDataBuffer()!==null){violations.push('unexpected request');return route.abort()}
  return route.continue()
 })
 await page.addInitScript(()=>{
  const audit={writes:[] as string[],urls:0}
  ;(window as unknown as {hiddenAudit:typeof audit}).hiddenAudit=audit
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
  const create=URL.createObjectURL.bind(URL)
  URL.createObjectURL=obj=>{audit.urls++;return create(obj)}
 })
 await page.goto('/prototypes/hidden-data-review/')
 await expect(page.locator('input[type=file],a[href]')).toHaveCount(0)
 const snapshot=()=>page.evaluate(async()=>({local:{...localStorage},session:{...sessionStorage},db:(await indexedDB.databases()).map(x=>x.name),cache:await caches.keys(),workers:(await navigator.serviceWorker.getRegistrations()).length,cookie:document.cookie}))
 const baseline=await snapshot(),cookies=await context.cookies()
 const inspect=page.getByRole('button',{name:'Inspect synthetic declarations'}),observed=page.getByRole('region',{name:'Observed synthetic declarations'}),plan=page.getByRole('region',{name:'Review-only plan'}),review=page.getByRole('button',{name:'Review selected and kept plan (no removal)'})
 await page.evaluate(()=>new Promise<void>(resolve=>{
  const find=(text:string)=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent===text)
  const observer=new MutationObserver(()=>{const cancel=find('Cancel');if(cancel){observer.disconnect();cancel.click();resolve()}})
  observer.observe(document.body,{childList:true,subtree:true})
  find('Inspect synthetic declarations')!.click()
 }))
 await expect(page.getByRole('status')).toContainText('Cancelled. No review prepared.')
 const dir=await mkdtemp(join(tmpdir(),'hidden-review-proof-'))
 try{
  for(const role of ['attachment','metadata'] as const){
   await page.getByLabel('Built-in specimen').selectOption(role)
   await expect(plan).toHaveCount(0)
   await inspect.click()
   await expect(observed.getByRole('heading',{name:'Ordinary PDF: 1 page'})).toBeVisible()
   await expect(observed.getByText('Plain link label only; no target or link action',{exact:true})).toBeVisible()
   const count=role==='attachment'?4:3
   await expect(observed.getByRole('checkbox')).toHaveCount(count)
   await expect(observed.getByRole('checkbox',{checked:true})).toHaveCount(0)
   await review.click()
   await expect(plan.getByRole('heading',{name:'Kept ('+count+')'})).toBeVisible()
   await expect(plan.getByRole('heading',{name:'Selected for hypothetical future review (0)'})).toBeVisible()
   await observed.getByRole('checkbox',{name:/Info title/}).check()
   await expect(plan).toHaveCount(0)
   if(role==='attachment')await observed.getByRole('checkbox',{name:/Embedded attachment declaration/}).check()
   await review.click()
   await expect(plan.getByText('No removal, changes, rewritten PDF, export or download.',{exact:false})).toBeVisible()
   const findings=await observed.locator('[data-finding-id]').evaluateAll(rows=>rows.map(r=>({id:r.getAttribute('data-finding-id'),label:r.querySelector('[data-finding-label]')?.textContent,value:r.querySelector('[data-finding-value]')?.textContent})))
   const unassessed=await observed.getByTestId('unassessed').locator('li').allTextContents()
   const status=await observed.getByTestId('attachment-status').textContent()
   const attachmentDeclaration=status?.startsWith('Embedded attachment')?'declared':'not-declared-in-fixed-catalog'
   const selectedIds=await plan.getByTestId('selected-plan').locator('li').evaluateAll(rows=>rows.map(r=>r.getAttribute('data-plan-id')))
   const keptIds=await plan.getByTestId('kept-plan').locator('li').evaluateAll(rows=>rows.map(r=>r.getAttribute('data-plan-id')))
   await writeFile(join(dir,role+'.pdf'),hiddenFixture(role))
   await writeFile(join(dir,role+'.json'),JSON.stringify({report:{role,pageCount:1,findings,unassessed,attachmentDeclaration},plan:{selected:findings.filter(f=>selectedIds.includes(f.id)),kept:findings.filter(f=>keptIds.includes(f.id)),unassessed,action:'review-only-no-removal'}}))
   await expect(page.locator('input[type=file],a[href]')).toHaveCount(0)
  }
  execFileSync('python3',[resolve('prototypes/hidden-data-review/verify_inventory.py'),dir],{stdio:'pipe'})
 }finally{await rm(dir,{recursive:true,force:true})}
 await page.getByRole('button',{name:'Start over'}).click()
 await expect(observed).toHaveCount(0)
 await expect(plan).toHaveCount(0)
 const audit=()=>page.evaluate(()=>{const a=(window as unknown as {hiddenAudit:{writes:string[];urls:number}}).hiddenAudit;return {writes:a.writes,urls:a.urls}})
 await expect.poll(audit).toEqual({writes:[],urls:0})
 expect(await snapshot()).toEqual(baseline)
 expect(await context.cookies()).toEqual(cookies)
 expect(violations).toEqual([])
 expect(downloads).toBe(0)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
