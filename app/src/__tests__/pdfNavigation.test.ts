import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts, degrees } from 'pdf-lib'
import { editPdfNavigation, inspectPdfNavigation } from '../engines/pdfNavigation'
import type { NavigationTarget } from '../engines/pdfNavigation'

const N = PDFName.of
const pageTarget = (page: number): NavigationTarget => ({ kind: 'page', page, view: 'Fit', args: [] })
const web = (url: string): NavigationTarget => ({ kind: 'url', url })
async function fixture() {
  const d = await PDFDocument.create()
  const font = await d.embedFont(StandardFonts.Helvetica)
  const pg = [d.addPage([300, 410]), d.addPage([500, 300]), d.addPage([280, 330])]
  pg[1].setRotation(degrees(90)); pg[1].setCropBox(10, 20, 440, 260)
  pg.forEach((p, i) => p.drawText(`Probe page ${i+1}`, { x: 30, y: 80, font, size: 12 }))
  d.setTitle('Unchanged synthetic navigation fixture')
  const root = d.context.obj({ Type: 'Outlines', Count: 1 }), rootRef = d.context.register(root)
  const parent = d.context.obj({ Title: PDFHexString.fromText('Kapitel: Über'), Count: -1, Parent: rootRef, Dest: [pg[0].ref, N('Fit')], F: 2, C: [1, 0, 0] })
  const pr = d.context.register(parent)
  const child = d.context.obj({ Title: PDFString.of('Nested bookmark'), Parent: pr, A: { S: 'GoTo', D: [pg[1].ref, N('XYZ'), 10, 200, null] } })
  const cr = d.context.register(child)
  root.set(N('First'), pr); root.set(N('Last'), pr); parent.set(N('First'), cr); parent.set(N('Last'), cr)
  d.catalog.set(N('Outlines'), rootRef)
  const link = d.context.obj({ Type: 'Annot', Subtype: 'Link', P: pg[0].ref, Rect: [10, 20, 100, 50], Dest: [pg[2].ref, N('FitH'), 200], Border: [0, 0, 1] })
  const text = d.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [110, 110, 120, 120], Contents: PDFString.of('Unrelated note') })
  pg[0].node.set(N('Annots'), d.context.obj([d.context.register(link), d.context.register(text)]))
  return { d, pg, root, parent, child, link }
}

describe('PDF navigation', () => {
  it('reads nested outlines and explicit destinations, and independently stages edited output', async () => {
    const { d } = await fixture(), original = await d.save(), saved = original.slice()
    const source = await inspectPdfNavigation(original.subarray(0))
    expect(source).toEqual({ pageCount: 3, bookmarks: [
      { title: 'Kapitel: Über', depth: 0, target: pageTarget(1) },
      { title: 'Nested bookmark', depth: 1, target: { kind: 'page', page: 2, view: 'XYZ', args: [10, 200, null] } },
    ], links: [{ page: 1, rect: [10, 20, 100, 50], target: { kind: 'page', page: 3, view: 'FitH', args: [200] } }] })
    const rename = await editPdfNavigation(original, { kind: 'edit-bookmark', index: 0, title: 'Renamed section' })
    const added = await editPdfNavigation(rename.bytes, { kind: 'append-bookmark', title: 'Last page', target: pageTarget(3) })
    const uri = 'https://example.invalid/a(b)?q=%20#note'
    const linked = await editPdfNavigation(added.bytes, { kind: 'append-link', link: { page: 2, rect: [30, 40, 100, 90], target: web(uri) } })
    const result = await editPdfNavigation(linked.bytes, { kind: 'retarget-link', index: 0, target: pageTarget(2) })
    expect(result.navigation.bookmarks.map(x => [x.title, x.depth, x.target])).toEqual([
      ['Renamed section', 0, pageTarget(1)], ['Nested bookmark', 1, source.bookmarks[1].target], ['Last page', 0, pageTarget(3)],
    ])
    expect(result.navigation.links).toEqual([
      { page: 1, rect: [10, 20, 100, 50], target: pageTarget(2) }, { page: 2, rect: [30, 40, 100, 90], target: web(uri) },
    ])
    expect(original).toEqual(saved)
    const reread = await PDFDocument.load(result.bytes, { updateMetadata: false })
    expect(reread.getTitle()).toBe('Unchanged synthetic navigation fixture')
    const outline = reread.catalog.lookup(N('Outlines'), PDFDict)
    const first = outline.lookup(N('First'), PDFDict)
    expect(first.get(N('F'))?.toString()).toBe('2')
    expect(first.get(N('Count'))?.toString()).toBe('-1')
    expect(outline.get(N('Count'))?.toString()).toBe('2')
    expect(reread.getPage(0).node.lookup(N('Annots'), PDFArray).lookup(1, PDFDict).get(N('Contents'))?.toString()).toBe('(Unrelated note)')
    const out = process.env.PDF_NAVIGATION_EVIDENCE
    if (out) {
      mkdirSync(out, { recursive: true })
      writeFileSync(join(out, 'source.pdf'), original)
      writeFileSync(join(out, 'edited.pdf'), result.bytes)
    }
  })
  it('can add the first bookmark and first document link, including a nonzero-offset source', async () => {
    const d = await PDFDocument.create(); d.addPage()
    const original = await d.save()
    const offset = new Uint8Array(original.length + 16); offset.set(original, 8)
    const base = await editPdfNavigation(offset.subarray(8, 8 + original.length), { kind: 'append-bookmark', title: 'Start', target: pageTarget(1) })
    const result = await editPdfNavigation(base.bytes, { kind: 'append-link', link: { page: 1, rect: [1, 1, 30, 30], target: pageTarget(1) } })
    expect(result.navigation).toEqual({ pageCount: 1, bookmarks: [{ title: 'Start', depth: 0, target: pageTarget(1) }],
      links: [{ page: 1, rect: [1, 1, 30, 30], target: pageTarget(1) }] })
  })
  it.each(['ftp://example.invalid', '//example.invalid', 'https:///example.invalid', 'https://user:pw@example.invalid/',
    'https://example.invalid/%0a', 'https://example.invalid/\nnext', 'https://example.invalid\\path', 'data:text/plain,hello',
  ])('refuses unsupported or ambiguous URL %j', async url => {
    const { d } = await fixture()
    await expect(editPdfNavigation(await d.save(), { kind: 'retarget-link', index: 0, target: web(url) }))
      .rejects.toMatchObject({ code: 'E-CONFIG-01', recovery: 'fix-field' })
  })
  it('refuses an unsafe pre-existing action without rewriting it', async () => {
    const { d, link } = await fixture()
    link.delete(N('Dest')); link.set(N('A'), d.context.obj({ S: 'Launch' }))
    const source = await d.save()
    await expect(inspectPdfNavigation(source)).rejects.toMatchObject({ recovery: 'retry-file' })
    await expect(editPdfNavigation(source, { kind: 'append-bookmark', title: 'Safe', target: pageTarget(1) }))
      .rejects.toMatchObject({ recovery: 'retry-file' })
  })
  it('refuses named or broken destinations, cycles, action chains, and aliased link arrays', async () => {
    const mutate = [
      ({ pg, link }: Awaited<ReturnType<typeof fixture>>) => { link.set(N('Dest'), N('NamedOnly')); return pg },
      ({ d, link }: Awaited<ReturnType<typeof fixture>>) => { link.set(N('Dest'), d.context.obj([d.context.nextRef(), N('Fit')])) },
      ({ root, parent }: Awaited<ReturnType<typeof fixture>>) => { parent.set(N('Next'), root.get(N('First'))!) },
      ({ d, child }: Awaited<ReturnType<typeof fixture>>) => { child.lookup(N('A'), PDFDict).set(N('Next'), d.context.obj({ S: 'Launch' })) },
      ({ pg }: Awaited<ReturnType<typeof fixture>>) => { pg[2].node.set(N('Annots'), pg[0].node.get(N('Annots'))!) },
    ]
    for (const change of mutate) {
      const o = await fixture(); change(o)
      await expect(inspectPdfNavigation(await o.d.save())).rejects.toMatchObject({ recovery: 'retry-file' })
    }
  })
  it('rejects certifying dictionaries, invalid pages and cropped-out rectangles', async () => {
    const { d } = await fixture(), original = await d.save()
    for (const target of [pageTarget(4), pageTarget(0)]) {
      await expect(editPdfNavigation(original, { kind: 'retarget-link', index: 0, target })).rejects.toMatchObject({ recovery: 'fix-field' })
    }
    await expect(editPdfNavigation(original, { kind: 'append-link', link: { page: 2, rect: [0, 0, 100, 100], target: pageTarget(3) } }))
      .rejects.toMatchObject({ recovery: 'fix-field' })
    d.catalog.set(N('Perms'), d.context.obj({}))
    await expect(editPdfNavigation(await d.save(), { kind: 'append-bookmark', title: 'Start', target: pageTarget(1) }))
      .rejects.toMatchObject({ recovery: 'retry-file' })
  })
  it('refuses signatures inside direct form dictionaries and document launch actions', async () => {
    for (const [key, object] of [
      ['AcroForm', { Fields: [{ FT: 'Sig' }] }],
      ['OpenAction', { S: 'Launch' }],
    ] as const) {
      const { d } = await fixture()
      if (key === 'AcroForm') d.catalog.set(N(key), d.context.obj({ Fields: [{ FT: 'Sig' }] }))
      else d.catalog.set(N(key), d.context.obj({ ...object }))
      await expect(editPdfNavigation(await d.save({ updateFieldAppearances: false }), { kind: 'append-bookmark', title: 'Start', target: pageTarget(1) }))
        .rejects.toMatchObject({ recovery: 'retry-file' })
    }
  })

})
