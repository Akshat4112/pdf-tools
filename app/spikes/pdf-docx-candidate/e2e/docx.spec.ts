import { expect,test } from '@playwright/test'
import { PDFDocument,StandardFonts,rgb } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { OVERLAY_FONT_BASE64 } from '../../../src/assets/overlayFont'
import { buildDocx } from '../../../prototypes/pdf-docx/package'
import { mkdtemp,readFile,rm,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve,join } from 'node:path'
import { execFileSync } from 'node:child_process'

const route='spikes/pdf-docx-candidate/index.html'
const repoPdf=(name:string)=>resolve('../fixtures/pdf',name)
const load=async(name:string)=>({name,mimeType:'application/pdf',buffer:await readFile(repoPdf(name))})
const simpleLines=[['Grüße aus Köln & <Text> Straße','Café – € and quotation'],['Second page: editable words']]
async function synthetic(kind:'simple'|'columns'|'white'|'too-many'|'boundary'|'offset'|'blank-tail'|'image-tail'='simple') {
  const pdf=await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  const font=kind==='simple'?await pdf.embedFont(Buffer.from(OVERLAY_FONT_BASE64,'base64'),{subset:true}):await pdf.embedFont(StandardFonts.Helvetica)
  if(kind==='simple') for(const lines of simpleLines){const page=pdf.addPage([612,792]);for(const [i,text] of lines.entries())page.drawText(text,{x:48,y:744-i*26,size:12,font})}
  else if(kind==='blank-tail'||kind==='image-tail'){
    pdf.addPage([612,792]).drawText('Supported first page',{x:48,y:744,font,size:12})
    const tail=pdf.addPage([612,792])
    if(kind==='image-tail'){
      const png=await pdf.embedPng(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC','base64'))
      tail.drawImage(png,{x:48,y:600,width:160,height:80})
    }
  }
  else if(kind==='too-many'||kind==='boundary') for(let i=0;i<(kind==='boundary'?20:21);i++)pdf.addPage([612,792]).drawText('Page '+(i+1),{x:48,y:744,font,size:12})
  else {
    const page=pdf.addPage([612,792]);page.drawText('Text',{x:48,y:744,font,size:12,color:kind==='white'?rgb(1,1,1):rgb(0,0,0)})
    if(kind==='columns')page.drawText('Right column',{x:350,y:744,font,size:12})
    if(kind==='offset')page.drawText('Second indented line',{x:160,y:718,font,size:12})
  }
  return {name:'generated-'+kind+'.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())}
}

const verifyDocx = async(output:string,source:string,expected:string[][],render:boolean)=>{
  execFileSync('python3',['-c',`
from docx import Document
import sys, json, zipfile, subprocess
output, source, expected = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])
with zipfile.ZipFile(output) as package:
    assert package.testzip() is None
    assert sorted(package.namelist()) == ['[Content_Types].xml','_rels/.rels','word/document.xml']
actual=Document(output)
assert [p.text for p in actual.paragraphs] == [line for page in expected for line in page]
assert not actual.tables and not actual.inline_shapes
n=0; starts=[]
for page in expected[:-1]:
    n+=len(page);starts.append(n)
assert [i for i,p in enumerate(actual.paragraphs) if p.paragraph_format.page_break_before]==starts
text = subprocess.check_output(['pdftotext','-layout','-enc','UTF-8',source,'-'],text=True)
assert [[line.strip() for line in page.splitlines() if line.strip()] for page in text.split('\\f') if page.strip()] == expected
`,output,source,JSON.stringify(expected)],{stdio:'pipe'})
  if(render){
    const folder=join(output,'..')
    execFileSync('python3',['-c',`
import pathlib,subprocess,shutil,sys,json,os
output=pathlib.Path(sys.argv[1]).resolve(); source=pathlib.Path(sys.argv[2]).resolve(); folder=pathlib.Path(sys.argv[3]).resolve()
renderer=shutil.which('libreoffice') or shutil.which('soffice');assert renderer
subprocess.run([renderer,'-env:UserInstallation='+(folder/'lo-profile').as_uri(),'--headless','--convert-to','pdf','--outdir',str(folder),str(output)],check=True,capture_output=True,timeout=45,env={**os.environ,'XDG_CACHE_HOME':str(folder/'cache')})
rendered=folder/(output.stem+'.pdf');assert rendered.is_file()
expected=subprocess.check_output(['pdftotext','-layout','-enc','UTF-8',str(source),'-'],text=True).split()
actual=subprocess.check_output(['pdftotext','-layout','-enc','UTF-8',str(rendered),'-'],text=True).split()
assert expected==actual,(expected,actual)
`,output,source,folder],{stdio:'pipe'})
  }
}

test('arbitrary newly generated text PDF opens as editable DOCX with exact paragraphs and explicit source page breaks',async({page,context})=>{
  // Reproduce browsers with stream readers but no async iterator.
  await page.addInitScript(()=>{Object.defineProperty(ReadableStream.prototype,Symbol.asyncIterator,{value:undefined,configurable:true})})
  const unexpected:string[]=[]
  await context.route('**/*',request=>{
    const r=request.request(),u=new URL(r.url())
    if(u.origin==='http://127.0.0.1:4187'&&r.method()==='GET') return request.continue()
    unexpected.push(r.method()+' '+u.origin);return request.abort()
  })
  const fixture=await synthetic()
  await page.goto(route)
  await page.getByLabel('Choose a PDF file').setInputFiles(fixture)
  await page.getByRole('button',{name:'Create DOCX'}).press('Enter')
  await expect(page.getByRole('heading',{name:'Verified editable DOCX'})).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link',{name:'Download DOCX'})).toBeFocused()
  const pending=page.waitForEvent('download');await page.keyboard.press('Enter');const download=await pending
  expect(download.suggestedFilename()).toBe('generated-simple.docx')
  const dir=await mkdtemp(join(tmpdir(),'docx-candidate-'))
  try{const source=join(dir,'source.pdf'),out=join(dir,'target.docx');await writeFile(source,fixture.buffer);await download.saveAs(out);await verifyDocx(out,source,simpleLines,true)}finally{await rm(dir,{recursive:true,force:true})}
  expect(unexpected).toEqual([])
})

test('ordinary corpus PDF with non-embedded font reconstructs all 15 independent source lines', async({page})=>{
  const fixture=await load('F-001-plain-text-3p.pdf')
  const expected=execFileSync('pdftotext',['-layout','-enc','UTF-8',repoPdf(fixture.name),'-'],{encoding:'utf8'}).split('\f').filter(p=>p.trim()).map(p=>p.split('\n').map(l=>l.trim()).filter(Boolean))
  expect(expected).toHaveLength(3);expect(expected.flat()).toHaveLength(15)
  await page.goto(route);await page.getByLabel('Choose a PDF file').setInputFiles(fixture);await page.getByRole('button',{name:'Create DOCX'}).click()
  await expect(page.getByRole('heading',{name:'Verified editable DOCX'})).toBeVisible()
  const pending=page.waitForEvent('download');await page.getByRole('link',{name:'Download DOCX'}).click();const download=await pending
  const dir=await mkdtemp(join(tmpdir(),'docx-f001-'))
  try{const out=join(dir,'result.docx');await download.saveAs(out);await verifyDocx(out,repoPdf(fixture.name),expected,false)}finally{await rm(dir,{recursive:true,force:true})}
})

test('fails closed for scans, images, complex columns, indentation, white text, annotations, rotated or protected input and limits',async({page})=>{
  await page.goto(route)
  const picker=page.getByLabel('Choose a PDF file'),create=page.getByRole('button',{name:'Create DOCX'}),link=page.getByRole('link',{name:'Download DOCX'})
  const negatives=[
    {file:await load('F-008-scan-like.pdf'),message:/no supported selectable text/},
    {file:await synthetic('blank-tail'),message:/no supported selectable text/},
    {file:await synthetic('image-tail'),message:/no supported selectable text|unsupported graphics/},
    {file:await load('F-007-image-page.pdf'),message:/unsupported graphics/},
    {file:await synthetic('columns'),message:/not supported single-column/},
    {file:await synthetic('offset'),message:/not supported single-column/},
    {file:await synthetic('white'),message:/unsupported graphics/},
    {file:await load('F-005-form-acroform.pdf'),message:/unsupported graphics/},
    {file:await load('F-004-rotated-pages.pdf'),message:/unsupported graphics/},
    {file:await load('F-010-encrypted-aes256.pdf'),message:/could not be reconstructed/},
    {file:await synthetic('too-many'),message:/could not be reconstructed/},
    {file:{name:'broken.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-not-valid')},message:/could not be reconstructed/},
  ]
  for(const {file,message} of negatives){await picker.setInputFiles(file);await create.click();await expect(page.getByRole('alert')).toHaveText(message);await expect(link).toHaveCount(0)}
  await picker.setInputFiles({name:'too-big.pdf',mimeType:'application/pdf',buffer:Buffer.alloc(2*1024*1024+1)})
  await expect(page.getByRole('alert')).toHaveText(/at most 2 MiB/);await expect(create).toBeDisabled();await expect(link).toHaveCount(0)
  await picker.setInputFiles(await synthetic());await create.click();await expect(link).toBeVisible()
})

test('cancel during pending PDF worker and during serialization, then retry same source without stale download',async({page,context})=>{
  await page.goto(route)
  const fixture=await synthetic(),create=page.getByRole('button',{name:'Create DOCX'}),cancel=page.getByRole('button',{name:'Cancel conversion'}),link=page.getByRole('link',{name:'Download DOCX'})
  await page.getByLabel('Choose a PDF file').setInputFiles(fixture)
  for(const pattern of ['**/assets/pdf.worker.min.mjs','**/assets/serializeWorker-*.js']){
    let entered=false,release!:()=>void
    const hold=new Promise<void>(resolve=>{release=resolve})
    await context.route(pattern,async request=>{entered=true;await hold;await request.continue().catch(()=>undefined)},{times:1})
    try{await create.click();await expect.poll(()=>entered).toBe(true);await expect(cancel).toBeFocused();await cancel.press('Enter');await expect(create).toBeFocused();await expect(page.getByRole('status')).toContainText('cancelled');await expect(link).toHaveCount(0)}finally{release()}
  }
  await expect(page.getByText('Selected: generated-simple.pdf')).toBeVisible();await create.press('Enter');await expect(link).toBeVisible()
  const pending=page.waitForEvent('download');await link.click();const downloaded=await pending
  const dir=await mkdtemp(join(tmpdir(),'docx-retry-'))
  try{const source=join(dir,'source.pdf'),out=join(dir,'result.docx');await writeFile(source,fixture.buffer);await downloaded.saveAs(out);await verifyDocx(out,source,simpleLines,false)}finally{await rm(dir,{recursive:true,force:true})}
})

test('independent package verification refuses a tampered worker result without offering a download',async({page})=>{
  await page.addInitScript(()=>{
    const OriginalWorker=globalThis.Worker
    class DamagedWorker extends OriginalWorker {
      constructor(scriptURL:string|URL,options?:WorkerOptions){super(scriptURL,options);if(String(scriptURL).includes('serializeWorker-'))this.addEventListener('message',event=>{
        if(event.data?.ok&&event.data.bytes instanceof Uint8Array)event.data.bytes[0]^=0xff
      })}
    }
    globalThis.Worker=DamagedWorker
  })
  await page.goto(route);await page.getByLabel('Choose a PDF file').setInputFiles(await synthetic());await page.getByRole('button',{name:'Create DOCX'}).click()
  await expect(page.getByRole('alert')).toHaveText(/did not pass independent package and text verification/)
  await expect(page.getByRole('link',{name:'Download DOCX'})).toHaveCount(0)
})

test('admits a simple 20-page PDF and preserves all twenty source paragraphs and nineteen explicit breaks',async({page})=>{
  const fixture=await synthetic('boundary')
  await page.goto(route);await page.getByLabel('Choose a PDF file').setInputFiles(fixture);await page.getByRole('button',{name:'Create DOCX'}).click()
  await expect(page.getByRole('heading',{name:'Verified editable DOCX'})).toBeVisible()
  const pending=page.waitForEvent('download');await page.getByRole('link',{name:'Download DOCX'}).click();const downloaded=await pending
  const dir=await mkdtemp(join(tmpdir(),'docx-boundary-'))
  try{const source=join(dir,'source.pdf'),out=join(dir,'result.docx');await writeFile(source,fixture.buffer);await downloaded.saveAs(out);await verifyDocx(out,source,Array.from({length:20},(_,i)=>['Page '+(i+1)]),false)}finally{await rm(dir,{recursive:true,force:true})}
})

test('valid DOCX with same paragraph count but changed text is refused after independent reopening',async({page})=>{
  const changed=buildDocx([['Different content','Café – € and quotation'],['Second page: editable words']])
  await page.addInitScript(replacement=>{
    const OriginalWorker=globalThis.Worker
    class MismatchWorker extends OriginalWorker {
      constructor(scriptURL:string|URL,options?:WorkerOptions){super(scriptURL,options);if(String(scriptURL).includes('serializeWorker-'))this.addEventListener('message',event=>{
        if(event.data?.ok&&event.data.bytes instanceof Uint8Array)event.data.bytes=new Uint8Array(replacement)
      })}
    }
    globalThis.Worker=MismatchWorker
  },Array.from(changed))
  await page.goto(route);await page.getByLabel('Choose a PDF file').setInputFiles(await synthetic());await page.getByRole('button',{name:'Create DOCX'}).click()
  await expect(page.getByRole('alert')).toHaveText(/did not pass independent package and text verification/)
  await expect(page.getByRole('link',{name:'Download DOCX'})).toHaveCount(0)
})
