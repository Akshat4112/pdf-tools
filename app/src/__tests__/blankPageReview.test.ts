import { describe, expect, it } from 'vitest'
import { PDFDocument, PDFName, PDFRef } from 'pdf-lib'
import { openDocument, type PdfjsDocument } from '../engines/pdfjs'
import { findBlankPageCandidates } from '../tools/blankPageReview'
import { EMPTY_ORGANIZE, organizeReducer } from '../tools/organizePlan'
import { startOrganize } from '../tools/organizeFlow'
import { CancelledError } from '../jobs/orchestrator'
import { BLANK_CANDIDATES, EXPECTED_RETAINED, makeBlankReviewFixture, sourceWidth } from '../../e2e/helpers/blankPageFixtures'

const signal = () => new AbortController().signal

describe('Conservative blank page review', () => {
  it('suggests only structurally empty pages; retains faint text, low-contrast marks, scanned margins, translucent content, annotation-only and white scans', async () => {
    const bytes = await makeBlankReviewFixture()
    const before = bytes.slice()
    const preview = await openDocument(bytes)
    try {
      expect(await findBlankPageCandidates(bytes, preview, signal())).toEqual(BLANK_CANDIDATES)
      expect(bytes).toEqual(before)
    } finally { await preview.destroy() }
  })

  it('keeps pages with dangling content references, malformed annotations or unknown stream data', async () => {
    const pdf = await PDFDocument.create()
    pdf.addPage().node.set(PDFName.of('Contents'), PDFRef.of(999, 0))
    pdf.addPage().node.set(PDFName.of('Annots'), PDFName.of('Malformed'))
    pdf.addPage().node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.stream('  ', { PrivateExtension: 'Nonstandard' })))
    pdf.addPage()
    const bytes = await pdf.save()
    const preview = await openDocument(bytes)
    try { expect(await findBlankPageCandidates(bytes, preview, signal())).toEqual([4]) }
    finally { await preview.destroy() }
  })

  it('refuses mismatched page counts and never suggests a mismatched page reference', async () => {
    const bytes = await makeBlankReviewFixture()
    const truePreview = await openDocument(bytes)
    try {
      const mismatched: PdfjsDocument = { numPages: truePreview.numPages + 1, getPage: i => truePreview.getPage(i), destroy: () => truePreview.destroy() }
      await expect(findBlankPageCandidates(bytes, mismatched, signal())).rejects.toMatchObject({ code: 'E-PROC-01' })
      const wrongRef: PdfjsDocument = { ...mismatched, numPages: truePreview.numPages, getPage: i => truePreview.getPage(i === 2 ? 1 : i) }
      expect(await findBlankPageCandidates(bytes, wrongRef, signal())).toEqual([8, 11])
    } finally { await truePreview.destroy() }
  })

  it('cancels without returning partial suggestions', async () => {
    const bytes = await makeBlankReviewFixture()
    const doc = await openDocument(bytes)
    const controller = new AbortController()
    const interrupting: PdfjsDocument = { numPages: doc.numPages, destroy: () => doc.destroy(), getPage: async i => { controller.abort(); return doc.getPage(i) } }
    try { await expect(findBlankPageCandidates(bytes, interrupting, controller.signal)).rejects.toBeInstanceOf(CancelledError) }
    finally { await doc.destroy() }
  })

  it('keeps hidden annotations out of blank candidates and refuses unsafe annotated exports', async () => {
    const bytes=await makeBlankReviewFixture(),before=bytes.slice(),preview=await openDocument(bytes)
    let candidates:number[]
    try { candidates=await findBlankPageCandidates(bytes,preview,signal());expect(candidates).toEqual(BLANK_CANDIDATES) }
    finally {await preview.destroy()}
    const plan=organizeReducer(EMPTY_ORGANIZE,{type:'load',rotations:Array(12).fill(0)})
    const edited=organizeReducer(plan,{type:'delete',ids:candidates})
    expect(edited.pages.map(p=>p.sourcePage)).toEqual(EXPECTED_RETAINED)
    const job=startOrganize({file:{displayName:'annotated.pdf',bytes},plan:edited.pages});await job.completion
    expect(job.state).toBe('failed');expect(job.error?.code).toBe('E-INPUT-03');expect(job.result).toBeUndefined();expect(bytes).toEqual(before)
  })

  it('only explicit plan edits remove candidates; output preserves recorded page order and source bytes', async () => {
    const bytes = await makeBlankReviewFixture(false), before = bytes.slice()
    const preview = await openDocument(bytes)
    const plan = organizeReducer(EMPTY_ORGANIZE, { type: 'load', rotations: Array(12).fill(0) })
    let candidates: number[]
    try { candidates = await findBlankPageCandidates(bytes, preview, signal()) }
    finally { await preview.destroy() }
    expect(plan.pages.map(p => p.sourcePage)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1))
    const edited = organizeReducer(plan, { type: 'delete', ids: candidates })
    expect(edited.pages.map(p => p.sourcePage)).toEqual(EXPECTED_RETAINED)
    expect(organizeReducer(edited, { type: 'undo' }).pages).toEqual(plan.pages)
    const job = startOrganize({ file: { displayName: 'blank-review.pdf', bytes }, plan: edited.pages })
    await job.completion
    expect(job.state).toBe('done')
    const written = await PDFDocument.load(job.result!.bytes)
    expect(written.getPages().map(p => p.getWidth())).toEqual(EXPECTED_RETAINED.map(sourceWidth))
    const reopened = await openDocument(job.result!.bytes)
    try {
      expect(reopened.numPages).toBe(EXPECTED_RETAINED.length)
      for (let i = 1; i <= reopened.numPages; i++) {
        const page = await reopened.getPage(i)
        expect(page.getViewport({ scale: 1 }).width).toBe(sourceWidth(EXPECTED_RETAINED[i - 1]))
        page.cleanup()
      }
      const firstText = await (await reopened.getPage(1)).getTextContent()
      const faintText = await (await reopened.getPage(2)).getTextContent()
      expect(firstText.items.map(item => item.str).join(' ')).toContain('FIRST-VISIBLE')
      expect(faintText.items.map(item => item.str).join(' ')).toContain('FAINT-TEXT')
    } finally { await reopened.destroy() }
    expect(bytes).toEqual(before)
  })
})
