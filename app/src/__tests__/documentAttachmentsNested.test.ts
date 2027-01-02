import {test,expect} from 'vitest'
import {readUncompressedText} from '../tools/documentAttachmentRaw'
import {listDocumentAttachments} from '../tools/documentAttachmentsFlow'
import {makeNestedAttachmentFixture,nestedText,type NestedVariant} from './attachment393NestedFixtures'
test('bounded ordered two-leaf catalog: metadata and exact selected-byte extraction preserve original',async()=>{
 const source=await makeNestedAttachmentFixture(),before=source.slice()
 const list=await listDocumentAttachments(source,new AbortController().signal)
 expect(list.pages).toBe(2);expect(list.collection).toBe('not-reported')
 expect(list.items.map(item=>[item.displayName,item.textCandidate])).toEqual([['alpha.txt',true],['zulu.txt',true]])
 expect(await readUncompressedText(source,'zulu.txt','zulu.txt')).toEqual(nestedText)
 expect(await readUncompressedText(source,'alpha.txt','alpha.txt')).toEqual(new TextEncoder().encode('Synthetic first leaf.\n'))
 expect(source).toEqual(before)
})
test('nested selected extraction fails closed for ambiguous structures and unsupported storage',async()=>{
 const variants:NestedVariant[]=['bad-limits','root-limits','duplicate-key','out-of-order','leaf-alias','spec-alias','deep','non-ascii','portfolio','too-many-leaves','spec-value','spec-type','spec-missing-type']
 for(const variant of variants){
  const source=await makeNestedAttachmentFixture(variant),before=source.slice()
  // Even an earlier valid-looking selection must not bypass a malformed later leaf.
  await expect(readUncompressedText(source,'alpha.txt','alpha.txt')).rejects.toThrow()
  expect(source).toEqual(before)
 }
 for(const variant of ['compressed','oversize'] as const){
  const source=await makeNestedAttachmentFixture(variant),before=source.slice()
  // Healthy but unsupported storage does not disqualify an earlier eligible file spec.
  expect(await readUncompressedText(source,'alpha.txt','alpha.txt')).toEqual(new TextEncoder().encode('Synthetic first leaf.\n'))
  await expect(readUncompressedText(source,'zulu.txt','zulu.txt')).rejects.toThrow()
  expect(source).toEqual(before)
 }
 const source=await makeNestedAttachmentFixture()
 await expect(readUncompressedText(source,'zulu.txt','different.txt')).rejects.toThrow()
 await expect(readUncompressedText(source,'missing.txt','missing.txt')).rejects.toThrow()
})
