import {expect,test} from 'vitest'
import {writeFileSync} from 'node:fs'
import {attachmentFixture,expectedAttachments} from './fixture'
import {listAttachments,extractSelected} from './attachments'
test('fixed ordinary PDF lists metadata only; selected inert bytes verified, source unchanged',async()=>{
 const source=attachmentFixture('attached'),before=source.slice()
 const list=await listAttachments('attached',source)
 expect(list).toEqual({role:'attached',pageCount:2,items:expectedAttachments.map(i=>({name:i.name,size:i.size,mimeType:'text/plain'}))})
 expect(source).toEqual(before)
 for(const selected of list.items){
  const output=await extractSelected('attached',source,selected.name)
  expect(output.verified).toBe(true)
  expect(output.name).toBe(selected.name)
  expect(output.actualBytes).toBe(selected.size)
  if(process.env.ATTACH_RECEIPT_DIR)writeFileSync(process.env.ATTACH_RECEIPT_DIR+'/'+selected.name,output.bytes)
 }
 expect(source).toEqual(before)
})
test('ordinary pages-only PDF has no attachments, no extraction',async()=>{
 const source=attachmentFixture('pages')
 expect(await listAttachments('pages',source)).toEqual({role:'pages',pageCount:2,items:[]})
 await expect(extractSelected('pages',source,'notes.txt')).rejects.toMatchObject({code:'E-CONFIG-01'})
})
test('unapproved role and same-length nonfixture input refused before parser',async()=>{
 await expect(listAttachments('attached',attachmentFixture('pages'))).rejects.toMatchObject({code:'E-CONFIG-01'})
 await expect(listAttachments('attached',new Uint8Array(attachmentFixture('attached').length))).rejects.toMatchObject({code:'E-CONFIG-01'})
 await expect(extractSelected('attached',attachmentFixture('attached'),'unknown.txt')).rejects.toMatchObject({code:'E-CONFIG-01'})
})
test('cancel before parse and clean retry',async()=>{
 const source=attachmentFixture('attached'),controller=new AbortController()
 const pending=listAttachments('attached',source,controller.signal);controller.abort()
 await expect(pending).rejects.toMatchObject({name:'AbortError'})
 expect((await listAttachments('attached',source)).items).toHaveLength(2)
})
