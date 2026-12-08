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
  it('moves a whole bookmark subtree, preserving collapsed state, and deletes that branch and a single explicit link', async () => {
    const { d, parent } = await fixture(), original = await d.save()
    const another = await editPdfNavigation(original, { kind: 'append-bookmark', title: 'After', target: pageTarget(3) })
    const moved = await editPdfNavigation(another.bytes, { kind: 'move-bookmark', index: 0, direction: 'down' })
    expect(moved.navigation.bookmarks.map(x => [x.title, x.depth, x.target.kind === 'page' && x.target.page]))
      .toEqual([['After', 0, 3], ['Kapitel: Über', 0, 1], ['Nested bookmark', 1, 2]])
    const readMoved = await PDFDocument.load(moved.bytes)
    const outline = readMoved.catalog.lookup(N('Outlines'), PDFDict)
    expect(outline.get(N('Count'))?.toString()).toBe('2')
    const last = outline.lookup(N('Last'), PDFDict)
    expect(last.get(N('Count'))?.toString()).toBe(parent.get(N('Count'))?.toString())
    expect(last.lookup(N('First'), PDFDict).get(N('Title'))?.toString()).toBe('(Nested bookmark)')
    const removed = await editPdfNavigation(moved.bytes, { kind: 'remove-bookmark', index: 1 })
    expect(removed.navigation.bookmarks.map(x => x.title)).toEqual(['After'])
    const empty = await editPdfNavigation(removed.bytes, { kind: 'remove-bookmark', index: 0 })
    expect(empty.navigation.bookmarks).toEqual([])
    expect((await PDFDocument.load(empty.bytes)).catalog.has(N('Outlines'))).toBe(false)
    const unlinked = await editPdfNavigation(empty.bytes, { kind: 'remove-link', index: 0 })
    const reader = await PDFDocument.load(unlinked.bytes)
    expect(unlinked.navigation.links).toEqual([])
    expect(reader.getPage(0).node.lookup(N('Annots'), PDFArray).size()).toBe(1)
    expect(reader.getPage(0).node.lookup(N('Annots'), PDFArray).lookup(0, PDFDict).get(N('Contents'))?.toString())
      .toBe('(Unrelated note)')
    await expect(editPdfNavigation(original, { kind: 'move-bookmark', index: 1, direction: 'up' })).rejects.toMatchObject({ recovery: 'fix-field' })
  })

  it('updates signed visible counts when deleting a nested child from open and closed branches', async () => {
    for (const expanded of [true, false]) {
      const { d, root, parent } = await fixture()
      root.set(N('Count'), d.context.obj(expanded ? 2 : 1))
      parent.set(N('Count'), d.context.obj(expanded ? 1 : -1))
      const removed = await editPdfNavigation(await d.save(), { kind: 'remove-bookmark', index: 1 })
      const reread = await PDFDocument.load(removed.bytes)
      const outline = reread.catalog.lookup(N('Outlines'), PDFDict)
      expect(outline.get(N('Count'))?.toString()).toBe('1')
      const remaining = outline.lookup(N('First'), PDFDict)
      for (const k of ['Count', 'First', 'Last']) expect(remaining.has(N(k))).toBe(false)
    }
  })

  it('resolves and preserves both supported encodings of local named targets', async () => {
    for (const kind of ['tree', 'legacy'] as const) {
      const { d, pg, parent, link } = await fixture()
      const name = kind === 'legacy' ? N('Named Page') : PDFString.of('named-page')
      const destination = d.context.obj([pg[2].ref, N('FitH'), 234])
      if (kind === 'legacy') {
        const destinations = d.context.obj({}); destinations.set(N('Named Page'), destination)
        d.catalog.set(N('Dests'), destinations)
      } else {
        const leaf = d.context.register(d.context.obj({ Limits: [name, name], Names: [name, { D: destination }] }))
        d.catalog.set(N('Names'), d.context.obj({ Dests: { Kids: [leaf] } }))
      }
      parent.set(N('Dest'), name)
      link.delete(N('Dest'))
      link.set(N('A'), d.context.obj({ S: 'GoTo', D: name }))
      const original = await d.save()
      const target = { kind: 'page', page: 3, view: 'FitH', args: [234] }
      const edited = await editPdfNavigation(original, { kind: 'edit-bookmark', index: 0, title: 'Named destination' })
      expect(edited.navigation.bookmarks[0].target).toEqual(target)
      expect(edited.navigation.links[0].target).toEqual(target)
      const reread = await PDFDocument.load(edited.bytes)
      const root = reread.catalog.lookup(N('Outlines'), PDFDict)
      const first = root.lookup(N('First'), PDFDict)
      expect(first.get(N('Dest'))?.toString()).toBe(name.toString())
      expect(reread.catalog.has(N(kind === 'legacy' ? 'Dests' : 'Names'))).toBe(true)
      const out = process.env.PDF_NAVIGATION_EVIDENCE
      if (out) {
        mkdirSync(out, { recursive: true })
        writeFileSync(join(out, `named-${kind}.pdf`), edited.bytes)
      }
    }
  })

  it('refuses invalid name-tree limits, remote destinations, and deleting structurally connected links', async () => {
    const { d, pg, link } = await fixture()
    const key = PDFString.of('p3')
    const child = d.context.register(d.context.obj({ Names: [key, [pg[2].ref, N('Fit')]], Limits: [key, PDFString.of('p4')] }))
    d.catalog.set(N('Names'), d.context.obj({ Dests: { Kids: [child] } }))
    link.set(N('Dest'), key)
    await expect(inspectPdfNavigation(await d.save())).rejects.toMatchObject({ recovery: 'retry-file' })
    link.delete(N('Dest'))
    link.set(N('A'), d.context.obj({ S: 'GoToR', D: [0, N('Fit')], F: PDFString.of('other.pdf') }))
    await expect(inspectPdfNavigation(await d.save())).rejects.toMatchObject({ recovery: 'retry-file' })
    link.delete(N('A')); link.set(N('Dest'), d.context.obj([pg[2].ref, N('Fit')]))
    link.set(N('StructParent'), d.context.obj(0))
    await expect(editPdfNavigation(await d.save(), { kind: 'remove-link', index: 0 })).rejects.toMatchObject({ recovery: 'retry-file' })
  })

  it('refuses unresolved or broken destinations, cycles, action chains, and aliased link arrays', async () => {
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
