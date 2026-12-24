import { strToU8 } from 'fflate'
import { pack, p, odf, row, sheet, slide, epub } from './fixtures.mjs'
import { simpleRtf, simpleOdf, simpleEpub, simpleTextBatch, reflowPdf } from './limited-text.mjs'

// Synthetic-only browser diagnostics; no arbitrary file input.
export async function outputs() {
  const texts = new Map([
    ['rtf.pdf', await simpleRtf(strToU8("{\\rtf1\\ansi\\ansicpg1252 Gr\\'fc\\'dfe\\par Second line}"))],
    ['odt.pdf', await simpleOdf('odt',odf('odt',p('Grüße &amp; hello')+p('Second paragraph')))],
    ['ods.pdf', await simpleOdf('ods',odf('ods',sheet(row('Product','Color')+row('Chair','Blue'))))],
    ['odp.pdf', await simpleOdf('odp',odf('odp',slide('Slide One',p('Hello'))+slide('Slide Two',p('Grüße'))))],
    ['epub.pdf', await simpleEpub(epub())],
  ])
  const result = new Map()
  for (const [name,text] of texts) result.set(name,await reflowPdf(text))
  for (const [name,data] of await simpleTextBatch(pack([['one.txt','First\nGrüße'],['two.txt','Second']]))) result.set(name,data)
  return result
}
export async function refusals() {
  const jobs = [() => simpleTextBatch(pack([['../a.txt','x']])), () => simpleTextBatch(pack([['a.txt','z'.repeat(10000)]],9)),
    () => simpleOdf('odt',odf('odt','<text:p>Text <text:span>format</text:span></text:p>')),
    () => simpleEpub(epub({first:'<img src="https://example.invalid/x"/>'}))]
  return Promise.all(jobs.map(async job => { try { await job(); return false } catch { return true } }))
}
