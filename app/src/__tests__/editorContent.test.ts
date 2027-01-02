import { describe, expect, it } from 'vitest'
import { PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib'
import { openDocument } from '../engines/pdfjs'
import { editorContentFrame, layoutEditorImage, layoutEditorText, paintEditorContent, prepareEditorContent, type EditorContentObject } from '../editor/content'
import type { PageGeometry } from '../editor/geometry'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAHUlEQVR4nGO8w8Dwn4GBgUGF4U4jAwMDAxMDGgAAXQIDYGFZJYIAAAAASUVORK5CYII='), c => c.charCodeAt(0))
const text = { kind: 'text', id: 'label', pageNumber: 1, opacity: 1, rect: {x: 40,y: 60,width: 240,height: 100}, text: 'René — Düsseldorf\nAnnual report', fontSize: 24, color: '#143a7c' } satisfies EditorContentObject
const image = { kind:'image', id:'photo', pageNumber:1, opacity:1, rect:{x:120,y:220,width:128,height:100}, assetId:'asset' } satisfies EditorContentObject
const geometry = { view: [30, 50, 210, 290], rotation: 90, userUnit: 2 } satisfies PageGeometry
const dummy = { widthOfTextAtSize: (s: string) => s.length * 5, heightAtSize: (_size: number, options?: {descender?: boolean}) => options?.descender ? 10 : 8 }

describe('editor content', () => {
  it('preserves explicit line breaks, wraps at words, and refuses overflow or unsupported characters', () => {
    expect(layoutEditorText(dummy, 'two words\nß', 10, 25, 50)).toEqual([
      {text:'two',x:0,baseline:42}, {text:'words',x:0,baseline:30}, {text:'ß',x:0,baseline:18},
    ])
    expect(layoutEditorText(dummy, 'toolong', 10, 20, 50).map(l => l.text)).toEqual(['tool','ong'])
    expect(() => layoutEditorText(dummy, 'a\nb',10,20,20)).toThrow('does not fit')
    expect(() => layoutEditorText(dummy, '✓',10,40,40)).toThrow('not supported')
  })

  it('places contain-fit images and EXIF quarter turns in the correct local axes', () => {
    const meta = {kind:'png',width:4,height:2,orientation:1} as const
    expect(layoutEditorImage(meta,128,100)).toEqual([128,0,0,64,0,18])
    const turned = layoutEditorImage({...meta,orientation:6},128,100)
    expect(turned.map(n => n === 0 ? 0 : n)).toEqual([0,-100,50,0,39,100])
    expect(editorContentFrame(geometry, image.rect)).toEqual([.5,0,0,.5,90,130])
  })

  it('keeps existing page content and exact geometry; PDF.js reads embedded text and the modified file', async () => {
    const source = await PDFDocument.create()
    const sourcePage = source.addPage([300,340])
    sourcePage.setCropBox(30,50,180,240)
    sourcePage.setRotation(degrees(90))
    sourcePage.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
    sourcePage.drawText('Untouched content', {x:50,y:80,size:12})
    source.addPage([320,420]).drawText('Second page intact', {x:20,y:200,size:14})
    const bytes = await source.save()
    const snapshot = bytes.slice()
    const doc = await PDFDocument.load(bytes,{updateMetadata:false})
    const bold = { ...text, id: 'bold', fontFace: 'bold', text: 'Bold café über', rect: { x: 40, y: 170, width: 240, height: 45 } } satisfies EditorContentObject
    const prepared = await prepareEditorContent(doc,[text,bold,image],[{id:'asset',bytes:png}])
    const page = doc.getPage(0)
    paintEditorContent(page,geometry,text,prepared)
    paintEditorContent(page,geometry,bold,prepared)
    paintEditorContent(page,geometry,image,prepared)
    const result = await doc.save({updateFieldAppearances:false})
    const parsed = await openDocument(result,{strict:true,quiet:true})
    try {
      expect(parsed.numPages).toBe(2)
      const first = await parsed.getPage(1)
      const extracted = (await first.getTextContent()).items.map(x=>x.str).join(' ')
      expect(extracted).toContain('Untouched content')
      expect(extracted).toContain(text.text.split('\n')[0])
      expect(extracted).toContain(text.text.split('\n')[1])
      expect(extracted).toContain('Bold café über')
      const untouched = (await (await parsed.getPage(2)).getTextContent()).items.map(x=>x.str).join(' ')
      expect(untouched).toContain('Second page intact')
      const reopened = await PDFDocument.load(result)
      expect(reopened.getPage(0).getCropBox()).toEqual(sourcePage.getCropBox())
      expect(reopened.getPage(0).getRotation().angle).toBe(90)
      expect(reopened.getPage(0).node.lookup(PDFName.of('UserUnit'), PDFNumber).asNumber()).toBe(2)
      expect(bytes).toEqual(snapshot)
    } finally { await parsed.destroy() }
    const proof = process.env.PDF_EDITOR_CONTENT_PROOF_DIR
    if (proof) {
      await writeFile(join(proof,'synthetic-source.pdf'),bytes)
      await writeFile(join(proof,'synthetic-content.pdf'),result)
    }
  })

  it('rejects unknown images, invalid output targets, and ambiguous duplicate objects before painting', async () => {
    const doc = await PDFDocument.create()
    const first = doc.addPage([300,300])
    const second = doc.addPage([300,300])
    await expect(prepareEditorContent(doc,[image],[])).rejects.toThrow('removed')
    await expect(prepareEditorContent(doc,[text,text],[])).rejects.toThrow('duplicate')
    await expect(prepareEditorContent(doc,[{ ...text, fontFace: 'system-font' as never }],[])).rejects.toThrow('supported editor font face')
    await expect(prepareEditorContent(doc,[{ ...text, fontFace: 'bold', text: '✓' }],[])).rejects.toThrow('not supported')
    const prepared = await prepareEditorContent(doc,[text],[])
    expect(() => paintEditorContent(second,geometry,text,prepared)).toThrow('not prepared')
    expect(() => paintEditorContent(first,{...geometry, view:[0,0,100,100]},text,prepared)).toThrow('outside')
    doc.catalog.set(PDFName.of('Perms'),doc.context.obj({}))
    await expect(prepareEditorContent(doc,[text],[])).rejects.toThrow('unsigned')
  })
})
