// Run only against the isolated loopback research build, with invented bytes.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { PDFDocument } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
if(process.env.PDF_TOOLS_REVIEW_RESEARCH!=='1')throw new Error('Explicit local synthetic review research enablement required.')
const origin='http://127.0.0.1:4179'
const browser=await chromium.launch(process.env.PDF_REVIEW_CHROMIUM?{executablePath:process.env.PDF_REVIEW_CHROMIUM}: {})
try{
 const page=await browser.newPage({acceptDownloads:true});const outside=[]
 await page.route('**/*',route=>{if(new URL(route.request().url()).origin!==origin){outside.push(route.request().url());return route.abort()}return route.continue()})
 const d=await PDFDocument.create();d.addPage([200,300]).drawText('Synthetic local note page');const original=await d.save()
 await page.goto(`${origin}/research/review-comments/index.html`)
 await page.locator('#source').setInputFiles({name:'invented.pdf',mimeType:'application/pdf',buffer:Buffer.from(original)})
 await page.getByText('1 page(s), ready for synthetic review').waitFor()
 await page.locator('#author').fill('Invented reviewer');await page.locator('#contents').fill('First synthetic note')
 await page.locator('#add').click();await page.getByText('Page 1: Invented reviewer: First synthetic note').waitFor()
 await page.locator('#contents').fill('Second synthetic note');await page.locator('#x').fill('50');await page.locator('#add').click()
 async function download(){await page.locator('#confirm').check();const pending=page.waitForEvent('download');await page.locator('#save').click();const dl=await pending;assert.equal(dl.suggestedFilename(),'reviewed-copy.pdf');await page.getByText('Review copy prepared; verify it in an independent PDF viewer.').waitFor();return readFile(await dl.path())}
 const reviewed=await download();page.once('dialog',dialog=>dialog.accept());await page.locator('#notes li').first().getByRole('button').click();assert.equal(await page.locator('#notes li').count(),1);const removed=await download();assert.deepEqual(outside,[])
 execFileSync('python3',['-c',`import sys,json,base64,fitz
raw=json.load(sys.stdin);docs=[fitz.open(stream=base64.b64decode(raw[k]),filetype='pdf') for k in ('original','reviewed','removed')]
assert [[a.info['content'] for a in d[0].annots()] for d in docs]==[[],['First synthetic note','Second synthetic note'],['Second synthetic note']]
assert len({d[0].read_contents() for d in docs})==1
assert len({d[0].get_pixmap(annots=False).samples for d in docs})==1`],{input:JSON.stringify(Object.fromEntries(Object.entries({original,reviewed,removed}).map(([k,v])=>[k,Buffer.from(v).toString('base64')])))} )
 console.log('Isolated Chromium candidate: selected invented PDF; two notes downloaded; one explicitly removed and redownloaded; independent page content and annotation verification passed; zero off-origin requests.')
}finally{await browser.close()}
