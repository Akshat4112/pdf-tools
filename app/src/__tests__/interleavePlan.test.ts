import { describe, expect, it } from 'vitest'
import { planInterleave } from '../tools/interleavePlan'

describe('front/back scan order', () => {
  const format = (plan: ReturnType<typeof planInterleave>) => plan.map(p => `${p.stack === 0 ? 'F' : 'B'}${p.page}${p.unmatched ? '*' : ''}`)
  it('alternates equally sized stacks, optionally reversing the back stack first', () => {
    expect(format(planInterleave([3, 3], false))).toEqual(['F1', 'B1', 'F2', 'B2', 'F3', 'B3'])
    expect(format(planInterleave([3, 3], true))).toEqual(['F1', 'B3', 'F2', 'B2', 'F3', 'B1'])
  })
  it('retains the trailing pages from either bigger stack after all complete pairs', () => {
    expect(format(planInterleave([1, 3], true))).toEqual(['F1', 'B3', 'B2*', 'B1*'])
    expect(format(planInterleave([3, 1], false))).toEqual(['F1', 'B1', 'F2*', 'F3*'])
  })
  it('refuses empty, invalid or over-limit combinations without allocating a plan', () => {
    expect(() => planInterleave([0, 3], false)).toThrow('at least one page')
    expect(() => planInterleave([1.5, 3], false)).toThrow('at least one page')
    expect(() => planInterleave([299, 2], true)).toThrow('301 pages')
    expect(planInterleave([299, 1], true)).toHaveLength(300)
  })
})

it('writes and reopens the reversed uneven output in physical order without modifying either input', async () => {
  const { PDFDocument, degrees } = await import('pdf-lib')
  const { startMerge } = await import('../tools/mergeFlow')
  const { openDocument, extractPageText } = await import('../engines/pdfjs')
  async function stack(widths: number[]) {
    const pdf = await PDFDocument.create()
    for (const width of widths) {
      const page = pdf.addPage([width, width + 210])
      page.setCropBox(10, 15, width - 25, width + 150)
      page.setRotation(degrees(width % 2 ? 90 : 0))
      page.drawText(`SYNTHETIC-${width}`, { x: 25, y: 82, size: 12 })
    }
    return await pdf.save()
  }
  const bytes = [await stack([211, 212]), await stack([231, 232, 233])]
  const originals = bytes.map(file => file.slice())
  const files = bytes.map((data, i) => ({ displayName: `original-${i}.pdf`, bytes: data }))
  const job = startMerge({ files, interleave: { previewCounts: [2, 3], reverseBacks: true } })
  await job.completion
  expect(job.error).toBeUndefined()
  expect(job.result?.name).toBe('original-0-interleaved.pdf')
  expect(bytes).toEqual(originals)
  const reopened = await openDocument(job.result!.bytes, { strict: true })
  try {
    expect(reopened.numPages).toBe(5)
    for (const [i, width] of [211, 233, 212, 232, 231].entries()) {
      const p = await reopened.getPage(i + 1)
      try {
        expect(p.rotate).toBe(width % 2 ? 90 : 0)
        expect(p.getViewport({ scale: 1, rotation: 0 })).toMatchObject({ width: width - 25, height: width + 150 })
      } finally { p.cleanup() }
      expect(await extractPageText(reopened, i + 1)).toBe(`SYNTHETIC-${width}`)
    }
  } finally { await reopened.destroy() }
}, 15_000)
