import { test,expect,type Page } from '@playwright/test'
import { readFile,mkdtemp,rm,writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { installPrivacyAudit } from './helpers/privacyAudit'
import { makeAttachment393Fixture,ATTACHMENT_TEXT } from '../src/__tests__/attachment393Fixtures'
async function open(page:Page,source:Buffer){
 await page.locator('input[type=file]').setInputFiles({name:'synthetic-attachments.pdf',mimeType:'application/pdf',buffer:source})
 await page.getByRole('button',{name:'Inspect PDF',exact:true}).click()
 await expect(page.getByRole('region',{name:'Document summary'})).toBeVisible()
 await expect(page.getByRole('region',{name:'Embedded PDF attachments'})).toHaveCount(0)
 await page.getByRole('button',{name:'Inspect embedded attachments',exact:true}).click()
 return page.getByRole('region',{name:'Embedded PDF attachments'})
}
test('catalog list, explicit raw text download, independent embedded bytes, refusal and reset',async({page,context})=>{
 test.setTimeout(60_000)
 const audit=await installPrivacyAudit(page,context,'doc-info')
 await page.goto('doc-info/')
 const baseline=await audit.snapshot(),source=Buffer.from(await makeAttachment393Fixture()),original=Buffer.from(source)
 const panel=await open(page,source)
 const download=panel.getByRole('link',{name:/^Download attachment-/})
 await panel.getByRole('button',{name:'List catalog attachments'}).click()
 await expect(panel).toContainText('Catalog attachment metadata ready. No attachment content extracted.')
 await expect(panel).toContainText('2 PDF pages · No portfolio collection reported')
 await expect(panel).toContainText('2 catalog-named attachments reported')
 await expect(download).toHaveCount(0)
 await panel.getByRole('radio',{name:/1\. note\.txt/}).check()
 await expect(download).toHaveCount(0)
 await panel.getByRole('button',{name:'Prepare selected text copy'}).click()
 await expect(download).toBeVisible()
 const [saved]=await Promise.all([page.waitForEvent('download'),download.click()])
 expect(saved.suggestedFilename()).toBe('attachment-1.txt')
 const dir=await mkdtemp(join(tmpdir(),'raw-attachment-'))
 try{
  const before=join(dir,'source.pdf'),out=join(dir,'text.txt');await writeFile(before,source);await saved.saveAs(out)
  expect(await readFile(out)).toEqual(Buffer.from(ATTACHMENT_TEXT));expect(source).toEqual(original)
  execFileSync('python3',['-c',`
import pymupdf as p,sys,pathlib
d=p.open(sys.argv[1])
assert len(d)==2
assert d.embfile_count()==2
assert set(d.embfile_names())=={'note.txt','packed.txt'}
assert pathlib.Path(sys.argv[2]).read_bytes()==d.embfile_get('note.txt')
`,before,out],{stdio:'pipe'})
 }finally{await rm(dir,{recursive:true,force:true})}
 await panel.getByRole('radio',{name:/2\. packed\.txt/}).check()
 await expect(download).toHaveCount(0)
 await panel.getByRole('button',{name:'Prepare selected text copy'}).click()
 await expect(panel.getByRole('alert')).toContainText('cannot be prepared')
 await expect(download).toHaveCount(0)
 await panel.getByRole('button',{name:'Clear attachments'}).click()
 await expect(panel).not.toContainText('note.txt')
 await page.getByRole('button',{name:'Hide and clear embedded attachments'}).click()
 await expect(panel).toHaveCount(0)
 await page.getByRole('button',{name:'Start over',exact:true}).click()
 await audit.assertPrivate(baseline);await audit.assertClean()
})
test('portfolio indicator and ordinary pages without named attachments',async({page,context})=>{
 const audit=await installPrivacyAudit(page,context,'doc-info')
 await page.goto('doc-info/')
 const baseline=await audit.snapshot()
 for(const kind of ['portfolio','pages'] as const){
  const panel=await open(page,Buffer.from(await makeAttachment393Fixture(kind)))
  await panel.getByRole('button',{name:'List catalog attachments'}).click()
  if(kind==='portfolio'){
   await expect(panel).toContainText('Portfolio collection reported')
   await expect(panel.getByRole('radio',{name:/note\.txt/})).toBeDisabled()
  }else await expect(panel).toContainText('0 catalog-named attachments reported')
  await expect(panel.getByRole('button',{name:'Prepare selected text copy'})).toBeDisabled()
  await expect(panel.getByRole('link',{name:/^Download attachment-/})).toHaveCount(0)
  await page.getByRole('button',{name:'Start over',exact:true}).click()
 }
 await audit.assertPrivate(baseline);await audit.assertClean()
})
test('cancel held attachment metadata work; recover and clear a newly prepared text link',async({page,context})=>{
 test.setTimeout(60_000)
 let release!:()=>void,armed=false,held=0,cancelled=false
 const gate=new Promise<void>(resolve=>{release=resolve})
 const audit=await installPrivacyAudit(page,context,'doc-info',{async wait(){if(!armed)return false;held++;await gate;return true},cancelled:()=>cancelled})
 await page.goto('doc-info/')
 const baseline=await audit.snapshot(),panel=await open(page,Buffer.from(await makeAttachment393Fixture()))
 try{
  armed=true
  await panel.getByRole('button',{name:'List catalog attachments'}).click()
  await expect.poll(()=>held).toBeGreaterThan(0)
  await panel.getByRole('button',{name:'Cancel attachment inspection'}).click()
  cancelled=true
  await expect(panel).toContainText('No attachment data or download prepared.')
  await expect(panel.getByRole('radio')).toHaveCount(0)
  await expect(panel.getByRole('link',{name:/^Download attachment-/})).toHaveCount(0)
 }finally{armed=false;release()}
 await panel.getByRole('button',{name:'List catalog attachments'}).click()
 await expect(panel).toContainText('Catalog attachment metadata ready.')
 await panel.getByRole('radio',{name:/1\. note\.txt/}).check()
 // Hold only the real raw-reader worker request after all PDF.js metadata
 // requests; observe termination and no stale result, then recover.
 await page.evaluate(()=>{
  const native=Worker.prototype.postMessage,pending:Array<()=>void>=[]
  const gate={armed:true,pending}
  Object.assign(window,{attachmentRawGate:gate})
  Worker.prototype.postMessage=function(message:unknown,transfer?:Transferable[]|StructuredSerializeOptions){
   const send=()=>Reflect.apply(native,this,[message,transfer])
   if(gate.armed&&message&&typeof message==='object'&&'source' in message&&'rawName' in message)pending.push(send)
   else send()
  }
 })
 await panel.getByRole('button',{name:'Prepare selected text copy'}).click()
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {attachmentRawGate:{pending:unknown[]}}).attachmentRawGate.pending.length)).toBe(1)
 await panel.getByRole('button',{name:'Cancel attachment inspection'}).click()
 await expect(panel.getByRole('link',{name:/^Download attachment-/})).toHaveCount(0)
 await expect.poll(()=>page.evaluate(()=>window.privacyAudit.workers.size)).toBe(0)
 await page.evaluate(()=>{
  const g=(window as unknown as {attachmentRawGate:{armed:boolean;pending:(()=>void)[]}}).attachmentRawGate;g.armed=false;g.pending.splice(0).forEach(send=>send())
 })
 await panel.getByRole('button',{name:'List catalog attachments'}).click()
 await expect(panel).toContainText('Catalog attachment metadata ready.')
 await panel.getByRole('radio',{name:/1\. note\.txt/}).check()
 await panel.getByRole('button',{name:'Prepare selected text copy'}).click()
 await expect(panel.getByRole('link',{name:/^Download attachment-/})).toBeVisible()
 await expect.poll(()=>page.evaluate(()=>window.privacyAudit.urls.size)).toBe(1)
 await page.getByRole('button',{name:'Hide and clear embedded attachments'}).click()
 await expect(panel).toHaveCount(0)
 await expect.poll(()=>page.evaluate(()=>window.privacyAudit.urls.size)).toBe(0)
 await page.getByRole('button',{name:'Start over',exact:true}).click()
 await audit.assertPrivate(baseline);await audit.assertClean()
})

test('page lifecycle synchronously clears prepared links and held extraction; retry after restore',async({page,context})=>{
 test.setTimeout(60_000)
 const audit=await installPrivacyAudit(page,context,'doc-info')
 await page.goto('doc-info/')
 const baseline=await audit.snapshot(),panel=await open(page,Buffer.from(await makeAttachment393Fixture()))
 const download=panel.getByRole('link',{name:/^Download attachment-/}),list=panel.getByRole('button',{name:'List catalog attachments'}),prepare=panel.getByRole('button',{name:'Prepare selected text copy'})
 async function select(){await list.click();await expect(panel).toContainText('Catalog attachment metadata ready.');await panel.getByRole('radio',{name:/1\. note\.txt/}).check()}
 async function dispatch(type:'pagehide'|'pageshow'){
  const cleared=await page.evaluate(eventType=>{
   window.dispatchEvent(new PageTransitionEvent(eventType,{persisted:true}))
   const panel=document.querySelector('[aria-label="Embedded PDF attachments"]')!
   return {links:panel.querySelectorAll('a[download]').length,radios:panel.querySelectorAll('input[type="radio"]').length,urls:window.privacyAudit.urls.size,workers:window.privacyAudit.workers.size}
  },type)
  expect(cleared.links).toBe(0);expect(cleared.radios).toBe(0);expect(cleared.urls).toBe(0)
  await expect.poll(()=>page.evaluate(()=>window.privacyAudit.workers.size)).toBe(0)
  await expect(panel).toContainText('No attachment data or download prepared.')
 }
 await select();await prepare.click();await expect(download).toBeVisible();await expect.poll(()=>page.evaluate(()=>window.privacyAudit.urls.size)).toBe(1)
 await dispatch('pagehide');await dispatch('pageshow');await expect(download).toHaveCount(0)
 // Persisted restore independently invalidates a prepared result as well.
 await select();await prepare.click();await expect(download).toBeVisible();await dispatch('pageshow')
 await select()
 // Hold the real selected-text worker message, not a mock result. No new
 // extraction can complete until the explicit lifecycle reset terminates it.
 await page.evaluate(()=>{
  const original=Worker.prototype.postMessage,pending:Array<()=>void>=[]
  const gate={armed:true,pending};Object.assign(window,{attachmentLifecycleGate:gate})
  Worker.prototype.postMessage=function(message:unknown,transfer?:Transferable[]|StructuredSerializeOptions){
   const send=()=>Reflect.apply(original,this,[message,transfer]);if(gate.armed&&message&&typeof message==='object'&&'source' in message&&'rawName' in message)pending.push(send);else send()
  }
 })
 await prepare.click();await expect.poll(()=>page.evaluate(()=>(window as unknown as {attachmentLifecycleGate:{pending:unknown[]}}).attachmentLifecycleGate.pending.length)).toBe(1)
 await expect.poll(()=>page.evaluate(()=>window.privacyAudit.workers.size)).toBe(1)
 await dispatch('pagehide');await dispatch('pageshow')
 await page.evaluate(()=>{const gate=(window as unknown as {attachmentLifecycleGate:{armed:boolean;pending:(()=>void)[]}}).attachmentLifecycleGate;gate.armed=false;gate.pending.splice(0).forEach(send=>send())})
 await expect(download).toHaveCount(0);await select();await prepare.click();await expect(download).toBeVisible()
 const [saved]=await Promise.all([page.waitForEvent('download'),download.click()]);expect(await readFile((await saved.path())!)).toEqual(Buffer.from(ATTACHMENT_TEXT))
 await page.getByRole('button',{name:'Start over',exact:true}).click();await audit.assertPrivate(baseline);await audit.assertClean()
})

test('cancel after load with a held catalog attachment RPC and retry a verified text download',async({page,context})=>{
 test.setTimeout(60_000)
 const audit=await installPrivacyAudit(page,context,'doc-info')
 await page.goto('doc-info/')
 const baseline=await audit.snapshot(),source=Buffer.from(await makeAttachment393Fixture()),panel=await open(page,source)
 const download=panel.getByRole('link',{name:/^Download attachment-/})
 // Hold the real PDF.js post-load GetAttachments request, not the worker
 // bootstrap or a fabricated result. Cancellation must discard the worker.
 await page.evaluate(()=>{
  const original=Worker.prototype.postMessage
  const gate={held:0,restore:()=>{Worker.prototype.postMessage=original}}
  Object.assign(window,{attachmentCatalogGate:gate})
  Worker.prototype.postMessage=function(message:unknown,transfer?:Transferable[]|StructuredSerializeOptions){
   if(message&&typeof message==='object'&&'action' in message&&message.action==='GetAttachments'){gate.held++;return}
   Reflect.apply(original,this,[message,transfer])
  }
 })
 try{
  await panel.getByRole('button',{name:'List catalog attachments'}).click()
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {attachmentCatalogGate:{held:number}}).attachmentCatalogGate.held)).toBe(1)
  await expect.poll(()=>page.evaluate(()=>window.privacyAudit.workers.size)).toBe(1)
  await panel.getByRole('button',{name:'Cancel attachment inspection'}).click()
  await expect(panel).toContainText('No attachment data or download prepared.')
  await expect(panel.getByRole('radio')).toHaveCount(0)
  await expect(download).toHaveCount(0)
  await expect.poll(()=>page.evaluate(()=>window.privacyAudit.workers.size)).toBe(0)
 }finally{
  await page.evaluate(()=>(window as unknown as {attachmentCatalogGate:{restore():void}}).attachmentCatalogGate.restore())
 }
 await panel.getByRole('button',{name:'List catalog attachments'}).click()
 await expect(panel).toContainText('Catalog attachment metadata ready.')
 await panel.getByRole('radio',{name:/1\. note\.txt/}).check()
 await panel.getByRole('button',{name:'Prepare selected text copy'}).click()
 await expect(download).toBeVisible()
 const [saved]=await Promise.all([page.waitForEvent('download'),download.click()])
 const dir=await mkdtemp(join(tmpdir(),'raw-attachment-cancel-'))
 try{
  const before=join(dir,'source.pdf'),out=join(dir,'text.txt');await writeFile(before,source);await saved.saveAs(out)
  expect(await readFile(out)).toEqual(Buffer.from(ATTACHMENT_TEXT))
  execFileSync('python3',['-c',`
import pymupdf as p,sys,pathlib
with p.open(sys.argv[1]) as d:
    assert pathlib.Path(sys.argv[2]).read_bytes()==d.embfile_get('note.txt')
`,before,out],{stdio:'pipe'})
 }finally{await rm(dir,{recursive:true,force:true})}
 await page.getByRole('button',{name:'Start over',exact:true}).click()
 await audit.assertPrivate(baseline);await audit.assertClean()
})
