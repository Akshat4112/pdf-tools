/** Only self-authored fixed fixtures; not a new parser or converter route. */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { simpleRtf, simpleOdf, reflowPdf, odfNamespaces, odfManifest } from '../format-admission/limited-text.mjs'
import { odf, p, pack } from '../format-admission/fixtures.mjs'

const output = process.argv[2]
assert(output, 'Pass a temporary output directory')
mkdirSync(output, {recursive:true})
const encode = value => new TextEncoder().encode(value)
const digest = value => createHash('sha256').update(value).digest('hex')
const paragraphs = Array.from({length:24}, (_,i) => `Paragraph ${String(i+1).padStart(2,'0')} contains our fictional report. ` + 'Plain text in a controlled document is reconstructed without preserving original layout.')
const rtf = body => encode('{\\rtf1\\ansi\\ansicpg1252 ' + body + '}')
const text = paragraphs.join('\\par ')
const positive = [
  ['rtf',rtf(text),() => simpleRtf(rtf(text)),paragraphs],
  ['odt',odf('odt',paragraphs.map(p).join('')),() => simpleOdf('odt',odf('odt',paragraphs.map(p).join(''))),paragraphs]
]
const failures = [
  ['rtf_style',rtf('\\b Bold'),b=>simpleRtf(b)],
  ['rtf_unicode_control',rtf('\\u945?'),b=>simpleRtf(b)],
  ['rtf_other_codepage',encode('{\\rtf1\\ansi\\ansicpg1251 Text}'),b=>simpleRtf(b)],
  ['rtf_object_declared',rtf('\\object INERT_OBJECT_MARKER'),b=>simpleRtf(b)],
  ['rtf_25_paragraphs',rtf([...paragraphs,'One more'].join('\\par ')),b=>simpleRtf(b)],
  ['odt_styled',odf('odt','<text:p text:style-name="Heading">Title</text:p>'),b=>simpleOdf('odt',b)],
  ['odt_list',odf('odt','<text:list><text:list-item><text:p>One</text:p></text:list-item></text:list>'),b=>simpleOdf('odt',b)],
  ['odt_table',odf('odt','<table:table table:name="Simple"><table:table-row><table:table-cell><text:p>One</text:p></table:table-cell></table:table-row></table:table>'),b=>simpleOdf('odt',b)],
  ['odt_25_paragraphs',odf('odt',[...paragraphs,'One more'].map(p).join('')),b=>simpleOdf('odt',b)],
  ['odt_compressed',pack([['mimetype','application/vnd.oasis.opendocument.text'],['META-INF/manifest.xml',odfManifest('application/vnd.oasis.opendocument.text')],['content.xml',`<office:document-content${odfNamespaces}><office:body><office:text><text:p>Plain text</text:p></office:text></office:body></office:document-content>`]],6),b=>simpleOdf('odt',b)],
  ['odt_nonlatin_pdf',odf('odt',p('Greek alpha α')),async b=>reflowPdf(await simpleOdf('odt',b))]
]
let attempts=0
globalThis.fetch = () => {attempts++; throw new Error('network forbidden in fixture probe')}
const receipt={accepted:{},refused:{},mock_fetch_attempts:0,node:process.version}
for(const [kind,source,parse,expected] of positive){
  const blocks=await parse()
  assert.deepEqual(blocks,expected)
  const pdf=await reflowPdf(blocks)
  writeFileSync(join(output,'fixture.'+kind),source)
  writeFileSync(join(output,kind+'.pdf'),pdf)
  receipt.accepted[kind]={source_sha256:digest(source),pdf_sha256:digest(pdf),paragraphs:blocks.length}
}
for(const [name,source,fn] of failures){
  await assert.rejects(async()=>fn(source))
  receipt.refused[name]={source_sha256:digest(source),output_written:false}
}
assert.equal(attempts,0)
writeFileSync(join(output,'node.json'),JSON.stringify(receipt,null,2))
