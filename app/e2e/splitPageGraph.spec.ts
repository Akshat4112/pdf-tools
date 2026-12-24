import { test, expect } from '@playwright/test'
import { PDFDocument, PDFName, PDFString } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installPrivacyAudit } from './helpers/privacyAudit'

async function fixture(internal = true) {
  const doc = await PDFDocument.create()
  const a = doc.addPage([180,220]), b = doc.addPage([190,230]), c = doc.addPage([200,240])
  a.drawText('SYNTHETIC_1',{x:20,y:100,size:12}); b.drawText('SYNTHETIC_2',{x:20,y:100,size:12}); c.drawText('SYNTHETIC_3',{x:20,y:100,size:12})
  a.node.set(PDFName.of('Annots'),doc.context.obj([doc.context.register(doc.context.obj({Type:'Annot',Subtype:'Link',Rect:[0,0,100,100],...(internal ? {Dest:[b.ref,PDFName.of('Fit')]} : {A:{S:'URI',URI:PDFString.of('https://example.invalid/')}})}))]))
  return Buffer.from(await doc.save())
}

test('page-linked source refuses output, ordinary source remains usable',async({page,context})=>{
  const audit=await installPrivacyAudit(page,context,'split')
  await page.goto('split/')
  const baseline=await audit.snapshot()
  await page.locator('input[type=file]').setInputFiles({name:'synthetic.pdf',mimeType:'application/pdf',buffer:await fixture()})
  await page.getByText('One file per page',{exact:true}).click()
  const run=page.getByRole('button',{name:'Split PDF',exact:true}); await run.click()
  await expect(page.getByRole('alert')).toContainText('No output was created')
  await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
  await page.getByRole('button',{name:'Review settings'}).click()
  await page.locator('input[type=file]').setInputFiles({name:'synthetic-safe.pdf',mimeType:'application/pdf',buffer:await fixture(false)})
  await page.getByText('Custom ranges',{exact:true}).click()
  await page.locator('#split-ranges').fill('1-2,3')
  await run.click()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Download /}).click()])
  const dir=await mkdtemp(join(tmpdir(),'split-graph-'))
  try {
    await download.saveAs(join(dir,'parts.zip'))
    execFileSync('python3',['-c',`import pymupdf,zipfile,sys
with zipfile.ZipFile(sys.argv[1]) as z:
  assert z.testzip() is None
  assert len(z.namelist()) == 2
  for ix,name in enumerate(z.namelist()):
    doc=pymupdf.open(stream=z.read(name),filetype='pdf')
    expected=[['SYNTHETIC_1','SYNTHETIC_2'],['SYNTHETIC_3']][ix]
    assert [p.get_text().strip() for p in doc] == expected
    assert [tuple(p.mediabox) for p in doc] == [[(0.,0.,180.,220.),(0.,0.,190.,230.)],[(0.,0.,200.,240.)]][ix]
    if ix==0: assert doc[0].get_links()[0]['uri']=='https://example.invalid/'
    excluded=[['SYNTHETIC_3'],['SYNTHETIC_1','SYNTHETIC_2']][ix]
    for i in range(1,doc.xref_length()):
      if not doc.xref_is_stream(i): continue
      stream=doc.xref_stream(i)
      for marker in excluded: assert marker.encode() not in stream and marker.encode().hex().upper().encode() not in stream
`,join(dir,'parts.zip')])
  } finally {await rm(dir,{recursive:true,force:true})}
  await audit.assertPrivate(baseline)
  await page.getByRole('button',{name:'Start over',exact:true}).click(); await audit.assertClean()
})
for(const x of [
  {path:'de/split/',mode:'Eine Datei pro Seite',run:'PDF teilen',message:'Es wurde keine Ausgabe erstellt'},
  {path:'es/split/',mode:'Un archivo por página',run:'Dividir PDF',message:'No se creó ningún archivo'},
]) test(`linked source refusal is localized ${x.path}`,async({page})=>{
  await page.goto(x.path)
  await page.locator('input[type=file]').setInputFiles({name:'synthetic.pdf',mimeType:'application/pdf',buffer:await fixture()})
  await page.getByRole('radio',{name:new RegExp(x.mode,'i')}).check()
  await page.getByRole('button',{name:x.run,exact:true}).click()
  await expect(page.getByRole('alert')).toContainText(x.message)
})

for (const mode of ['extract-pages','delete-pages','organize'] as const) test(`${mode} refuses unsupported page references and independently checks ordinary output`,async({page,context})=>{
  const audit=await installPrivacyAudit(page,context,mode)
  const runName=mode==='extract-pages'?'Extract pages':mode==='delete-pages'?'Create copy without selected pages':'Create organized copy'
  await page.goto(`${mode}/`)
  const baseline=await audit.snapshot()
  const choose=async(internal:boolean)=>{
    await page.locator('input[type=file]').setInputFiles({name:'synthetic.pdf',mimeType:'application/pdf',buffer:await fixture(internal)})
    if(mode==='organize') {
      await page.getByRole('button',{name:'Delete at position 3',exact:true}).click()
      await page.getByRole('button',{name:'Delete at position 2',exact:true}).click()
    } else await page.locator('#page-selection').fill(mode==='delete-pages'?'2-3':'1')
    if(mode!=='extract-pages') await page.getByRole('checkbox').check()
    await page.getByRole('button',{name:runName,exact:true}).click()
  }
  await choose(true)
  await expect(page.getByRole('alert')).toContainText('No output was created')
  await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await choose(false)
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Download /}).click()])
  const dir=await mkdtemp(join(tmpdir(),'subset-graph-'))
  try {
    await download.saveAs(join(dir,'out.pdf'))
    execFileSync('python3',['-c',`import pymupdf,sys
with pymupdf.open(sys.argv[1]) as doc:
  assert len(doc)==1 and doc[0].get_text().strip()=='SYNTHETIC_1'
  assert tuple(doc[0].mediabox)==(0.,0.,180.,220.)
  assert doc[0].get_links()[0]['uri']=='https://example.invalid/'
  for i in range(1,doc.xref_length()):
    if not doc.xref_is_stream(i): continue
    stream=doc.xref_stream(i)
    for marker in ['SYNTHETIC_2','SYNTHETIC_3']:
      assert marker.encode() not in stream and marker.encode().hex().upper().encode() not in stream
`,join(dir,'out.pdf')])
  } finally {await rm(dir,{recursive:true,force:true})}
  await audit.assertPrivate(baseline)
  await page.getByRole('button',{name:'Start over',exact:true}).click(); await audit.assertClean()
})


test('delete retains scan-only visual content and creates a fresh graph',async({page,context})=>{
  const audit=await installPrivacyAudit(page,context,'delete-pages')
  const doc=await PDFDocument.create(); const scan=doc.addPage([180,220]);const removed=doc.addPage([200,240])
  const image=await doc.embedPng(await readFile(new URL('../../fixtures/images/F-013-diagram.png',import.meta.url)))
  scan.drawImage(image,{x:10,y:20,width:160,height:170});removed.drawText('SYNTHETIC_2',{x:20,y:100,size:12})
  const bytes=Buffer.from(await doc.save())
  await page.goto('delete-pages/'); const baseline=await audit.snapshot()
  await page.locator('input[type=file]').setInputFiles({name:'scan-and-text.pdf',mimeType:'application/pdf',buffer:bytes})
  await page.locator('#page-selection').fill('2'); await page.getByRole('checkbox').check()
  await page.getByRole('button',{name:'Create copy without selected pages',exact:true}).click()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Download /}).click()])
  const dir=await mkdtemp(join(tmpdir(),'delete-scan-'))
  try {
    await writeFile(join(dir,'source.pdf'),bytes); await download.saveAs(join(dir,'result.pdf'))
    execFileSync('python3',['-c',`import pymupdf,sys
with pymupdf.open(sys.argv[1]) as source, pymupdf.open(sys.argv[2]) as output:
  assert len(output)==1 and output[0].get_text().strip()==''
  assert source[0].mediabox==output[0].mediabox
  a=source[0].get_pixmap(matrix=pymupdf.Matrix(2,2)); b=output[0].get_pixmap(matrix=pymupdf.Matrix(2,2)); assert a.samples==b.samples and len(set(a.samples))>1
  for i in range(1,output.xref_length()):
    if output.xref_is_stream(i):
      assert b'SYNTHETIC_2' not in output.xref_stream(i) and b'53594E5448455449435F32' not in output.xref_stream(i)
`,join(dir,'source.pdf'),join(dir,'result.pdf')])
  } finally {await rm(dir,{recursive:true,force:true})}
  await audit.assertPrivate(baseline)
  await page.getByRole('button',{name:'Start over',exact:true}).click(); await audit.assertClean()
})
