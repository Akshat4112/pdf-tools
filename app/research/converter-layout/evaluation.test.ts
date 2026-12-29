import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test, expect } from 'vitest'
import { makeTextPdf } from '../../prototypes/textPdf'
import { makeCsvPdf, parseBoundedCsv } from '../../prototypes/csvPdf'
import { wrapMeasuredLine } from '../../prototypes/textLayout'

const reader = fileURLToPath(new URL('./verify.py', import.meta.url))
const utf8 = (text: string) => new TextEncoder().encode(text)
const quote = (cell: string) => '"' + cell.replaceAll('"', '""') + '"'
const readback = (input: unknown) => JSON.parse(execFileSync('python3', [reader], { input: JSON.stringify(input), encoding: 'utf8', maxBuffer: 20_000 }))

test('shared measured wrapping rejects invalid measurements and preserves every literal character', () => {
  const err = () => new Error('Invalid measurement')
  for (const width of [NaN, Infinity, -1, 0]) expect(() => [...wrapMeasuredLine('x', width, () => 1, err)]).toThrow('Invalid measurement')
  for (const advance of [NaN, Infinity, -1]) expect(() => [...wrapMeasuredLine('x', 2, () => advance, err)]).toThrow('Invalid measurement')
  for (const line of ['abc    abc', 'é à  x', '    ', 'unbrokenword']) {
    const parts = [...wrapMeasuredLine(line, 5, () => 1, err)]
    expect(parts.join('')).toBe(line)
    expect(parts.every(part => part.length <= 5)).toBe(true)
  }
  expect([...wrapMeasuredLine('', 10, () => 1, err)]).toEqual([''])
})

const header = ['ID', 'Literal', 'Spacing', 'Tail']
const records = [
  ['R01', '=2+2', 'A\tB', ''],
  ['R02', '+17', '', 'END2'],
  ['R03', '-3', '   ', 'TAIL3'],
  ['R04', '@SUM(7)', 'a "quote"', ''],
  ['R05', 'https://example.invalid', 'Café Zürich', 'LAST5'],
  ['R06', 'mailto:fixture@example.invalid', 'first\n\nlast', ''],
  ['R07', '', 'A    B', ''],
  ['R08', '', 'A B', ''],
  ['', '', '', ''],
  ...Array.from({ length: 60 }, (_, i) => [`Row ${String(i+1).padStart(3,'0')}`, i % 2 ? '' : 'Grüße', '', i % 3 ? 'x' : '']),
]
test.each(['portrait','landscape'] as const)('independent CSV cell grid/local literal text and empty row/column evidence (%s)', async orientation => {
  const rows = [header, ...records]
  const source = utf8('\ufeff' + rows.map(row => row.map(quote).join(';')).join('\r\n'))
  expect(parseBoundedCsv(source, ';')).toEqual(rows)
  const result = await makeCsvPdf(source, { delimiter:';', orientation })
  expect(result.pageCount).toBeGreaterThan(1)
  const evidence = readback({ mode:'csv', pdf:Buffer.from(result.bytes).toString('base64'), rows, orientation, pages:result.pageCount })
  expect(evidence).toMatchObject({ rows:records.length, columns:header.length, repeatedHeaders:result.pageCount, entirelyEmptyRows:1,
    preservedMultilineBlank: true, tabAdvanceRetained: true, literalDataOnly: true, inactivePdf: true })
  expect(evidence.emptyCells).toBe(records.flat().filter(cell=>!cell.trim()).length)
  console.log(JSON.stringify({mode:'csv',orientation,pages:result.pageCount,...evidence}))
})

const lines = [
  'Before blank',
  '',
  'After blank',
  'Tab A\tB',
  'Space A B',
  'Four A    B',
  'Grüße aus Köln; café façade €',
  'Literal =2+2 +17 -3 @SUM(7)',
  'https://example.invalid',
  'mailto:fixture@example.invalid',
  ...Array.from({length: 56},(_,i)=>`Marker ${String(i+1).padStart(3,'0')}`),
]
test.each(['a4','letter'] as const)('independent TXT whitespace layout and literal data evidence (%s)', async paper => {
  const heading='Synthetic Unicode fixture'
  const result=await makeTextPdf(utf8('\ufeff'+lines.join('\r\n')), {paper,heading})
  expect(result.pageCount).toBeGreaterThan(1)
  const evidence=readback({mode:'txt',pdf:Buffer.from(result.bytes).toString('base64'),lines,heading,paper,pages:result.pageCount})
  expect(evidence).toMatchObject({markers:56,blankLineRetained:true,tabAdvanceRetained:true,literalDataOnly:true,inactivePdf:true})
  console.log(JSON.stringify({mode:'txt',paper,pages:result.pageCount,...evidence}))
})
