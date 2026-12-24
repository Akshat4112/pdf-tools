import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PDFDocument, PDFName } from 'pdf-lib'
import { expect, test } from 'vitest'
import { makeCsvPdf, parseBoundedCsv, CSV_PDF_LIMITS } from '../../prototypes/csvPdf'

const utf8 = (text: string) => new TextEncoder().encode(text)

test('strict BOM/CRLF, quoted delimiters and quotes, and a trailing empty field', () => {
  expect(parseBoundedCsv(utf8('\ufeffA,B,C\r\n"one, two","a ""quote""\r\nnext",\r\n'))).toEqual([
    ['A', 'B', 'C'], ['one, two', 'a "quote"\nnext', ''],
  ])
  expect(parseBoundedCsv(utf8('A;B\nfoo;"bar;baz"'), ';')).toEqual([['A', 'B'], ['foo', 'bar;baz']])
  expect(parseBoundedCsv(utf8('A\tB\nfoo\t"bar\tbaz"'), '\t')).toEqual([['A', 'B'], ['foo', 'bar\tbaz']])
  expect(parseBoundedCsv(utf8('Label,Amount\n"=SUM(1,2)",-40\n+4,@SUM(7)'))).toEqual([
    ['Label', 'Amount'], ['=SUM(1,2)', '-40'], ['+4', '@SUM(7)'],
  ])
})

test.each(['A,B\n"unfinished,2', 'A,B\nx"y,2', 'A,B\n"x" y,2'])('refuses malformed quoting: %s', csv => {
  expect(() => parseBoundedCsv(utf8(csv))).toThrow(/quoting in record 2/)
})

test('refuses malformed widths, control bytes, invalid UTF-8 and size/cell limits', () => {
  expect(() => parseBoundedCsv(utf8('A,B\n1\n'))).toThrow(/Record 2/)
  expect(() => parseBoundedCsv(utf8('A;B\n1;2;3'), ';')).toThrow(/Record 2/)
  expect(() => parseBoundedCsv(utf8('x\u0000y'))).toThrow(/control/)
  expect(() => parseBoundedCsv(Uint8Array.of(0xc3, 0x28))).toThrow(/UTF-8/)
  expect(() => parseBoundedCsv(new Uint8Array(CSV_PDF_LIMITS.bytes + 1))).toThrow(/256 KiB/)
  expect(() => parseBoundedCsv(utf8('A\n' + 'x'.repeat(4001)))).toThrow(/4,000/)
  expect(() => parseBoundedCsv(utf8('A\n' + 'x\n'.repeat(1001)))).toThrow(/1,000/)
  expect(() => parseBoundedCsv(utf8('A,'.repeat(12) + 'A\n1'))).toThrow(/12 columns/)
})

test('font refusal identifies a cell without exposing the underlying value', async () => {
  await expect(makeCsvPdf(utf8('A,B\n1,private 😀'))).rejects.toMatchObject({ code: 'glyph', message: 'Record 2, column 2: cannot preserve U+1F600.' })
})

test('exports landscape and portrait across pages with literal values and repeated header', async () => {
  const source = ['Label,Notes,Value', 'F1,"=SUM(1,2)",-40', 'F2,"first line\nsecond line",@SUM(7)', 'LONG,' + 'W'.repeat(3000) + ',999',
    ...Array.from({ length: 76 }, (_, i) => `Row ${String(i + 1).padStart(3, '0')},Café fixture,${i + 100}`)].join('\r\n')
  for (const orientation of ['portrait', 'landscape'] as const) {
    const result = await makeCsvPdf(utf8('\ufeff' + source), { orientation })
    const pdf = await PDFDocument.load(result.bytes)
    expect(pdf.getPageCount()).toBe(result.pageCount)
    expect(result.pageCount).toBeGreaterThan(2)
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(orientation === 'portrait' ? 595.28 : 841.89, 2)
    expect(pdf.getPage(0).getHeight()).toBeCloseTo(orientation === 'portrait' ? 841.89 : 595.28, 2)
    expect(pdf.catalog.get(PDFName.of('OpenAction'))).toBeUndefined()
    const out = process.env.PDF_TOOLS_CSV_PROOF_DIR
    if (out) {
      await mkdir(out, { recursive: true })
      await writeFile(path.join(out, orientation + '.pdf'), result.bytes)
    }
  }
})

test('does not silently drop a header or return a partial over-page-limit result', async () => {
  await expect(makeCsvPdf(utf8('"'+ '\n'.repeat(300) + 'Header"\nfoo'))).rejects.toThrow(/header leaves no space/)
  await expect(makeCsvPdf(utf8('A\n' + ('"' + '\n'.repeat(70) + 'foo"\n').repeat(120)))).rejects.toThrow(/120 PDF pages/)
})

test('intended per-page cell text sequence includes each repeated header and split row fragment', async () => {
  const source = 'Label,Notes,Value\nF1,"=SUM(1,2)",-40\nLONG,'+'W'.repeat(3000)+',999'
  const result = await makeCsvPdf(utf8(source), { orientation: 'landscape' })
  expect(result.expectedPageText).toHaveLength(result.pageCount)
  for (const page of result.expectedPageText) expect(page.startsWith('Label\nNotes\nValue\n')).toBe(true)
  const body = result.expectedPageText.map(page => page.slice('Label\nNotes\nValue\n'.length)).join('').replace(/\s/gu, '')
  expect(body.startsWith('F1=SUM(1,2)-40LONG')).toBe(true)
  expect(body.replace(/W/gu,'')).toEqual('F1=SUM(1,2)-40LONG999')
  expect(body.match(/W/gu)).toHaveLength(3000)
})
