import { test, expect } from '@playwright/test'
import { PDFDocument, degrees } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installPrivacyAudit } from './helpers/privacyAudit'

async function fixture() {
  const pdf = await PDFDocument.create()
  for (let i=1;i<=9;i++) {
    const page=pdf.addPage([180 + 2*i,220+3*i])
    page.drawText(`PHYSICAL PAGE ${i}`,{x:25,y:120,size:12})
    page.setRotation(degrees(i%4*90))
  }
  const bytes = Buffer.from(await pdf.save())
  const oneSizes: number[] = []
  for (let i=0;i<9;i++) {
    const single=await PDFDocument.create({updateMetadata:false})
    single.addPage((await single.copyPages(pdf,[i]))[0])
    oneSizes.push((await single.save()).length)
  }
  return {bytes, limit:Math.max(...oneSizes)+50}
}

test('size split checks actual bytes, reports ranges and preserves page order in independent ZIP/PDF readback', async ({page,context}) => {
  const audit=await installPrivacyAudit(page,context,'split')
  await page.goto('split/')
  const baseline=await audit.snapshot()
  const {bytes,limit}=await fixture()
  await page.locator('input[type=file]').setInputFiles({name:'size-limit.pdf',mimeType:'application/pdf',buffer:bytes})
  await page.getByText('Maximum file size',{exact:true}).click()
  const field=page.getByLabel('Maximum bytes per PDF')
  const run=page.getByRole('button',{name:'Split PDF',exact:true})
  await expect(page.getByText(/exact part count is determined during processing/)).toBeVisible()
  const opened=await page.evaluate(()=>window.privacyAudit.workerVerbosity.length)
  expect(opened).toBeGreaterThan(0)
  for(const value of ['2','20','200000','0'])await field.fill(value)
  await expect(page.getByText('Enter a whole number from 1 to 52428800 bytes.')).toBeVisible()
  await expect(run).toBeDisabled()
  expect(await page.evaluate(()=>window.privacyAudit.workerVerbosity.length)).toBe(opened)
  await field.fill('1')
  await run.click()
  await expect(page.getByRole('alert')).toContainText(/Page 1 alone needs \d+ bytes, above the 1-byte limit/)
  await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
  await page.getByRole('button',{name:'Review settings'}).click()
  await field.fill(String(limit))
  await expect(page.getByText(/exact part count is determined during processing/)).toBeVisible()
  await run.click()
  const receipts=page.getByRole('region',{name:'Verified PDF parts'})
  await expect(receipts).toBeVisible()
  const labels=await receipts.getByRole('listitem').allTextContents()
  expect(labels.length).toBeGreaterThan(1)
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Download /}).click()])
  const dir=await mkdtemp(join(tmpdir(),'split-size-'))
  try {
    await writeFile(join(dir,'source.pdf'),bytes)
    await download.saveAs(join(dir,'output.zip'))
    execFileSync('python3',['-c',`
import pymupdf,zipfile,sys,json
source=pymupdf.open(sys.argv[1]); limit=int(sys.argv[3]); receipts=json.loads(sys.argv[4])
seen=0
with zipfile.ZipFile(sys.argv[2]) as output:
    assert output.testzip() is None
    assert len(output.namelist()) == len(receipts)
    for i,name in enumerate(output.namelist()):
        data=output.read(name)
        assert len(data) <= limit
        assert receipts[i] == f"{name} · Pages {seen+1}–{seen+len(pymupdf.open(stream=data,filetype='pdf'))} · {len(data)} bytes"
        with pymupdf.open(stream=data,filetype='pdf') as part:
            for dst in part:
                src=source[seen]
                assert dst.rotation == src.rotation
                assert dst.mediabox == src.mediabox
                assert dst.get_text() == src.get_text() == f"PHYSICAL PAGE {seen+1}\\n"
                seen+=1
assert seen==len(source)
`,join(dir,'source.pdf'),join(dir,'output.zip'),String(limit),JSON.stringify(labels)],{stdio:'pipe'})
  } finally {await rm(dir,{recursive:true,force:true})}
  await audit.assertPrivate(baseline)
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await audit.assertClean()
})

for (const item of [
  { path:'de/split/', mode:'Maximale Dateigröße', field:'Maximale Größe pro PDF (Byte)', action:'PDF teilen', invalid:'Gib eine ganze Zahl zwischen 1 und 52428800 Byte ein.', oversized:/Seite 1 allein benötigt \d+ Byte/ },
  { path:'es/split/', mode:'Tamaño máximo de archivo', field:'Máximo de bytes por PDF', action:'Dividir PDF', invalid:'Introduce un número entero entre 1 y 52428800 bytes.', oversized:/La página 1 por sí sola necesita \d+ bytes/ },
]) {
  test(`size split configuration and failure stay localized (${item.path})`,async ({page})=>{
    await page.goto(item.path)
    const {bytes}=await fixture()
    await page.locator('input[type=file]').setInputFiles({name:'synthetic.pdf',mimeType:'application/pdf',buffer:bytes})
    await page.getByText(item.mode,{exact:true}).click()
    await page.getByLabel(item.field).fill('0')
    await expect(page.getByText(item.invalid)).toBeVisible()
    await page.getByLabel(item.field).fill('1')
    await page.getByRole('button',{name:item.action,exact:true}).click()
    await expect(page.getByRole('alert')).toContainText(item.oversized)
  })
}
