import { describe,expect,it } from 'vitest'
import { listDocumentAttachments,prepareDocumentAttachment } from '../tools/documentAttachmentsFlow'
import { readUncompressedText } from '../tools/documentAttachmentRaw'
import { verifyOutput } from '../outputs/verify'
import { ATTACHMENT_TEXT,makeAttachment393Fixture } from './attachment393Fixtures'
const signal=()=>new AbortController().signal
describe('Limited catalog attachment listing and raw text extraction',()=>{
 it('lists ordinary names, distinguishes pages and collection status without content',async()=>{
  const source=await makeAttachment393Fixture(),before=source.slice()
  const list=await listDocumentAttachments(source,signal())
  expect(list.pages).toBe(2);expect(list.collection).toBe('not-reported')
  expect(list.items.map(i=>[i.number,i.displayName,i.textCandidate])).toEqual([[1,'note.txt',true],[2,'packed.txt',true]])
  expect(source).toEqual(before)
  const pages=await listDocumentAttachments(await makeAttachment393Fixture('pages'),signal())
  expect(pages.items).toEqual([]);expect(pages.pages).toBe(2)
  const portfolio=await listDocumentAttachments(await makeAttachment393Fixture('portfolio'),signal())
  expect(portfolio.collection).toBe('reported');expect(portfolio.items.every(i=>!i.textCandidate)).toBe(true)
 })
 it('copies only exact raw bounded text bytes and refuses compressed or portfolio content',async()=>{
  const source=await makeAttachment393Fixture(),before=source.slice()
  const bytes=await readUncompressedText(source,'note.txt','note.txt')
  expect(bytes).toEqual(ATTACHMENT_TEXT);expect(source).toEqual(before)
  expect(await verifyOutput({name:'attachment-1.txt',mimeType:'text/plain',bytes})).toMatchObject({name:'attachment-1.txt',actualBytes:ATTACHMENT_TEXT.length,verified:true})
  await expect(readUncompressedText(source,'packed.txt','packed.txt')).rejects.toThrow()
  await expect(readUncompressedText(source,'note.txt','different.txt')).rejects.toThrow()
  await expect(readUncompressedText(await makeAttachment393Fixture('portfolio'),'note.txt','note.txt')).rejects.toThrow()
 })
 it('stale selection and aborted work never reach raw extraction',async()=>{
  const source=await makeAttachment393Fixture(),list=await listDocumentAttachments(source,signal())
  await expect(prepareDocumentAttachment(await makeAttachment393Fixture('pages'),list.items[0],signal())).rejects.toThrow()
  const ctrl=new AbortController();ctrl.abort()
  await expect(listDocumentAttachments(source,ctrl.signal)).rejects.toThrow()
 })
})
