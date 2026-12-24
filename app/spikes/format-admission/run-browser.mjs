import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, firefox, webkit } from '@playwright/test'
import { createServer } from 'vite'

const app = fileURLToPath(new URL('../..',import.meta.url))
const engines = { chromium, firefox, webkit }
const name = process.argv[2] ?? 'chromium'
assert.ok(Object.hasOwn(engines,name) && process.argv.length <= 3,'Usage: node run-browser.mjs [chromium|firefox|webkit]')
const expected = new Map([['rtf.pdf',['Grüße','Second line']],['odt.pdf',['Grüße & hello','Second paragraph']],
  ['ods.pdf',['Product | Color','Chair | Blue']],['odp.pdf',['Slide One','Hello','Slide Two','Grüße']],
  ['epub.pdf',['Two','Second','One','First & final']],['one.pdf',['First','Grüße']],['two.pdf',['Second']]])
const server = await createServer({root:app,configFile:false,server:{ host:'127.0.0.1',port:0,hmr:false }})
const tmp = await mkdtemp(path.join(tmpdir(),'format-browser-'))
try {
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const browser = await engines[name].launch({executablePath:name==='chromium'?process.env.PDF_TOOLS_CHROMIUM_PATH:undefined})
  try {
    const context = await browser.newContext({acceptDownloads:true,serviceWorkers:'block'})
    const page = await context.newPage()
    let converting = false
    const denied = []
    await page.route('**/*',route => {
      const request = route.request()
      if (!converting && request.method()==='GET' && new URL(request.url()).origin===origin) return route.continue()
      denied.push(request.method() + ' ' + new URL(request.url()).origin)
      return route.abort()
    })
    await page.goto(origin+'/spikes/format-admission/probe.html')
    await page.evaluate(async () => { window.formatProbe = await import('/spikes/format-admission/browser-probe.mjs') })
    converting = true
    assert.deepEqual(await page.evaluate(() => window.formatProbe.refusals()),[true,true,true,true])
    const filenames = await page.evaluate(async () => {
      window.outputs = await window.formatProbe.outputs()
      return [...window.outputs.keys()]
    })
    assert.deepEqual(filenames,[...expected.keys()])
    for (const filename of filenames) {
      await page.evaluate(filename => {
        const link = document.querySelector('#result')
        link.href = URL.createObjectURL(new Blob([window.outputs.get(filename)],{type:'application/pdf'}))
        link.download = filename; link.hidden = false
      },filename)
      const downloading = page.waitForEvent('download')
      await page.getByRole('link',{name:'Download synthetic result'}).click()
      const file = path.join(tmp,filename)
      await (await downloading).saveAs(file)
      await page.evaluate(() => {
        const link = document.querySelector('#result'); URL.revokeObjectURL(link.href); link.removeAttribute('href'); link.hidden=true
      })
      assert.match(execFileSync('pdfinfo',[file],{encoding:'utf-8'}),/^Pages:\s+1\s*$/m)
      const text = execFileSync('pdftotext',['-enc','UTF-8',file,'-'],{encoding:'utf-8'}).trim().split(/\s*\n\s*/u).filter(Boolean)
      assert.deepEqual(text,expected.get(filename))
    }
    assert.deepEqual(denied,[])
    console.log(JSON.stringify({engine:name,version:browser.version(),downloaded:filenames,refusals:4,blockedRequests:denied.length}))
  } finally { await browser.close() }
} finally { await server.close(); await rm(tmp,{recursive:true,force:true}) }
