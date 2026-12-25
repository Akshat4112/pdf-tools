import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PDFDocument, PDFName } from 'pdf-lib'
import { expect, test } from 'vitest'
import { makeTextPdf, readBoundedUtf8, TEXT_PDF_LIMITS } from '../../prototypes/textPdf'

const utf8 = (text: string) => new TextEncoder().encode(text)

test('bounded strict UTF-8 accepts BOM, CRLF and tabs without repairing invalid bytes', () => {
  expect(readBoundedUtf8(utf8('\ufeffGrüße\r\nCafé\rPrice\t€'))).toBe('Grüße\nCafé\nPrice    €')
  expect(() => readBoundedUtf8(Uint8Array.of(0xc3, 0x28))).toThrow(/not valid UTF-8/)
  expect(() => readBoundedUtf8(utf8('text\u0000'))).toThrow(/control characters/)
  expect(() => readBoundedUtf8(utf8(' \n'))).toThrow(/readable content/)
  expect(() => readBoundedUtf8(new Uint8Array(TEXT_PDF_LIMITS.bytes + 1))).toThrow(/256 KiB/)
  expect(() => readBoundedUtf8(utf8('x\t'.repeat(20_001)))).toThrow(/100,000/)
})

test('unsupported characters in content and headings are refused by name, never silently replaced', async () => {
  await expect(makeTextPdf(utf8('ok 😀'))).rejects.toMatchObject({ code: 'glyph', message: expect.stringContaining('U+1F600') })
  await expect(makeTextPdf(utf8('ok'), { heading: 'Ł' })).rejects.toMatchObject({ code: 'glyph', message: expect.stringContaining('U+0141') })
  await expect(makeTextPdf(utf8('Cafe\u0301'))).rejects.toMatchObject({ code: 'glyph', message: expect.stringContaining('U+0301') })
  for (const [source, codepoint] of [['हिन्दी','U+0939'],['العربية','U+0627'],['漢字','U+6F22'],['x\u202ey','U+202E']]) {
    await expect(makeTextPdf(utf8(source))).rejects.toMatchObject({ code: 'glyph', message: expect.stringContaining(codepoint) })
  }
  await expect(makeTextPdf(utf8('ok'), { heading: 'heading\nline' })).rejects.toMatchObject({ code: 'input' })
})

test('embedded project font and mapped text export on both page sizes; long lines and 96 rows paginate', async () => {
  const heading = 'Résumé – Gespräch'
  const longWord = 'ABCDEFGH12345678'.repeat(64)
  const multi = ['Office café € — Grüße', longWord, '', ...Array.from({ length: 96 }, (_, i) =>
    `Row ${String(i + 1).padStart(3, '0')}: The quick brown fox. Café fixture.`,
  )].join('\r\n')
  for (const paper of ['a4', 'letter'] as const) {
    const data = await makeTextPdf(utf8('\ufeff' + multi), { paper, heading })
    const pdf = await PDFDocument.load(data.bytes)
    expect(pdf.getPageCount()).toBe(data.pageCount)
    expect(data.pageCount).toBeGreaterThan(2)
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(paper === 'a4' ? 595.28 : 612, 2)
    expect(pdf.getPage(0).getHeight()).toBeCloseTo(paper === 'a4' ? 841.89 : 792, 2)
    const keys = pdf.context.enumerateIndirectObjects().map(([, value]) => value.toString())
    expect(keys.some(x => x.includes(PDFName.of('FontFile2').toString()))).toBe(true)
    expect(keys.some(x => x.includes(PDFName.of('ToUnicode').toString()))).toBe(true)
    const folder = process.env.PDF_TOOLS_TEXT_PROOF_DIR
    if (folder) {
      await mkdir(folder, { recursive: true })
      await writeFile(path.join(folder, `${paper}.pdf`), data.bytes)
    }
  }
})

test('page ceiling refuses excessive blank lines instead of returning a partial PDF', async () => {
  await expect(makeTextPdf(utf8('A' + '\n'.repeat(8_000)))).rejects.toMatchObject({ code: 'limit', message: expect.stringContaining('120 pages') })
})

test('intended per-page text records preserve heading and original non-whitespace content', async () => {
  const source = 'Grüße\n' + 'LongABC0123456789'.repeat(60) + '\n' + 'Audit row\n'.repeat(100)
  const data = await makeTextPdf(utf8(source), { heading: 'Résumé' })
  expect(data.expectedPageText).toHaveLength(data.pageCount)
  expect(data.expectedPageText.join('').replace(/\s/gu, '')).toEqual(('Résumé' + source).replace(/\s/gu, ''))
})
