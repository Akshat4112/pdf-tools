import {describe,it,expect,vi} from 'vitest'
import {writeFileSync,mkdirSync,readdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {admitSelectedFixtures,isOwnedSynthetic,makeFixture} from './syntheticSources'
import {readReflowPage,searchSelectedFiles,queryText,ReadingLimit,LIMITS} from './readingProbe'
describe('narrow selectable text reading and search',()=>{
 it('optionally writes only fixed synthetic receipts for independent reader',async()=>{const out=process.env.PDF_READING_PROOF_DIR;if(out){mkdirSync(out,{recursive:true});expect(readdirSync(out)).toEqual([])};for(const id of ['reader','a','b','many','scan'] as const){const f=await makeFixture(id);expect(f.name).toBe('synthetic-'+id+'.pdf');if(out)writeFileSync(resolve(out,f.name),new Uint8Array(await f.arrayBuffer()),{flag:'wx'})}})
 it('reflows only selected page and labels no selectable text, preserves source',async()=>{const f=await makeFixture('reader'),before=new Uint8Array(await f.arrayBuffer());expect(await readReflowPage(f,1,new AbortController().signal)).toMatchObject({page:1,pages:3,text:'First page'});expect(await readReflowPage(f,2,new AbortController().signal)).toEqual({page:2,pages:3,status:'no-selectable-text'});expect(new Uint8Array(await f.arrayBuffer())).toEqual(before);expect(await readReflowPage(await makeFixture('scan'),1,new AbortController().signal)).toEqual({page:1,pages:1,status:'no-selectable-text'})})
 it('case-sensitive nonoverlapping exact page/snippet results, explicit unavailable pages and files',async()=>{const one=await makeFixture('a'),two=await makeFixture('b'),unknown=await makeFixture('unreadable');const r=await searchSelectedFiles([one,two,unknown],'needle',new AbortController().signal);expect(r.hits.map(h=>[h.file,h.page,h.match])).toEqual([[1,1,'needle'],[1,1,'needle'],[2,2,'needle']]);expect(r.hits[0].before).toContain('INVOICE one ');expect(r.unavailable).toEqual([{file:1,page:2,status:'no-selectable-text'},{file:3,status:'unreadable-file'}]);expect(r.inspectedPages).toBe(4);expect(r.truncated).toBe(false);expect(JSON.stringify(r)).not.toContain('PRIVATE.pdf')})
 it('bounds result contexts and refusal, no false exhausted count',async()=>{const f=await makeFixture('many'),g=await makeFixture('none');const r=await searchSelectedFiles([f,g],'needle',new AbortController().signal);expect(r.hits).toHaveLength(LIMITS.matchesPerPage);expect(r.truncated).toBe(true);expect(r.hits[0].beforeMore).toBe(true);expect(r.hits.every(h=>Array.from(h.before).length<=LIMITS.contextPoints&&Array.from(h.after).length<=LIMITS.contextPoints)).toBe(true);for(const q of ['', ' ', '\u0000','x'.repeat(65)])expect(()=>queryText(q)).toThrow();await expect(searchSelectedFiles([f],'needle',new AbortController().signal)).rejects.toBeInstanceOf(ReadingLimit)})
 it('rejects arbitrary provided file before reading',async()=>{const f=new File([new Uint8Array([1,2,3])],'personal.pdf'),read=vi.spyOn(f,'arrayBuffer');await expect(readReflowPage(f,1,new AbortController().signal)).rejects.toThrow('project-owned');await expect(searchSelectedFiles([f,await makeFixture('a')],'needle',new AbortController().signal)).rejects.toThrow('project-owned');expect(read).not.toHaveBeenCalled()})
 it('bounded long text refuses the whole inspection, rather than draining or returning incomplete text',async()=>{const f=await makeFixture('large');await expect(readReflowPage(f,1,new AbortController().signal)).rejects.toBeInstanceOf(ReadingLimit)})
 it('real oversized page-count refusal and caller already aborted',async()=>{const f=await makeFixture('overPages');await expect(readReflowPage(f,1,new AbortController().signal)).rejects.toBeInstanceOf(ReadingLimit);const c=new AbortController();c.abort();await expect(readReflowPage(await makeFixture('reader'),1,c.signal)).rejects.toHaveProperty('name','CancelledError')})
})

it('admits only named byte-identical disk fixtures after bounded identity checks',async()=>{
 const one=await makeFixture('a'),two=await makeFixture('b'),copy=async(f:File)=>new File([await f.arrayBuffer()],f.name,{type:'application/pdf'})
 const a=await copy(one),b=await copy(two),signal=new AbortController().signal
 expect(isOwnedSynthetic(a)).toBe(false);expect(await admitSelectedFixtures([b,a],signal)).toEqual(['b','a'])
 expect((await searchSelectedFiles([b,a],'needle',signal)).hits.map(h=>[h.file,h.page])).toEqual([[1,2],[2,1],[2,1]])
 const changed=new Uint8Array(await one.arrayBuffer());changed[changed.length-1]^=1
 const bad=new File([changed],one.name),unverified=await copy(two)
 await expect(admitSelectedFixtures([unverified,bad],signal)).rejects.toThrow('exact project-owned')
 expect(isOwnedSynthetic(unverified)).toBe(false);expect(isOwnedSynthetic(bad)).toBe(false)
 const foreign=new File([new Uint8Array([0])],'personal.pdf'),foreignRead=vi.spyOn(foreign,'arrayBuffer')
 await expect(admitSelectedFixtures([foreign,unverified],signal)).rejects.toThrow('exact project-owned');expect(foreignRead).not.toHaveBeenCalled()
 const short=new File([new Uint8Array([0])],one.name),shortRead=vi.spyOn(short,'arrayBuffer')
 await expect(admitSelectedFixtures([short,unverified],signal)).rejects.toThrow('exact project-owned');expect(shortRead).not.toHaveBeenCalled()
 const held=await copy(one),other=await copy(two),controller=new AbortController()
 let release!:(bytes:ArrayBuffer)=>void,started!:()=>void
 const entered=new Promise<void>(r=>{started=r}),pending=new Promise<ArrayBuffer>(r=>{release=r}),native=await held.arrayBuffer()
 vi.spyOn(held,'arrayBuffer').mockImplementationOnce(()=>{started();return pending})
 const admission=admitSelectedFixtures([held,other],controller.signal);await entered;controller.abort()
 await expect(admission).rejects.toThrow('exact project-owned');release(native)
 expect(isOwnedSynthetic(held)).toBe(false);expect(isOwnedSynthetic(other)).toBe(false)
})
