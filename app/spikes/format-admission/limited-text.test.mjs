import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { strToU8 } from 'fflate'
import { inspectStoredArchive, limits } from './archive.mjs'
import { simpleRtf, simpleOdf, simpleEpub, simpleTextBatch, reflowPdf } from './limited-text.mjs'

import { pack, p, odf, row, sheet, slide, epub } from './fixtures.mjs'

const readPdf = (bytes, expected) => {
  const temp = mkdtempSync(path.join(tmpdir(), 'format-probe-'))
  try {
    const file = path.join(temp, 'probe.pdf')
    writeFileSync(file, bytes)
    const info = execFileSync('pdfinfo', [file], { encoding:'utf-8' })
    assert.match(info, /^Pages:\s+1\s*$/m)
    const text = execFileSync('pdftotext',['-enc','UTF-8',file,'-'], { encoding:'utf-8' }).trim().split(/\s*\n\s*/u).filter(Boolean)
    assert.deepEqual(text, expected)
  } finally { rmSync(temp,{recursive:true,force:true}) }
}

test('RTF restricted Latin text and escaped CP1252 decode to independently opened PDF', async () => {
  const text = simpleRtf(strToU8("{\\rtf1\\ansi\\ansicpg1252 Gr\\'fc\\'dfe\\par Second line}"))
  assert.deepEqual(text, ['Grüße','Second line'])
  readPdf(await reflowPdf(text), text)
})
test('RTF layout, object, external field, unrecognized controls, Unicode escape rejected', () => {
  for(const s of ['{\\b Hi}', '\\fonttbl', '\\object', '\\field', '\\u1234?', '\\tab']) {
    assert.throws(() => simpleRtf(strToU8('{\\rtf1\\ansi\\ansicpg1252 ' + s + '}')), /unsupported/)
  }
  assert.throws(() => simpleRtf(new Uint8Array(limits.entryBytes+1)), /unsupported/)
})
test('ODT two paragraphs with escaped literal and Latin unicode reconstruct', async () => {
  const values = await simpleOdf('odt',odf('odt',p('Grüße &amp; hello')+p('Second paragraph')))
  assert.deepEqual(values,['Grüße & hello','Second paragraph'])
  readPdf(await reflowPdf(values),values)
})
test('ODS text-cell grid preserves reviewed row/column token order, not spreadsheet layout', async () => {
  const values = await simpleOdf('ods',odf('ods',sheet(row('Product','Color')+row('Chair','Blue'))))
  assert.deepEqual(values,['Product | Color','Chair | Blue'])
  readPdf(await reflowPdf(values),values)
})
test('ODP text-only slide list reconstructs in source slide order', async () => {
  const values = await simpleOdf('odp',odf('odp',slide('Slide One',p('Hello'))+slide('Slide Two',p('Grüße'))))
  assert.deepEqual(values,['Slide One','Hello','Slide Two','Grüße'])
  readPdf(await reflowPdf(values),values)
})
test('ODF refuses nonmatching format, complex layout, formula, shape, unknown XML and DTD', async () => {
  const bad = [['odt','<text:p><text:span>styled</text:span></text:p>'], ['ods',sheet('<table:table-row><table:table-cell table:formula="of:=1+1" office:value-type="float"><text:p>2</text:p></table:table-cell></table:table-row>')],
    ['odp','<draw:page draw:name="Slide One"><draw:rect/></draw:page>'], ['ods',sheet(row('ambiguous|pipe','no'))], ['odt','<!DOCTYPE x SYSTEM "https://example.invalid/x">'], ['odt',p('Avoid &external;')]]
  for (const [kind,body] of bad) await assert.rejects(simpleOdf(kind,odf(kind,body)), /unsupported/)
  await assert.rejects(simpleOdf('ods',odf('odt',p('one'))), /unsupported/)
})
test('EPUB follows explicit spine order rather than archive order; output opens', async () => {
  const values = await simpleEpub(epub())
  assert.deepEqual(values,['Two','Second','One','First & final'])
  readPdf(await reflowPdf(values),values)
})
test('EPUB refuses active media, script, external entities, unlisted file, unresolved or repeated spine or manifest', async () => {
  for (const input of [epub({first:'<script>bad</script>'}),epub({first:'<p>Text &external;</p>'}),
    epub({first:'<img src="https://example.invalid/x"/>'}),epub({extras:[['EPUB/evil.js','x']]}),
    epub({order:['c1','c1']}),epub({order:['c9','c1']}),epub({manifestExtra:'<item id="c1" href="chapter2.xhtml" media-type="application/xhtml+xml"/>'})]) {
    await assert.rejects(simpleEpub(input))
  }
})
test('Stored ZIP text batch admits only safe .txt entries, produces distinct PDF results', async () => {
  const out = await simpleTextBatch(pack([['one.txt','First\nGrüße'],['two.txt','Second']]))
  assert.deepEqual([...out.keys()],['one.pdf','two.pdf'])
  readPdf(out.get('one.pdf'),['First','Grüße']); readPdf(out.get('two.pdf'),['Second'])
})
test('ZIP rejects traversal, nested archives, directory or path for batch, unknown extension, duplicates', async () => {
  for(const entries of [[['../x.txt','ambiguous']], [['dir/x.txt','no']], [['/x.txt','no']], [['x.zip','nested']], [['x.pdf','no']], [['X.txt','one'],['x.txt','two']]]) {
    await assert.rejects(simpleTextBatch(pack(entries)))
  }
  await assert.rejects(simpleTextBatch(pack([['a.txt','valid'],['b.txt','bad\u0000']])))
})
test('ZIP rejects deflate before reading, aggregate and per-entry limits, counts and oversized input', async () => {
  const allowed = () => true
  for (const input of [pack([['a.txt','a'.repeat(10000)]],9), pack([['a.txt',new Uint8Array(limits.entryBytes+1)]]),
    pack(Array.from({length:4},(_,i) => [`a${i}.txt`,new Uint8Array(limits.entryBytes)])),
    pack(Array.from({length:limits.entries+1},(_,i)=>[`a${i}.txt`,'z'])),new Uint8Array(limits.archiveBytes+1)]) {
    await assert.rejects(inspectStoredArchive(input,allowed))
  }
})
test('ZIP independently checks local filename, CRC, and declared/actual size', async () => {
  const original = pack([['a.txt','abcdef']]);
  const view = new DataView(original.buffer,original.byteOffset,original.byteLength)
  const offset = 30 + view.getUint16(26,true) + view.getUint16(28,true)
  const corrupt = original.slice(); corrupt[offset] ^= 0xff
  const mismatch = original.slice(); mismatch[30] = 0x7a
  const size = original.slice(); new DataView(size.buffer).setUint32(22,0xffff,true)
  for(const mutated of [corrupt,mismatch,size,original.slice(0,-10)]) {
    await assert.rejects(inspectStoredArchive(mutated,()=>true))
  }
})
test('ZIP permits exact entry and aggregate lengths, rejects one byte more and unsafe metadata', async () => {
  const allowed = () => true
  const accepted = pack(Array.from({length:3},(_,i) => [`a${i}.txt`,new Uint8Array(limits.entryBytes).fill(97)]))
  const files = await inspectStoredArchive(accepted,allowed)
  assert.equal([...files.values()].reduce((acc,v)=>acc+v.length,0),limits.aggregateBytes)
  for(const entries of [[['dir/','x']], [['a.txt','valid'],['b.txt','']]]) {
    await assert.rejects(inspectStoredArchive(pack(entries),allowed))
  }
  const stored = pack([['a.txt','hello']])
  const central = new DataView(stored.buffer,stored.byteOffset,stored.byteLength).getUint32(stored.length-6,true)
  const symlink = stored.slice(), linkView = new DataView(symlink.buffer)
  linkView.setUint8(central+5,3); linkView.setUint32(central+38,0xa1ff0000,true)
  const encrypted = stored.slice(), encView = new DataView(encrypted.buffer)
  encView.setUint16(6,encView.getUint16(6,true)|1,true)
  encView.setUint16(central+8,encView.getUint16(central+8,true)|1,true)
  for(const modified of [symlink,encrypted]) await assert.rejects(inspectStoredArchive(modified,allowed))
})
test('PDF refuses unsupported text glyph, controls, oversized paragraphs or excessive page count', async () => {
  for (const paragraphs of [['漢字'],['a\x00b'],['X'.repeat(1000)], Array(65).fill('text')]) {
    await assert.rejects(reflowPdf(paragraphs))
  }
})
