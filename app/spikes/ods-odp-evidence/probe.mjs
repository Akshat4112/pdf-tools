/** Fixed authored inputs only; no new parser or production converter. */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { simpleOdf, reflowPdf } from '../format-admission/limited-text.mjs'
import { odf, p, row, sheet, slide } from '../format-admission/fixtures.mjs'
const output = process.argv[2]
assert(output, 'Pass an empty temporary evidence output directory')
mkdirSync(output,{recursive:true})
const digest = value=>createHash('sha256').update(value).digest('hex')
const rows=[['Item','Display text','Count text'],...Array.from({length:23},(_,i)=>[`Item ${i+1}`,`Code ${String(i+1).padStart(3,'0')}`,String(i+1).padStart(4,'0')])]
const slides=[['First slide','First text','Second detail'],['Second slide','Another text'],['Third slide','Final text']]
const ods=odf('ods',sheet(rows.map(r=>row(...r)).join('')))
const odp=odf('odp',slides.map(([name,...lines])=>slide(name,lines.map(p).join(''))).join(''))
const positives=[['ods',ods,rows.map(r=>r.join(' | '))],['odp',odp,slides.flat()]]
// Only benign ordinary representation alternatives outside the fixture grammar.
const refusals=[
 ['ods_numeric','ods',sheet('<table:table-row><table:table-cell office:value-type="float" office:value="12"><text:p>12</text:p></table:table-cell></table:table-row>')],
 ['ods_formula','ods',sheet('<table:table-row><table:table-cell table:formula="of:=1+1" office:value-type="float" office:value="2"><text:p>2</text:p></table:table-cell></table:table-row>')],
 ['ods_repeated_cell','ods',sheet('<table:table-row><table:table-cell table:number-columns-repeated="2" office:value-type="string"><text:p>Text</text:p></table:table-cell></table:table-row>')],
 ['ods_second_sheet','ods',sheet(row('One'))+sheet(row('Two')).replace('Sheet1','Sheet2')],
 ['ods_25_rows','ods',sheet([...rows,['More','Text','0000']].map(r=>row(...r)).join(''))],
 ['odp_shifted_frame','odp',slide('First slide',p('Text')).replace('svg:x="1cm"','svg:x="2cm"')],
 ['odp_second_frame','odp',slide('First slide',p('Text')).replace('</draw:page>','<draw:frame svg:x="2cm" svg:y="2cm" svg:width="10cm" svg:height="3cm"><draw:text-box><text:p>Second frame</text:p></draw:text-box></draw:frame></draw:page>')],
 ['odp_shape','odp',slide('First slide',p('Text')).replace('</draw:page>','<draw:rect svg:x="1cm" svg:y="1cm" svg:width="2cm" svg:height="2cm"/></draw:page>')],
 ['odp_notes','odp',slide('First slide',p('Text')).replace('</draw:page>','<presentation:notes>Notes</presentation:notes></draw:page>')]
]
let attempts=0
globalThis.fetch=()=>{attempts++;throw new Error('network forbidden in fixture proof')}
const result={accepted:{},refused:{},mock_fetch_attempts:0,node:process.version}
for(const [kind,source,expected] of positives){
 const extracted=await simpleOdf(kind,source)
 assert.deepEqual(extracted,expected)
 const pdf=await reflowPdf(extracted)
 writeFileSync(join(output,'fixture.'+kind),source)
 writeFileSync(join(output,kind+'.pdf'),pdf)
 result.accepted[kind]={source_sha256:digest(source),pdf_sha256:digest(pdf),output_text_blocks:expected.length}
}
for(const [name,kind,body] of refusals){
 const fixture=odf(kind,body)
 await assert.rejects(()=>simpleOdf(kind,fixture))
 result.refused[name]={source_sha256:digest(fixture),output_written:false}
}
assert.equal(attempts,0)
writeFileSync(join(output,'node.json'),JSON.stringify(result,null,2))
