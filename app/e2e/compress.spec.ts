import { test, expect, type Page } from '@playwright/test'
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, degrees, rgb } from 'pdf-lib'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { rewriteSafetyFixture } from '../src/__tests__/sharedRewriteGateFixtures'

async function source(form = false) {
  const d = await PDFDocument.create()
  const font = await d.embedFont(StandardFonts.Helvetica)
  d.setTitle('Synthetic Compression QA fixture')
  for (let i = 0; i < 2; i++) {
    const p = d.addPage([300, 400])
    p.drawText(`CMP-TEST-PAGE-${i + 1}`, { font, size: 18, x: 45, y: 250 })
    p.drawRectangle({ x: 50, y: 110, width: 140, height: 85, color: i === 0 ? rgb(0.9,0.2,0.2) : rgb(0.2,0.2,0.9) })
    const data = new TextEncoder().encode('q Q\n'.repeat(30_000))
    p.node.addContentStream(d.context.register(PDFRawStream.of(d.context.obj({ Length: data.length }), data)))
    if (i === 1) { p.setRotation(degrees(90)); p.setCropBox(17, 18, 245, 330) }
  }
  if (form) {
    const field = d.getForm().createTextField('test-field')
    field.addToPage(d.getPage(0), { x: 32, y: 24, width: 150, height: 24 })
    field.setText('Preserve field value')
  }
  return Buffer.from(await d.save({ useObjectStreams: false }))
}

async function pick(page: Page, bytes: Buffer) {
  await page.locator('input[type=file]').setInputFiles({ name: 'SYNTHETIC-COMP.pdf', mimeType: 'application/pdf', buffer: bytes })
}

async function download(page: Page, name: string) {
  const dir = await mkdtemp(join(tmpdir(), 'compress-pdf-output-'))
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name, exact: true }).click()
  const receipt = await pending
  const path = join(dir, receipt.suggestedFilename())
  await receipt.saveAs(path)
  return { dir, path }
}

function screenshotIndependent(before: string, after: string, raster: boolean) {
  execFileSync('qpdf', ['--check', after], { stdio: 'pipe' })
  execFileSync('python3', ['-c', `
import pymupdf, sys
a, b = [pymupdf.open(x) for x in sys.argv[1:3]]
assert not b.is_repaired
assert len(a) == len(b) == 2
assert [tuple(p.rect) for p in a] == [tuple(p.rect) for p in b]
assert [p.rotation for p in a] == [0,90]
raster = sys.argv[3] == 'yes'
if not raster:
    assert [p.rotation for p in b] == [0,90]
    assert [tuple(p.cropbox) for p in a] == [tuple(p.cropbox) for p in b]
    assert a.metadata['title'] == b.metadata['title'] == 'Synthetic Compression QA fixture'
    assert b[0].first_widget.field_name == 'test-field'
    assert b[0].first_widget.field_value == 'Preserve field value'
else:
    assert [p.rotation for p in b] == [0,0]
    assert not any(p.get_text().strip() for p in b)
    assert all(len(p.get_images(full=True)) == 1 for p in b)
    assert b[0].first_widget is None
for i, (orig, result) in enumerate(zip(a,b)):
    before, after = [p.get_pixmap(annots=False) for p in (orig, result)]
    assert (before.width,before.height) == (after.width,after.height)
    assert len(before.samples) == len(after.samples)
    error = sum(abs(x-y) for x,y in zip(before.samples,after.samples)) / len(before.samples)
    assert error <= (5 if raster else 0), (i,error)
    if not raster:
        assert orig.get_text() == result.get_text()
        assert 'CMP-TEST-PAGE-' + str(i+1) in result.get_text()
`, before, after, raster ? 'yes' : 'no'], { stdio: 'pipe' })
}

test('conservative PDF repack verifies original content and download for this fixture; repeated run keeps original bytes', async ({ page }) => {
  const input = await source(true)
  await page.goto('compress/')
  await pick(page, input)
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Your smaller PDF is ready' })).toBeVisible()
  await expect(page.getByTestId('compress-original-size')).toContainText(input.length.toLocaleString('en-US') + ' bytes')
  await page.getByRole('button', { name: 'Compare first-page quality' }).click()
  await expect(page.getByRole('img', { name: 'Original: page 1' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Output: page 1' })).toBeVisible()
  const { dir, path } = await download(page, 'Download PDF')
  try {
    const before = join(dir, 'before.pdf')
    await writeFile(before, input)
    screenshotIndependent(before, path, false)
    const output = await readFile(path)
    expect(output.length).toBeLessThan(input.length / 2)
    await expect(page.getByTestId('compress-output-size')).toContainText(output.length.toLocaleString('en-US') + ' bytes')
    await page.getByRole('button', { name: 'Start over', exact: true }).press('Enter')
    await expect(page.getByRole('button', { name: 'Choose files', exact: true })).toBeFocused()
    await pick(page, output)
    await page.getByRole('button', { name: 'Compress PDF', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'No size reduction. Original kept.' })).toBeVisible()
    const original = await download(page, 'Download unchanged original')
    try { expect(await readFile(original.path)).toEqual(output) }
    finally { await rm(original.dir, { recursive: true, force: true }) }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('image-only mode requires agreement, then compares sizes and exports upright image-only pages locally', async ({ page }) => {
  const externallySent: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (request.method() !== 'GET' || request.postData() || !['127.0.0.1', 'localhost'].includes(url.hostname))
      externallySent.push(request.url())
  })
  const input = await source()
  await page.goto('compress/')
  await pick(page, input)
  await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('raster')
  const go = page.getByRole('button', { name: 'Compress PDF', exact: true })
  await expect(go).toBeDisabled()
  await expect(page.getByText('Selectable text, vectors', { exact: false })).toBeVisible()
  await page.getByRole('combobox', { name: 'Resolution', exact: true }).selectOption('150')
  await page.getByRole('combobox', { name: 'JPEG quality', exact: true }).selectOption('0.45')
  await page.getByRole('checkbox', { name: 'I accept an image-only PDF copy' }).check()
  await go.click()
  await expect(page.getByRole('heading', { name: 'Your smaller PDF is ready' })).toBeVisible()
  const { dir, path } = await download(page, 'Download PDF')
  try {
    const before = join(dir, 'before.pdf')
    await writeFile(before, input)
    screenshotIndependent(before, path, true)
    const output = await readFile(path)
    expect(output.length).toBeLessThan(input.length)
    await expect(page.getByTestId('compress-output-size')).toContainText(output.length.toLocaleString('en-US') + ' bytes')
    await page.getByRole('button', { name: 'Adjust settings', exact: true }).press('Enter')
    await expect(page.getByRole('combobox', { name: 'Mode', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('combobox', { name: 'Resolution', exact: true })).toBeFocused()
    await expect(page.getByRole('combobox', { name: 'JPEG quality', exact: true })).toHaveValue('0.45')
    await page.getByRole('button', { name: 'Clear files', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Download PDF', exact: true })).toHaveCount(0)
    expect(externallySent).toEqual([])
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

for (const mode of ['preserve', 'raster'] as const) test(`refuses a structural signature indicator in ${mode} mode`, async ({ page }) => {
  const doc = await PDFDocument.load(await source())
  const signature = doc.context.register(doc.context.obj({ Type: 'Sig', ByteRange: [0, 100, 200, 300] }))
  // Synthetic structural indicator, not a certificate or a valid signature.
  doc.catalog.set(PDFName.of('Perms'), doc.context.obj({ DocMDP: signature }))
  await page.goto('compress/')
  await pick(page, Buffer.from(await doc.save()))
  if (mode === 'raster') {
    await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('raster')
    await page.getByRole('checkbox', { name: 'I accept an image-only PDF copy' }).check()
  }
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText(/signed|signature/)
  await expect(page.getByRole('button', { name: 'Download PDF', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Review settings', exact: true }).press('Enter')
  const modeControl = page.getByRole('combobox', { name: 'Mode', exact: true })
  await expect(modeControl).toBeFocused()
  await expect(modeControl).toHaveValue(mode)
  await expect(page.getByRole('button', { name: 'Download PDF', exact: true })).toHaveCount(0)
})

for (const mode of ['preserve', 'raster'] as const) test(`refuses an unsafe stream boundary and indirect signature field in ${mode} mode`, async ({ page }) => {
  for (const kind of ['visual', 'sigref'] as const) {
    await page.goto('compress/')
    await pick(page, Buffer.from(rewriteSafetyFixture(kind)))
    if (mode === 'raster') {
      await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('raster')
      await page.getByRole('checkbox', { name: 'I accept an image-only PDF copy' }).check()
    }
    await page.getByRole('button', { name: 'Compress PDF', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText(kind === 'visual' ? 'cannot be safely repacked' : 'digital signature indicator')
    await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(0)
  }
})

/** Existing authored synthetic color-corner JPEG; no external/user images. */
async function mixedRotationSource() {
 const doc=await PDFDocument.create({updateMetadata:false})
 doc.setTitle('Synthetic compression corner fixture')
 const image=await doc.embedJpg(await readFile('e2e/images-engine/corners.jpg'))
 for(let i=0;i<4;i++){
  const p=doc.addPage([310,370])
  p.setCropBox(17+i,23+i,173+i*2,241+i*2)
  p.setRotation(degrees(i*90))
  p.drawImage(image,{x:40,y:50,width:75,height:50})
  p.drawRectangle({x:130,y:160,width:32,height:60,color:rgb(.1,.2,.8)})
  const data=new TextEncoder().encode('q Q\n'.repeat(50_000))
  p.node.addContentStream(doc.context.register(PDFRawStream.of(doc.context.obj({Length:data.length}),data)))
 }
 return Buffer.from(await doc.save({useObjectStreams:false}))
}
test('mixed rotations and crop boxes preserve encoded JPEG bytes, and raster downloads match supported DPI geometry',async({page})=>{
 test.setTimeout(120_000)
 const source=await mixedRotationSource(),digest=createHash('sha256').update(source).digest('hex')
 const dir=await mkdtemp(join(tmpdir(),'compression-mixed-geometry-'))
 const externalRequests:string[]=[]
 page.on('request',req=>{
  const url=new URL(req.url())
  if(req.method()!=='GET'||req.postData()||!['127.0.0.1','localhost'].includes(url.hostname))externalRequests.push(req.url())
 })
 try{
  const before=join(dir,'before.pdf');await writeFile(before,source)
  await page.goto('compress/');await pick(page,source)
  const go=page.getByRole('button',{name:'Compress PDF',exact:true})
  await go.click();await expect(page.getByRole('heading',{name:'Your smaller PDF is ready'})).toBeVisible()
  const preserve=await download(page,'Download PDF')
  const rasterOutputs:{dir:string;path:string}[]=[]
  try{
   for(const [dpi,quality] of [[96,.45],[150,.65],[200,.85]]){
    await page.getByRole('button',{name:'Adjust settings',exact:true}).click()
    await page.getByRole('combobox',{name:'Mode',exact:true}).selectOption('raster')
    await page.getByRole('combobox',{name:'Resolution',exact:true}).selectOption(String(dpi))
    await page.getByRole('combobox',{name:'JPEG quality',exact:true}).selectOption(String(quality))
    await page.getByRole('checkbox',{name:'I accept an image-only PDF copy'}).check()
    await go.click();await expect(page.getByRole('heading',{name:'Your smaller PDF is ready'})).toBeVisible({timeout:30000})
    rasterOutputs.push(await download(page,'Download PDF'))
   }
   for(const out of [preserve,...rasterOutputs])execFileSync('qpdf',['--check',out.path],{stdio:'pipe'})
   execFileSync('python3',['-c',String.raw`
import fitz,hashlib,pathlib,sys
source,preserve,*rasters=sys.argv[1:-1]
digest=sys.argv[-1]
assert hashlib.sha256(pathlib.Path(source).read_bytes()).hexdigest()==digest
original_jpeg=pathlib.Path('e2e/images-engine/corners.jpg').read_bytes()
with fitz.open(source) as a,fitz.open(preserve) as b:
    assert not a.is_repaired and not b.is_repaired and len(a)==len(b)==4
    assert a.metadata['title']==b.metadata['title']=='Synthetic compression corner fixture'
    assert [p.rotation for p in a]==[0,90,180,270]==[p.rotation for p in b]
    for i,(p,q) in enumerate(zip(a,b)):
        assert p.rect==q.rect and p.cropbox==q.cropbox and p.mediabox==q.mediabox
        assert p.get_pixmap().samples==q.get_pixmap().samples
        u,v=p.get_images(full=True),q.get_images(full=True)
        assert len(u)==len(v)==1
        assert a.xref_stream_raw(u[0][0])==b.xref_stream_raw(v[0][0])==original_jpeg
    for dpi,path in zip((96,150,200),rasters):
        with fitz.open(path) as r:
            assert not r.is_repaired and len(r)==4
            for i,(p,q) in enumerate(zip(a,r)):
                assert p.rect==q.rect and q.rotation==0 and q.cropbox==q.mediabox
                assert not q.get_text().strip() and not q.get_drawings()
                images=q.get_images(full=True)
                assert len(images)==1
                expected=tuple((int(n)*dpi+71)//72 for n in (p.rect.width,p.rect.height))
                assert images[0][2:4]==expected,(dpi,i,images[0][2:4],expected)
                assert images[0][8]=='DCTDecode'
                # Scoped visual regression for this authored synthetic fixture.
                before,after=p.get_pixmap(),q.get_pixmap()
                assert (before.width,before.height)==(after.width,after.height)
                assert len(before.samples)==len(after.samples)
                error=sum(abs(x-y) for x,y in zip(before.samples,after.samples))/len(before.samples)
                assert error<=7,(dpi,i,error)
assert hashlib.sha256(pathlib.Path(source).read_bytes()).hexdigest()==digest
`,before,preserve.path,...rasterOutputs.map(o=>o.path),digest],{stdio:'pipe'})
   expect(createHash('sha256').update(source).digest('hex')).toBe(digest)
   expect(externalRequests).toEqual([])
   expect(await page.evaluate(()=>[localStorage.length,sessionStorage.length])).toEqual([0,0])
  }finally{for(const output of [preserve,...rasterOutputs])await rm(output.dir,{recursive:true,force:true})}
 }finally{await rm(dir,{recursive:true,force:true})}
})
test('image-only no-savings fallback downloads the unchanged original, not the larger candidate',async({page})=>{
 const d=await PDFDocument.create({updateMetadata:false});d.addPage([200,250])
 const bytes=Buffer.from(await d.save())
 await page.goto('compress/');await pick(page,bytes)
 await page.getByRole('combobox',{name:'Mode',exact:true}).selectOption('raster')
 await page.getByRole('combobox',{name:'Resolution',exact:true}).selectOption('200')
 await page.getByRole('checkbox',{name:'I accept an image-only PDF copy'}).check()
 await page.getByRole('button',{name:'Compress PDF',exact:true}).click()
 await expect(page.getByRole('heading',{name:'No size reduction. Original kept.'})).toBeVisible()
 const out=await download(page,'Download unchanged original')
 try{expect(await readFile(out.path)).toEqual(bytes)}finally{await rm(out.dir,{recursive:true,force:true})}
})
