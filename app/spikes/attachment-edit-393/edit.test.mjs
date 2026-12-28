import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {make,first} from './fixture.mjs'
import {createSyntheticAttachmentSession,HASHES} from './edit.mjs'

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
test('frozen fixtures classify ordinary, portfolio and pages-only; changed bytes refuse',async()=>{
 const session=createSyntheticAttachmentSession()
 for(const kind of ['ordinary','portfolio','pages']){
  const source=await make(kind);assert.equal(sha(source),HASHES[kind])
  const view=await session.list(source);assert.equal(view.kind,kind);assert.equal(view.pages,2)
  assert.equal(view.items.length,kind==='pages'?0:2)
  if(kind!=='ordinary')assert.equal(session.authorize(view,'remove',{confirmed:true}),null)
  source[0]^=1;await assert.rejects(session.list(source),/outside synthetic/)
 }
})
test('consent is explicit, current, action-bound, single use; stale reset and cancellation refuse',async()=>{
 const session=createSyntheticAttachmentSession(),source=await make(),view=await session.list(source)
 assert.equal(session.authorize(view,'add'),null)
 await assert.rejects(session.execute(view,{}),/outside synthetic/)
 const token=session.authorize(view,'extract',{confirmed:true})
 const out=await session.execute(view,token);assert.equal(out.name,'attachment-1.txt');assert.deepEqual(out.bytes,first)
 await assert.rejects(session.execute(view,token),/outside synthetic/)
 const stale=session.authorize(view,'add',{confirmed:true});await session.list(source)
 await assert.rejects(session.execute(view,stale),/outside synthetic/)
 const newView=await session.list(source),cancelled=session.authorize(newView,'remove',{confirmed:true})
 const controller=new AbortController();controller.abort()
 await assert.rejects(session.execute(newView,cancelled,{signal:controller.signal}),/outside synthetic/)
 await assert.rejects(session.execute(newView,cancelled),/outside synthetic/)
 session.reset();await assert.rejects(session.execute(newView,cancelled),/outside synthetic/)
})
test('explicit add/remove preserve immutable source and produce bounded PDF specimens for independent readback',async()=>{
 const source=await make(),session=createSyntheticAttachmentSession(),view=await session.list(source)
 const outputs={}
 for(const action of ['extract','add','remove']){
  const token=session.authorize(view,action,{confirmed:true});outputs[action]=await session.execute(view,token)
 }
 assert.equal(sha(source),HASHES.ordinary)
 assert.deepEqual(outputs.extract.bytes,first)
 assert.notEqual(sha(outputs.add.bytes),sha(outputs.remove.bytes))
 if(process.env.ATTACH_RESEARCH_OUTPUT){
  const dir=process.env.ATTACH_RESEARCH_OUTPUT;await mkdir(dir,{recursive:true})
  await writeFile(path.join(dir,'source.pdf'),source)
  await writeFile(path.join(dir,'portfolio.pdf'),await make('portfolio'))
  await writeFile(path.join(dir,'pages.pdf'),await make('pages'))
  for(const out of Object.values(outputs))await writeFile(path.join(dir,out.name),out.bytes)
 }
})
