import {test,expect} from '@playwright/test'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'

test('actual generated pages are previewed before download; independently verify the downloaded PDF',async({page,context},info)=>{
  if(info.project.name.includes('mobile'))await page.setViewportSize({width:320,height:780})
  const violations:string[]=[]
  await context.route('**/*',route=>{
    const req=route.request(),url=req.url()
    const allowed=url.startsWith('http://127.0.0.1:43195/')||url.startsWith('blob:')||url.startsWith('data:')
    if(!allowed||req.method()!=='GET'||req.postDataBuffer()!==null){violations.push('unexpected request');return route.abort()}
    return route.continue()
  })
  await page.addInitScript(()=>{
    const audit={writes:[] as string[],pdfUrls:new Set<string>()}
    ;(window as unknown as {overlayAudit:typeof audit}).overlayAudit=audit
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
    URL.createObjectURL=obj=>{const url=create(obj);if(obj instanceof Blob&&obj.type==='application/pdf')audit.pdfUrls.add(url);return url}
    URL.revokeObjectURL=url=>{audit.pdfUrls.delete(url);return revoke(url)}
  })
  await page.goto('/prototypes/pdf-overlay/')
  await expect(page.locator('input[type=file]')).toHaveCount(0)
  const snapshot=()=>page.evaluate(async()=>({local:{...localStorage},session:{...sessionStorage},db:(await indexedDB.databases()).map(x=>x.name),cache:await caches.keys(),workers:(await navigator.serviceWorker.getRegistrations()).length,cookie:document.cookie}))
  const baseline=await snapshot(),cookies=await context.cookies()
  // The actual Cancel control is clicked as soon as React mounts it; no timing assumptions about parser speed.
  await page.evaluate(()=>new Promise<void>(resolve=>{
    const find=(text:string)=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent===text)
    const observer=new MutationObserver(()=>{const cancel=find('Cancel');if(cancel){observer.disconnect();cancel.click();resolve()}})
    observer.observe(document.body,{childList:true,subtree:true})
    find('Prepare exact output preview')!.click()
  }))
  await expect(page.getByRole('status')).toContainText('Cancelled. No output prepared.')
  await expect(page.getByRole('link',{name:'Download reviewed overlay PDF'})).toHaveCount(0)
  await page.getByLabel('Scale relative to fit').fill('50')
  await page.getByLabel('Horizontal offset').fill('10')
  await page.getByLabel('Vertical offset').fill('5')
  await expect(page.getByLabel('Opacity')).toHaveValue('50')
  await page.getByRole('button',{name:'Prepare exact output preview'}).click()
  const link=page.getByRole('link',{name:'Download reviewed overlay PDF'})
  const canvas=page.locator('canvas')
  const samples=[
    [260,180,25,155,100,115],
    [180,260,25,25,75,95],
    [260,180,230,25,175,70],
    [180,260,155,230,120,165]
  ]
  for(let i=1;i<=4;i++){
    if(i>1)await page.getByLabel('Preview page').selectOption(String(i))
    await expect(page.getByText(i+'/4 pages previewed.')).toBeVisible()
    const sample=samples[i-1]
    const observed=await canvas.evaluate((el,args)=>{
      const c=el as HTMLCanvasElement,g=c.getContext('2d')!
      return [c.width,c.height,...Array.from(g.getImageData(args[2],args[3],1,1).data),...Array.from(g.getImageData(args[4],args[5],1,1).data)]
    },sample)
    expect(observed.slice(0,2)).toEqual(sample.slice(0,2))
    expect(observed.slice(2,6)).toEqual([0,0,255,255])
    expect(observed[6]).toBeGreaterThan(250)
    expect(Math.abs(observed[7]-127)).toBeLessThan(5)
    expect(Math.abs(observed[8]-127)).toBeLessThan(5)
    expect(observed[9]).toBe(255)
    if(i<4)await expect(link).toHaveCount(0)
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  const dir=await mkdtemp(join(tmpdir(),'overlay-browser-proof-'))
  try{
    const [download]=await Promise.all([page.waitForEvent('download'),link.click()])
    expect(download.suggestedFilename()).toBe('aligned-overlay.pdf')
    const downloaded=join(dir,'result.pdf')
    await download.saveAs(downloaded)
    execFileSync('python3',[resolve('prototypes/pdf-overlay/verify_geometry.py'),downloaded],{stdio:'pipe'})
  }finally{await rm(dir,{recursive:true,force:true})}
  await page.getByLabel('Opacity').fill('60')
  await expect(link).toHaveCount(0)
  await expect(canvas).toHaveCount(0)
  await page.getByLabel('Horizontal offset').fill('500')
  await page.getByRole('button',{name:'Prepare exact output preview'}).click()
  await expect(page.getByRole('alert')).toContainText('outside')
  await expect(link).toHaveCount(0)
  await page.getByRole('button',{name:'Start over'}).click()
  await expect(page.getByLabel('Opacity')).toHaveValue('50')
  await expect(page.getByLabel('Horizontal offset')).toHaveValue('0')
  await page.getByRole('button',{name:'Prepare exact output preview'}).click()
  await expect(page.getByText('1/4 pages previewed.')).toBeVisible()
  await page.getByRole('button',{name:'Start over'}).click()
  await expect(canvas).toHaveCount(0)
  await expect(link).toHaveCount(0)
  const audit=()=>page.evaluate(()=>{const a=(window as unknown as {overlayAudit:{writes:string[];pdfUrls:Set<string>}}).overlayAudit;return {writes:a.writes,pdfUrls:a.pdfUrls.size}})
  await expect.poll(audit).toEqual({writes:[],pdfUrls:0})
  expect(await snapshot()).toEqual(baseline)
  expect(await context.cookies()).toEqual(cookies)
  expect(violations).toEqual([])
})
