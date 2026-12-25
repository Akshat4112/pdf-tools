import { describe, expect, it } from 'vitest'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream } from 'pdf-lib'
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openDocument } from '../engines/pdfjs'
import { CancelledError } from '../jobs/orchestrator'
import { initialLayerVisibility, inspectPdfLayers, layerPreviewConfiguration, savePdfLayerVisibility } from '../tools/pdfLayerVisibility'
import { indirectLayerStreamFixture, makeLayerFixture, type LayerFixtureKind } from '../../e2e/helpers/layerFixtures'

const signal = () => new AbortController().signal
async function inspect(bytes: Uint8Array) {
  const native = await openDocument(bytes, { strict: true })
  try { return await inspectPdfLayers(bytes, native as unknown as PDFDocumentProxy, signal()) }
  finally { await native.destroy() }
}
const opts = ['flat','off-base','indirect'] as const
const N = PDFName.of

describe('Flat optional content visibility', () => {
  it.each(opts)('lists and edits supported flat configuration (%s), preserves content and verifies defaults independently', async kind => {
    const bytes = await makeLayerFixture(kind), before = bytes.slice()
    const result = await inspect(bytes)
    expect(result.layers.map(({name,visible}) => [name,visible])).toEqual([['Red plan', true], ['Blauer Entwurf', false]])
    const settings = { [result.layers[0].id]: false, [result.layers[1].id]: true }
    const out = await savePdfLayerVisibility({ bytes, displayName:'layer-test.pdf' }, settings, signal())
    expect(out).toMatchObject({name:'layer-test-layer-visibility.pdf', verified:true, expectedPages:2})
    expect(bytes).toEqual(before)
    const original = await PDFDocument.load(bytes,{updateMetadata:false}), saved = await PDFDocument.load(out.bytes,{updateMetadata:false})
    const defaults = saved.catalog.lookup(N('OCProperties'),PDFDict).lookup(N('D'),PDFDict)
    expect(defaults.get(N('BaseState'))).toBe(N('ON'))
    const refs = saved.catalog.lookup(N('OCProperties'),PDFDict).lookup(N('OCGs'),PDFArray).asArray()
    expect(defaults.lookup(N('ON'),PDFArray).asArray()).toEqual([refs[1]])
    expect(defaults.lookup(N('OFF'),PDFArray).asArray()).toEqual([refs[0]])
    for (let i=0;i<2;i++) {
      expect(saved.getPage(i).node.lookup(N('Contents'),PDFStream).getContents()).toEqual(original.getPage(i).node.lookup(N('Contents'),PDFStream).getContents())
      expect(saved.getPage(i).getSize()).toEqual(original.getPage(i).getSize())
    }
    const reopened = await openDocument(out.bytes,{strict:true})
    try {
      const native = reopened as unknown as PDFDocumentProxy
      const cfg = await native.getOptionalContentConfig({intent:'display'})
      expect(result.layers.map(l => cfg.getGroup(l.id)?.visible)).toEqual([false,true])
      const page = await reopened.getPage(1), content = await page.getTextContent()
      expect(content.items.map(item => item.str).join(' ')).toContain('RED-PRIVATE-LAYER')
      expect(content.items.map(item => item.str).join(' ')).toContain('BLUE-LAYER')
      page.cleanup()
    } finally { await reopened.destroy() }
  })
  it('preview uses a fresh config and does not change original visibility', async()=> {
    const bytes = await makeLayerFixture(), reopened = await openDocument(bytes)
    try {
      const native = reopened as unknown as PDFDocumentProxy
      const { layers } = await inspectPdfLayers(bytes,native,signal())
      const changed = await layerPreviewConfiguration(native,layers,{[layers[0].id]:false,[layers[1].id]:true},signal())
      expect(layers.map(l => changed.getGroup(l.id)?.visible)).toEqual([false,true])
      const original = await native.getOptionalContentConfig({intent:'display'})
      expect(layers.map(l=>original.getGroup(l.id)?.visible)).toEqual([true,false])
    } finally { await reopened.destroy() }
  })
  it.each(['nested-order','nested-mark','usage','radio','locked','alternate','membership','action','signature','unflagged-signature','dangling','conflict','object-layer'] as LayerFixtureKind[])('refuses unsupported %s without allowing a visibility output', async kind => {
    const bytes = await makeLayerFixture(kind)
    await expect(inspect(bytes)).rejects.toBeDefined()
    await expect(savePdfLayerVisibility({bytes,displayName:'unsupported.pdf'}, {},signal())).rejects.toBeDefined()
  })
  it('reports no layers for an ordinary PDF, rejects no-op and unknown/partial selections', async()=> {
    const plain = await PDFDocument.create(); plain.addPage()
    expect((await inspect(await plain.save())).layers).toEqual([])
    const bytes=await makeLayerFixture(), {layers}=await inspect(bytes)
    for (const visibility of [initialLayerVisibility(layers),{[layers[0].id]:false},{...initialLayerVisibility(layers),unknown:false}]) {
      await expect(savePdfLayerVisibility({bytes,displayName:'no-op.pdf'},visibility,signal())).rejects.toBeDefined()
    }
  })
  it('rejects a valid layered indirect stream Length when pdf-lib truncates at an endstream comment', async()=> {
    const bytes=indirectLayerStreamFixture(), native=await openDocument(bytes,{strict:true})
    try {
      const page=await native.getPage(1), content=await page.getTextContent()
      expect(content.items.map(item=>item.str).filter(Boolean)).toEqual(['First','Second'])
      page.cleanup()
      await expect(inspectPdfLayers(bytes,native as unknown as PDFDocumentProxy,signal())).rejects.toMatchObject({code:'E-CONFIG-01'})
      await expect(savePdfLayerVisibility({bytes,displayName:'indirect-stream.pdf'},{'7R':false},signal())).rejects.toMatchObject({code:'E-CONFIG-01'})
    } finally {await native.destroy()}
  })
  it('cancels before parsing or producing an output', async()=> {
    const bytes=await makeLayerFixture(), native=await openDocument(bytes), controller=new AbortController(); controller.abort()
    try {
      await expect(inspectPdfLayers(bytes,native as unknown as PDFDocumentProxy,controller.signal)).rejects.toBeInstanceOf(CancelledError)
      await expect(savePdfLayerVisibility({bytes,displayName:'cancel.pdf'}, {},controller.signal)).rejects.toBeInstanceOf(CancelledError)
    } finally { await native.destroy() }
  })
})
