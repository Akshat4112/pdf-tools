import { test, expect, type Page } from '@playwright/test'
import { PDFDocument, degrees } from 'pdf-lib'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { installPrivacyAudit } from './helpers/privacyAudit'

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

async function addField(page: Page, name: string, type: 'text' | 'checkbox', top: number) {
  await page.getByRole('combobox', { name: 'Field type', exact: true }).selectOption(type)
  await page.getByLabel('Field name (unique, no dots)', { exact: true }).fill(name)
  await page.getByLabel('Field label (tooltip/accessibility)', { exact: true }).fill(name + ' label')
  await page.getByRole('combobox', { name: 'Target page' }).selectOption('2')
  await page.getByLabel('Left (pt)', { exact: true }).fill('40')
  await page.getByLabel('Top (pt)', { exact: true }).fill(String(top))
  await page.getByLabel('Width (pt)', { exact: true }).fill(type === 'text' ? '120' : '24')
  await page.getByLabel('Height (pt)', { exact: true }).fill('24')
  if (type === 'text') {
    await page.getByLabel('Default text', { exact: true }).fill('Before')
    await page.getByLabel('Required field', { exact: true }).check()
  }
  await page.getByRole('button', { name: 'Add field', exact: true }).click()
}

test('author a static PDF, then fill its actual downloaded copy in a short narrow workspace and reopen both outputs', async ({ context, page }) => {
  test.setTimeout(90_000)
  const audit = await installPrivacyAudit(page, context, 'fill-forms')
  const original = await PDFDocument.create()
  original.addPage([320,440]).drawText('Untouched control page', {x: 35, y: 220})
  const target = original.addPage([320,440])
  target.drawText('Rotated synthetic form source', {x: 35, y: 220})
  target.setCropBox(12, 18, 290, 400)
  target.setRotation(degrees(90))
  const source = Buffer.from(await original.save())
  const sourceHash = digest(source)

  await page.goto('fill-forms/')
  const baseline = await audit.snapshot()
  await page.getByRole('button', {name:'Create fillable fields on a static PDF',exact:true}).click()
  await page.getByLabel('Choose a static PDF').setInputFiles({name:'source.pdf',mimeType:'application/pdf',buffer:source})
  await expect(page.getByText('Source ready. Enter a field and choose its position.')).toBeVisible()
  await addField(page, 'FullName', 'text', 40)
  await addField(page, 'Consent', 'checkbox', 90)
  await page.getByRole('button', {name:'Create verified editable copy'}).click()
  await expect(page.getByText('Verified editable PDF copy ready.',{exact:true})).toBeVisible()
  const authorDownload = page.getByRole('button',{name:'Download editable PDF copy'})
  await expect(authorDownload).toBeEnabled()
  const [authored] = await Promise.all([page.waitForEvent('download'), authorDownload.click()])
  expect(authored.suggestedFilename()).toBe('source-fillable.pdf')

  const dir = await mkdtemp(join(tmpdir(), 'author-fill-handoff-'))
  try {
    const sourcePath = join(dir,'source.pdf'), authoredPath = join(dir,'authored.pdf'), filledPath = join(dir,'filled.pdf')
    await writeFile(sourcePath,source)
    await authored.saveAs(authoredPath)
    const authoredBytes = await readFile(authoredPath)
    const authoredHash = digest(authoredBytes)
    await page.getByRole('button',{name:'Return to Fill PDF Forms (clears draft)'}).click()
    await expect(page.getByRole('heading',{name:'Fill PDF Forms',exact:true})).toBeVisible()
    const longName = 'authored-' + 'long'.repeat(25) + '.pdf'
    await page.locator('input[type=file]').setInputFiles({name:longName,mimeType:'application/pdf',buffer:authoredBytes})
    await expect(page.locator('.forms-file-compact .file-name')).toHaveText(longName)
    await expect(page.getByText('Drop files here',{exact:true})).toHaveCount(0)
    const name = page.getByRole('textbox',{name:'FullName',exact:true})
    const consent = page.getByRole('checkbox',{name:'Consent',exact:true})
    await expect(name).toHaveValue('Before')
    await expect(consent).not.toBeChecked()
    await name.fill('After')
    await consent.check()

    // A constrained CSS viewport is reproducible in desktop and mobile
    // emulation. It does not simulate a native soft keyboard or browser zoom.
    await page.setViewportSize({width:320,height:290})
    await expect(name).toHaveValue('After')
    await expect(consent).toBeChecked()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    const interactive = page.getByRole('radio',{name:'Keep form fields interactive'})
    await expect(interactive).toBeChecked()
    await interactive.focus()
    await page.keyboard.press('Tab')
    const prepare = page.getByRole('button',{name:'Prepare PDF',exact:true})
    await expect(prepare).toBeFocused()
    await expect(prepare).toBeEnabled()
    await expect.poll(() => prepare.evaluate(el => {
      const r=el.getBoundingClientRect()
      const target=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
      return r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth && !!target && el.contains(target)
    })).toBe(true)
    await prepare.press('Enter')
    await expect(page.getByRole('region',{name:'Results',exact:true})).toBeVisible()
    const [filled] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Download /}).click()])
    // Output policy bounds the stem to 50 code points before the suffix.
    expect(filled.suggestedFilename()).toBe(longName.slice(0,50)+'-filled.pdf')
    await filled.saveAs(filledPath)
    expect(digest(source)).toBe(sourceHash)
    expect(digest(await readFile(sourcePath))).toBe(sourceHash)
    expect(digest(authoredBytes)).toBe(authoredHash)
    expect(digest(await readFile(authoredPath))).toBe(authoredHash)
    execFileSync('python3',['-c',String.raw`
import pymupdf as p,sys
with p.open(sys.argv[1]) as source, p.open(sys.argv[2]) as authored, p.open(sys.argv[3]) as filled:
    assert not any(d.is_repaired for d in (source,authored,filled))
    assert len(source)==len(authored)==len(filled)==2
    assert not source.is_form_pdf and authored.is_form_pdf and filled.is_form_pdf
    assert source[0].get_pixmap().samples==authored[0].get_pixmap().samples==filled[0].get_pixmap().samples
    assert not list(authored[0].widgets() or []) and not list(filled[0].widgets() or [])
    for a,b,c in zip(source,authored,filled):
        assert a.cropbox==b.cropbox==c.cropbox and a.rotation==b.rotation==c.rotation
        assert a.get_text() in b.get_text() and a.get_text() in c.get_text()
    aw,fw=list(authored[1].widgets()),list(filled[1].widgets())
    assert [w.field_name for w in aw]==[w.field_name for w in fw]==['FullName','Consent']
    assert [w.field_type for w in fw]==[p.PDF_WIDGET_TYPE_TEXT,p.PDF_WIDGET_TYPE_CHECKBOX]
    assert [w.field_value for w in aw]==['Before','Off']
    assert [w.field_value for w in fw]==['After','Yes']
    rects=[p.Rect(40,40,160,64),p.Rect(40,90,64,114)]
    for doc,widgets in ((authored,aw),(filled,fw)):
        assert [w.rect*doc[1].rotation_matrix for w in widgets]==rects
        assert [w.field_label for w in widgets]==['FullName label','Consent label']
        assert [bool(w.field_flags&2) for w in widgets]==[True,False]
        for w,default in zip(widgets,('Before','/Off')):
            t, parent=doc.xref_get_key(w.xref,'Parent')
            assert t=='xref'
            assert doc.xref_get_key(int(parent.split()[0]),'DV')[1]==default
            assert doc.xref_get_key(w.xref,'AP/N')[0]!='null'
    a,b,c=(d[1].get_pixmap() for d in (source,authored,filled))
    assert (a.width,a.height,a.n)==(b.width,b.height,b.n)==(c.width,c.height,c.n)
    region=memoryview(a.samples),memoryview(b.samples),memoryview(c.samples)
    changed=[0,0]
    for i in range(a.width*a.height):
        x,y=i%a.width,i//a.width
        j=i*a.n
        r=next((k for k,rect in enumerate(rects) if (rect+(-2,-2,2,2)).contains(p.Point(x,y))),None)
        if r is None:
            assert region[0][j:j+a.n]==region[1][j:j+a.n]==region[2][j:j+a.n], (x,y)
        elif region[1][j:j+a.n]!=region[2][j:j+a.n]:
            changed[r]+=1
    assert all(n>0 for n in changed),changed
`,sourcePath,authoredPath,filledPath],{stdio:'pipe'})
    await page.getByRole('button',{name:'Start over',exact:true}).click()
    await expect(name).toHaveCount(0)
  } finally { await rm(dir,{recursive:true,force:true}) }
  await audit.assertPrivate(baseline)
  await audit.assertClean()
})
