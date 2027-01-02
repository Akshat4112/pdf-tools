import {createRequire} from 'node:module'
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {renderLiteralBlocks,parseLiteralBlocks} from './literal.mjs'

const modules = process.argv[2]
if(!modules || process.argv.length!==3) throw Error('Pass already-installed locked app/node_modules path only')
const require=createRequire(resolve(modules,'synthetic-probe.cjs'))
const pdfLib=require('pdf-lib')
const pkg=require('pdf-lib/package.json')
if(pkg.version!=='1.17.1') throw Error('Exact reviewed PDF-lib version required')
const dir=mkdtempSync(join(tmpdir(),'pt-html-pdflib-'))
const hash=data=>createHash('sha256').update(data).digest('hex')
const assert=(ok,msg)=>{if(!ok) throw Error(msg)}
const cases=[
  {name:'literal',source:'<h1>Test heading</h1>\n<h2>Second heading</h2><p>A &amp; B &lt;demo&gt;</p><p>&quot;Quote&quot; &apos;note&apos; &amp;lt;</p>',
   expected:[['Test heading','Second heading','A & B <demo>','"Quote" \'note\' &lt;']],sizes:[[20,16,11,11]]},
  {name:'pagination',source:'<h1>First page</h1>'+Array.from({length:20},(_,i)=>'<p>Row '+String(i+1).padStart(2,'0')+'</p>').join(''),
   expected:[['First page',...Array.from({length:19},(_,i)=>'Row '+String(i+1).padStart(2,'0'))],['Row 20']],sizes:[[20,...Array(19).fill(11)],[11]]}
]
const bad={
  script_marker:'<script>INERT MARKER</script>',
  script_nested:'<p>Text<script>INERT MARKER</script></p>',
  stylesheet:'<link rel="stylesheet" href="https://example.invalid/x">',
  remote_image:'<img src="https://example.invalid/x">',
  attributes:'<p class="test">Text</p>',
  event_attribute:'<p onclick="INERT MARKER">Text</p>',
  url_link:'<a href="https://example.invalid/x">Text</a>',
  comment:'<!-- marker --><p>Text</p>',
  doctype:'<!DOCTYPE html><p>Text</p>',
  nested:'<p><b>Text</b></p>',
  unbalanced:'<p>Text</h1>',
  trailing:'<p>Text</p>junk',
  numeric_entity:'<p>&#60;</p>',
  unknown_entity:'<p>&custom;</p>',
  nonascii:'<p>Grüße</p>',
  whitespace:'<p>Text  text</p>',
  multiline:'<p>Text\ntext</p>',
  empty:' ',
  wide:'<p>'+'W'.repeat(100)+'</p>',
  pages:Array(41).fill('<p>Row</p>').join(''),
  source:'<p>'+'x'.repeat(4096)+'</p>',
}
let fetchAttempts=0
const oldFetch=globalThis.fetch
globalThis.fetch=async()=>{fetchAttempts++;throw Error('network prohibited')}
const positive={}
const refusals={}
try {
  for(const item of cases) {
    const parsed=parseLiteralBlocks(item.source)
    assert(parsed.map(x=>x.text).join('\n')===item.expected.flat().join('\n'),'literal parse mismatch')
    const bytes=await renderLiteralBlocks(item.source,pdfLib)
    const repeat=await renderLiteralBlocks(item.source,pdfLib)
    assert(hash(bytes)===hash(repeat),'repeat not deterministic')
    const pdf=join(dir,item.name+'.pdf'), expectation=join(dir,item.name+'.json')
    writeFileSync(pdf,bytes,{flag:'wx'})
    writeFileSync(expectation,JSON.stringify({pages:item.expected,sizes:item.sizes}),{flag:'wx'})
    const independent=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./verify.py',import.meta.url)),pdf,expectation],{encoding:'utf8'}))
    positive[item.name]={source_sha256:hash(item.source),pdf_sha256:hash(bytes),repeat_byte_identical:true,independent}
  }
  for(const [name,source] of Object.entries(bad)) {
    try { await renderLiteralBlocks(source,pdfLib) }
    catch (e) { refusals[name]=String(e.message);continue }
    throw Error('Unexpected admission '+name)
  }
  assert(fetchAttempts===0,'node fetch attempted')
  console.log(JSON.stringify({scope:'synthetic browser-compatible literal text reconstruction; Node execution only',
    node:process.version,pdf_lib:pkg.version,fetch_attempts:fetchAttempts,positive,refusals},null,2))
} finally {
  globalThis.fetch=oldFetch
  rmSync(dir,{recursive:true,force:true})
}
