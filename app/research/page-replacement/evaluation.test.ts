import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as lib from 'pdf-lib'
import { expect, test } from 'vitest'
import { loadWritable } from '../../src/engines/pdflib'
import { assertDeleteCopySupported, assertPageCopyGraph } from '../../src/engines/pageCopyGuard'
import { inspectPdfNavigation } from '../../src/engines/pdfNavigation'
import { inspectPageLabels } from '../../src/tools/pageLabelFlow'

// Fixed project-generated benign fixtures only. No user source/path or production API.
const N = lib.PDFName.of
const baseMap = [{ slot: 2, donor: 2 }, { slot: 4, donor: 1 }] as const
const approvedPageKeys = new Set(['/Type', '/Parent', '/Resources', '/Contents', '/MediaBox', '/CropBox', '/Rotate', '/Annots'])
const unsupported = () => new Error('Unsupported structure in the fixed replacement evaluation')
function draw(page: lib.PDFPage, font: lib.PDFFont, label: string, tint: lib.RGB) {
  page.drawRectangle({ x: 25, y: 30, width: 65, height: 45, color: tint })
  page.drawRectangle({ x: 95, y: 80, width: 15, height: 30, color: lib.rgb(0, 0, 1) })
  page.drawText(label, { x: 28, y: 110, size: 12, font })
}
function addLink(doc: lib.PDFDocument, from: lib.PDFPage, to: lib.PDFPage) {
  const link = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', P: from.ref, Rect: [25, 30, 90, 75], Border: [0, 0, 0], Dest: [to.ref, N('Fit')] }))
  from.node.set(N('Annots'), doc.context.obj([link]))
}
async function targetFixture(kind: 'ordinary' | 'coordinate' | 'replaced-link' = 'ordinary') {
  const doc = await lib.PDFDocument.create({ updateMetadata: false }), font = await doc.embedFont(lib.StandardFonts.Helvetica)
  const pages = Array.from({ length: 4 }, (_, i) => { const p = doc.addPage([250 + i * 10, 300]); p.setRotation(lib.degrees(0)); draw(p, font, `Target original ${i + 1}`, lib.rgb(0, .4, 0)); return p })
  // Target slots inherit a crop rectangle: replaced slots must override it.
  doc.catalog.Pages().set(N('CropBox'),doc.context.obj([0,0,240,290]))
  doc.catalog.set(N('PageLabels'), doc.context.obj({ Nums: [0, { S: 'r' }, 2, { S: 'D', P: lib.PDFString.of('Appendix-'), St: 7 }] }))
  const root = doc.context.obj({ Type: 'Outlines', Count: 3 }), rootRef = doc.context.register(root)
  const first = doc.context.obj({ Parent: rootRef, Title: lib.PDFHexString.fromText('Section one'), Dest: [pages[1].ref, N('Fit')], Count: 1 }), firstRef = doc.context.register(first)
  const child = doc.context.obj({ Parent: firstRef, Title: lib.PDFHexString.fromText('Nested destination'), Dest: kind === 'coordinate' ? [pages[3].ref, N('XYZ'), 10, 20, null] : [pages[3].ref, N('Fit')] }), childRef = doc.context.register(child)
  const sibling = doc.context.obj({ Parent: rootRef, Title: lib.PDFHexString.fromText('Unchanged destination'), Dest: [pages[2].ref, N('Fit')], Prev: firstRef }), siblingRef = doc.context.register(sibling)
  first.set(N('First'), childRef); first.set(N('Last'), childRef); first.set(N('Next'), siblingRef)
  root.set(N('First'), firstRef); root.set(N('Last'), siblingRef); doc.catalog.set(N('Outlines'), rootRef)
  addLink(doc, pages[kind === 'replaced-link' ? 1 : 0], pages[3]); addLink(doc, pages[2], pages[1])
  return doc.save()
}
async function donorFixture(withLink = false) {
  const doc = await lib.PDFDocument.create({ updateMetadata: false }), font = await doc.embedFont(lib.StandardFonts.TimesRoman)
  const first = doc.addPage([180, 260]); first.setCropBox(10, 15, 160, 240); first.setRotation(lib.degrees(90)); draw(first, font, 'Donor alpha', lib.rgb(1, 0, 0))
  const second = doc.addPage([340, 170]); draw(second, font, 'Donor beta', lib.rgb(.9, .45, 0))
  // Inherited rotation; missing CropBox must become explicit donor MediaBox,
  // rather than accidentally inheriting target geometry at the existing slot.
  doc.catalog.Pages().set(N('Rotate'), lib.PDFNumber.of(270)); second.node.delete(N('Rotate'))
  if (withLink) addLink(doc, second, first)
  return doc.save()
}
const allowedKeys = (dict: lib.PDFDict, keys: ReadonlySet<string>) => dict.keys().every(key => keys.has(key.toString()))
function directFit(doc: lib.PDFDocument, raw: lib.PDFObject | undefined) {
  const d = doc.context.lookup(raw)
  if (!(d instanceof lib.PDFArray) || d.size() !== 2 || !(d.get(0) instanceof lib.PDFRef) || d.lookup(1) !== N('Fit') || !doc.getPages().some(p => p.ref.tag === d.get(0).toString())) throw unsupported()
}
function checkTarget(doc: lib.PDFDocument, slots: ReadonlySet<number>) {
  if (!allowedKeys(doc.catalog, new Set(['/Type', '/Pages', '/Outlines', '/PageLabels'])) || doc.getPageCount() !== 4) throw unsupported()
  const pageKeys = approvedPageKeys
  for (const [i, page] of doc.getPages().entries()) {
    if (!allowedKeys(page.node, pageKeys)) throw unsupported()
    const annots = page.node.lookupMaybe(N('Annots'), lib.PDFArray)
    if (!annots?.size()) continue
    if (slots.has(i + 1) || annots.size() !== 1) throw unsupported()
    const a = annots.lookup(0, lib.PDFDict)
    if (!allowedKeys(a, new Set(['/Type', '/Subtype', '/P', '/Rect', '/Border', '/Dest'])) || a.lookup(N('Subtype')) !== N('Link') || a.get(N('P'))?.toString() !== page.ref.tag) throw unsupported()
    directFit(doc, a.get(N('Dest')))
  }
  // Only the three fixed explicit outline entries, checked against the existing
  // bounded navigation parser as well. No general graph or action admission.
  const root = doc.catalog.lookup(N('Outlines'), lib.PDFDict), first = root.lookup(N('First'), lib.PDFDict), child = first.lookup(N('First'), lib.PDFDict), sibling = first.lookup(N('Next'), lib.PDFDict)
  for (const item of [first, child, sibling]) {
    if (!allowedKeys(item, new Set(['/Title', '/Parent', '/Dest', '/Next', '/Prev', '/Count', '/First', '/Last']))) throw unsupported()
    directFit(doc, item.get(N('Dest')))
  }
}
async function replaceFixed(targetBytes: Uint8Array, donorBytes: Uint8Array, map: readonly {slot:number;donor:number}[], confirmed: boolean) {
  if (!confirmed || targetBytes.length + donorBytes.length > 1024 * 1024 || JSON.stringify(map) !== JSON.stringify(baseMap)) throw unsupported()
  const target = await loadWritable(targetBytes, {updateMetadata:false}), donor = await loadWritable(donorBytes, {updateMetadata:false})
  const slots = new Set(map.map(x => x.slot)); checkTarget(target, slots)
  const nav = await inspectPdfNavigation(targetBytes)
  if (nav.bookmarks.length !== 3 || nav.links.length !== 2 || [...nav.bookmarks, ...nav.links].some(x => x.target.kind !== 'page' || x.target.view !== 'Fit')) throw unsupported()
  const labels = await inspectPageLabels({ displayName:'synthetic-target.pdf', bytes:targetBytes }, new AbortController().signal)
  if (!allowedKeys(donor.catalog,new Set(['/Type','/Pages'])) || donor.getPageCount() !== 2) throw unsupported()
  for (const page of donor.getPages()) {
    if (!allowedKeys(page.node, approvedPageKeys) || (page.node.lookupMaybe(N('Annots'),lib.PDFArray)?.size() ?? 0) > 0) throw unsupported()
  }
  assertDeleteCopySupported(donor,lib); assertPageCopyGraph(donor,map.map(x=>x.donor-1),lib)
  const targetPages=target.getPages(), refs=targetPages.map(p=>p.ref.tag), parents=targetPages.map(p=>p.node.get(N('Parent'))?.toString())
  const copies = await target.copyPages(donor,map.map(x=>x.donor-1))
  for (const [i, item] of map.entries()) {
    const destination=targetPages[item.slot-1],copy=copies[i],originalDonor=donor.getPage(item.donor-1)
    // Transfer only copied content/resources and explicit effective geometry.
    // Existing target PageLeaf, ref, Parent and page tree are not removed.
    for (const key of ['Contents','Resources']) {
      const value=copy.node.get(N(key)); if(!value)throw unsupported(); destination.node.set(N(key),value)
    }
    const media=originalDonor.getMediaBox(),crop=originalDonor.getCropBox(),rotation=originalDonor.getRotation().angle
    destination.setMediaBox(media.x,media.y,media.width,media.height);destination.setCropBox(crop.x,crop.y,crop.width,crop.height);destination.setRotation(lib.degrees(rotation))
    // copyPages registers a temporary page leaf outside the tree. Drop only
    // that donor-copy leaf, not transferred resources and streams.
    if(!target.context.delete(copy.ref))throw unsupported()
  }
  expect(target.getPages().map(p=>p.ref.tag)).toEqual(refs)
  const output=await target.save({updateFieldAppearances:false})
  const reopened=await loadWritable(output,{updateMetadata:false})
  expect(reopened.getPages().map(p=>p.ref.tag)).toEqual(refs)
  expect(reopened.getPages().map(p=>p.node.get(N('Parent'))?.toString())).toEqual(parents)
  expect(reopened.context.enumerateIndirectObjects().filter(([,v])=>v instanceof lib.PDFPageLeaf)).toHaveLength(4)
  expect(await inspectPdfNavigation(output)).toEqual(nav)
  expect(await inspectPageLabels({displayName:'synthetic-output.pdf',bytes:output},new AbortController().signal)).toEqual(labels)
  return output
}

test('fixed shuffled replacements preserve target slots, label and direct Fit navigation; independent rendered source readback',async()=>{
  const target=await targetFixture(),donor=await donorFixture(),targetBefore=target.slice(),donorBefore=donor.slice()
  const result=await replaceFixed(target,donor,baseMap,true)
  expect(target).toEqual(targetBefore);expect(donor).toEqual(donorBefore)
  const report=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./verify.py',import.meta.url))],{encoding:'utf8',input:JSON.stringify({target:Buffer.from(target).toString('base64'),donor:Buffer.from(donor).toString('base64'),result:Buffer.from(result).toString('base64')}),maxBuffer:10_000}))
  expect(report).toEqual({reader:'PyMuPDF',pages:4,replacements:2,unchangedSlots:2,outlineEntries:3,internalLinks:2,labels:['i','ii','Appendix-7','Appendix-8'],exactPixels:4,rotation:[0,270,0,90]})
})
test('fixed evaluation refuses unconfirmed, unsupported direct-coordinate destination, replaced-slot link, donor link and different mapping',async()=>{
  const target=await targetFixture(),donor=await donorFixture()
  await expect(replaceFixed(target,donor,baseMap,false)).rejects.toThrow('Unsupported structure')
  await expect(replaceFixed(await targetFixture('coordinate'),donor,baseMap,true)).rejects.toThrow('Unsupported structure')
  await expect(replaceFixed(await targetFixture('replaced-link'),donor,baseMap,true)).rejects.toThrow('Unsupported structure')
  await expect(replaceFixed(target,await donorFixture(true),baseMap,true)).rejects.toThrow('Unsupported structure')
  await expect(replaceFixed(target,donor,[{slot:2,donor:1},{slot:4,donor:1}],true)).rejects.toThrow('Unsupported structure')
})
