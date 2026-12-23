import { test, expect, type Locator, type Page } from '@playwright/test'
import { PDFDocument, degrees } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installPrivacyAudit } from './helpers/privacyAudit'

async function configure(items: Locator, x: number, y: number, w: number, h: number, opacity: number, stroke: number) {
  for (const [label,value] of [['Left (pt)',x],['Top (pt)',y],['Width (pt)',w],['Height (pt)',h],['Opacity (%)',opacity],['Stroke width (pt)',stroke]] as const) {
    await items.getByLabel(label,{exact:true}).fill(String(value))
  }
  await items.getByRole('button',{name:'Apply item settings'}).click()
}

async function canvasPng(page: Page, name: string) {
  const img = page.getByRole('img',{name,exact:true})
  await expect(img).toBeVisible()
  return img.evaluate(el => (el as HTMLCanvasElement).toDataURL())
}

// Rendering a native AP in PDF.js uses a slightly different compositing path
// than flattened content. Allow only tiny anti-alias/rounding variation, not
// missing strokes, shifted marks or opacity changes.
async function assertPreviewNear(page: Page, name: string, reference: string) {
  const values = await page.getByRole('img',{name,exact:true}).evaluate(async (el, png) => {
    const actual = el as HTMLCanvasElement
    const image = new Image(); image.src = png; await image.decode()
    if (actual.width !== image.width || actual.height !== image.height) return { max: 255, fraction: 1 }
    const compare = document.createElement('canvas'); compare.width = actual.width; compare.height = actual.height
    const ctx = compare.getContext('2d')!
    ctx.drawImage(image, 0, 0)
    const a=actual.getContext('2d')!.getImageData(0,0,actual.width,actual.height).data
    const b=ctx.getImageData(0,0,actual.width,actual.height).data
    let max=0, count=0
    for (let i=0;i<a.length;i+=4) {
      const diff=Math.max(...[0,1,2,3].map(offset=>Math.abs(a[i+offset]-b[i+offset])))
      max=Math.max(max,diff)
      if (diff>3) count++
    }
    return { max, fraction: count / (a.length/4) }
  }, reference)
  expect(values.max).toBeLessThanOrEqual(8)
  expect(values.fraction).toBeLessThanOrEqual(.005)
}

test('PT-EDIT-003: actual native and flattened shape downloads match preview; editable native annotations are distinct objects', async ({page,context}) => {
  test.setTimeout(60_000)
  const audit = await installPrivacyAudit(page,context,'edit-pdf')
  const d=await PDFDocument.create()
  d.addPage([300,400]).drawText('Original page 1',{x:30,y:380,size:12})
  const rotated=d.addPage([300,340]); rotated.setCropBox(30,50,180,240); rotated.setRotation(degrees(90))
  rotated.drawText('Rotated page 2',{x:50,y:270,size:12})
  d.addPage([300,400]).drawText('Untouched control',{x:20,y:150,size:12})
  const original=Buffer.from(await d.save())
  await page.goto('edit-pdf/')
  const baseline=await audit.snapshot()
  await page.setViewportSize({width:320,height:844})
  await page.locator('input[accept*="application/pdf"]').setInputFiles({name:'shape-synthetic.pdf',mimeType:'application/pdf',buffer:original})
  const preview=page.getByRole('region',{name:'Page preview',exact:true})
  await expect(preview.getByText('Page preview ready.',{exact:true})).toBeVisible()
  const originalPng=await canvasPng(page,'Original PDF page 1')
  const items=page.getByRole('region',{name:'Edit items',exact:true})
  await page.getByRole('button',{name:'Add rectangle',exact:true}).click()
  await configure(items,32,45,100,75,55,6)
  await page.getByRole('button',{name:'Add ellipse',exact:true}).click()
  await configure(items,170,140,80,95,50,7)
  const markOutput=page.getByRole('combobox',{name:'Mark output',exact:true})
  await expect(markOutput).toHaveValue('flattened')
  await page.getByRole('button',{name:'Add arrow',exact:true}).click()
  await markOutput.selectOption('native-shapes')
  const review=page.getByRole('button',{name:'Review edited PDF',exact:true})
  await expect(review).toBeDisabled()
  await expect(page.getByText('Editable annotation output supports only rectangles and ellipses.',{exact:false})).toBeVisible()
  await items.getByRole('button',{name:'Remove selected item'}).click()
  await expect(review).toBeEnabled()
  await preview.getByRole('combobox',{name:'Preview page',exact:true}).selectOption('2')
  await expect(preview.getByText('Page preview ready.',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Add rectangle',exact:true}).click()
  await configure(items,32,52,100,75,55,6)
  await markOutput.selectOption('flattened')
  await review.click()
  let results=page.getByRole('region',{name:'Results',exact:true})
  await expect(results.getByText('Page preview ready.',{exact:true})).toBeVisible()
  const flatPage2=await canvasPng(page,'Edited copy page 2')
  await results.getByRole('combobox',{name:'Review page',exact:true}).selectOption('1')
  await expect(results.getByText('Page preview ready.',{exact:true})).toBeVisible()
  const flatPage1=await canvasPng(page,'Edited copy page 1')
  expect(flatPage1).not.toBe(originalPng)
  const dir=await mkdtemp(join(tmpdir(),'native-shapes-proof-'))
  try {
    const input=join(dir,'original.pdf'), flat=join(dir,'flat.pdf'), native=join(dir,'native.pdf')
    await writeFile(input,original)
    const [download]=await Promise.all([page.waitForEvent('download'),results.getByRole('button',{name:'Download edited PDF',exact:true}).click()])
    await download.saveAs(flat)
    await results.getByRole('button',{name:'Back to edits',exact:true}).click()
    await expect(preview.getByText('Page preview ready.',{exact:true})).toBeVisible()
    await markOutput.selectOption('native-shapes')
    expect(await markOutput.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.height>=44})).toBe(true)
    await review.click()
    results=page.getByRole('region',{name:'Results',exact:true})
    await expect(results.getByText('This copy contains editable rectangle and ellipse annotations',{exact:false})).toBeVisible()
    await expect(results.getByText('Page preview ready.',{exact:true})).toBeVisible()
    await assertPreviewNear(page,'Edited copy page 1',flatPage1)
    await results.getByRole('combobox',{name:'Review page',exact:true}).selectOption('2')
    await expect(results.getByText('Page preview ready.',{exact:true})).toBeVisible()
    await assertPreviewNear(page,'Edited copy page 2',flatPage2)
    const [saved]=await Promise.all([page.waitForEvent('download'),results.getByRole('button',{name:'Download edited PDF',exact:true}).click()])
    await saved.saveAs(native)
    // Independent render/readback checks native objects, metadata, pixels,
    // preserved text and geometry, and actual subsequent reader-side editing.
    execFileSync('python3',['-c',`import pymupdf,sys
original,flat,native=map(pymupdf.open,sys.argv[1:])
assert len(original)==len(flat)==len(native)==3
for i,(a,b,c) in enumerate(zip(original,flat,native,strict=True)):
    assert (a.rect,a.cropbox,a.mediabox,a.rotation)==(b.rect,b.cropbox,b.mediabox,b.rotation)==(c.rect,c.cropbox,c.mediabox,c.rotation)
    assert a.get_text()==b.get_text()==c.get_text()
    assert not list(b.annots() or [])
    assert b.get_pixmap().samples==c.get_pixmap().samples
    assert a.get_pixmap().samples==c.get_pixmap(annots=False).samples
    assert len(list(c.annots() or []))==[2,1,0][i]
    if i<2: assert a.get_pixmap().samples!=c.get_pixmap().samples
    else: assert a.get_pixmap().samples==c.get_pixmap().samples
page=native[0]; marks=list(page.annots())
assert [m.type[1] for m in marks]==['Square','Circle']
for mark,w,o,rect in zip(marks,[6,7],[.55,.5],[(28,41,136,124),(165.5,135.5,254.5,239.5)]):
    assert mark.flags==4 and abs(mark.opacity-o)<1e-5 and abs(mark.border['width']-w)<1e-5
    assert all(abs(a-b)<.01 for a,b in zip(mark.rect,rect))
before=page.get_pixmap().samples
marks[0].set_colors(stroke=(1,0,0)); marks[0].update()
assert page.get_pixmap().samples!=before
assert marks[0].type[1]=='Square'
`,input,flat,native],{stdio:'pipe'})
  } finally { await rm(dir,{recursive:true,force:true}) }
  await audit.assertPrivate(baseline)
  await results.getByRole('button',{name:'Start over',exact:true}).click()
  await audit.assertClean()
})
