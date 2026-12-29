import { readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, test } from 'vitest'
import { inspectConversionSelection, resolveConversionPair } from '../../research/converter-workspace/capabilities'
import { png } from './imageFixtures'
import { QUOTAS, TOOLS } from '../registry'

const pdf = async () => {
  const document = await PDFDocument.create()
  document.addPage([72, 72])
  return { name: 'synthetic.PDF', bytes: await document.save() }
}
const image = () => ({ name: 'synthetic.PNG', bytes: png() })
const jpg = () => ({ name: 'synthetic.JPEG', bytes: new Uint8Array(
  readFileSync(new URL('../../e2e/images-engine/corners.jpg', import.meta.url))) })
const refuse = (result: unknown) => expect(result).toMatchObject({ state: 'refused', choices: [] })

describe('unmounted converter capability contract', () => {
  test('matches the five explicit current public tool contracts only', async () => {
    const source = await pdf()
    const result = inspectConversionSelection([source])
    expect(result).toMatchObject({ state: 'preflight-only', input: 'pdf', processing: 'local-only',
      fileCount: 1, byteCount: source.bytes.byteLength })
    if (result.state !== 'preflight-only') throw Error()
    expect(result.choices.map(c => c.id)).toEqual(['page-jpg', 'page-png', 'text-layer', 'original-jpeg'])
    expect(result.choices.map(c => c.delivery)).toEqual([
      'jpeg-images-and-zip','png-images-and-zip','txt-or-no-text','jpeg-zip-or-no-images'])
    for (const choice of result.choices) {
      expect(TOOLS.some(tool => tool.id === choice.tool && tool.implemented && tool.outputKind === choice.output)).toBe(true)
      expect(resolveConversionPair([source],choice.id)).toMatchObject({ state: 'preflight-only',
        requires: 'strict-engine-validation-and-output-readback', selected: choice })
    }
    expect(JSON.stringify(result)).not.toContain('synthetic.PDF')
    expect(Object.isFrozen(result.choices)).toBe(true)
  })

  test('JPG and PNG images may mix; PDF is the only proposed image output', () => {
    const files = [jpg(),image()]
    for (const group of [[files[0]],[files[1]],files]) {
      const result = inspectConversionSelection(group)
      expect(result).toMatchObject({ state: 'preflight-only', input: 'images',
        fileCount: group.length, choices: [{ id: 'image-pdf', tool: 'images-to-pdf', output: 'pdf' }] })
      expect(resolveConversionPair(group,'image-pdf')).toMatchObject({ state: 'preflight-only' })
      refuse(resolveConversionPair(group,'page-jpg'))
    }
  })

  test('does not offer gated conversions, arbitrary output, aliases or generic archive output', async () => {
    const source = await pdf()
    for (const output of ['pdf','zip','docx','xlsx','pptx','md','html','ocr','page-JPG','__proto__']) {
      expect(resolveConversionPair([source],output)).toMatchObject({ state: 'refused',reason:'unsupported-pair' })
    }
    for (const name of ['file.txt','file.csv','file.docx','file.xlsx','file.pptx','file.rtf','file.odt',
      'file.ods','file.odp','file.epub','file.zip','file.md','file.html','file.eml','file.webp','file.hwp','file.pages']) {
      expect(inspectConversionSelection([{ name,bytes: source.bytes }])).toMatchObject({
        state:'refused',reason:'unsupported-input' })
    }
  })

  test('refuses mismatched signatures, empty/damaged files, mixed and multiple PDFs', async () => {
    const source = await pdf()
    for (const files of [[{ ...source,name:'fake.jpg' }],[{ ...image(),name:'fake.pdf' }],
      [{ ...image(),name:'fake.jpg' }],[{ ...source,bytes:new Uint8Array() }],
      [{ ...image(),bytes:image().bytes.slice(0,20) }], [source,image()], [source,source],
      [{ name:'protected.pdf',bytes:new TextEncoder().encode('%PDF-1.7\n/Encrypt') }], []]) {
      refuse(inspectConversionSelection(files))
    }
  })

  test('refuses exceeding aggregate count or bytes, and never caches the prior selection', async () => {
    expect(inspectConversionSelection(Array(QUOTAS.maxPages+1).fill(image()))).toMatchObject({ reason:'bounds' })
    // Byte budget is checked before invoking the engine; synthetic zeroes only.
    expect(inspectConversionSelection([{ name:'large.pdf', bytes:new Uint8Array(QUOTAS.maxInputBytes+1) }])).toMatchObject({ reason:'bounds' })
    const source=await pdf()
    expect(resolveConversionPair([source],'page-png')).toMatchObject({ state:'preflight-only' })
    source.bytes.fill(0)
    refuse(resolveConversionPair([source],'page-png'))
  })
})
