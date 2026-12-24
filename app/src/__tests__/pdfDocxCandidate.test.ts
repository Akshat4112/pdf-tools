import { expect,test } from 'vitest'
import { unzipSync,strFromU8 } from 'fflate'
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { pageLines,type TextItem } from '../../prototypes/pdf-docx/lines'
import { buildDocx,DOCX_PARTS } from '../../prototypes/pdf-docx/package'
import { DOCX_LIMITS,validateParagraphs } from '../../prototypes/pdf-docx/policy'
import { checkOperators } from '../../prototypes/pdf-docx/extract'

const item=(str:string,x=48,y=744,width=30,direction='ltr',height=12):TextItem=>({str,dir:direction,transform:[12,0,0,12,x,y],width,height})
test('joins only nearby same-baseline runs and preserves visible simple Latin line order',()=>{
  expect(pageLines([item('Café'),item('Grüße',80,744),item('€ & <text>',48,718,100)],612,792)).toEqual(['Café Grüße','€ & <text>'])
})
test('refuses multi-column gaps, different line starts, out-of-order/overlap, rotated or RTL text',()=>{
  const rotated=item('A');rotated.transform=[0,12,-12,0,48,744]
  for(const rows of [[item('LEFT'),item('RIGHT',330)], [item('First'),item('Indented',120,718)],
    [item('First',48,700),item('Second',48,720)], [item('First'),item('Overlap',50)], [rotated], [item('rtl',48,744,30,'rtl')]]) {
    expect(()=>pageLines(rows,612,792)).toThrow(/single-column/)
  }
})
test('rejects unsupported script, replacement character, no visible text and outside page runs',()=>{
  for(const str of ['हिन्दी','العربية','Cafe\u0301','☀','\ufffd','x\u202ey'])expect(()=>pageLines([item(str)],612,792)).toThrow(/supported simple Latin/)
  expect(()=>pageLines([item(' ')],612,792)).toThrow(/OCR/)
  expect(()=>pageLines([item('outside',610,744,50)],612,792)).toThrow(/outside/)
  expect(()=>pageLines([item('outside',48,800)],612,792)).toThrow(/outside/)
  expect(()=>pageLines([item('valid')],DOCX_LIMITS.pagePoints+1,792)).toThrow(/geometry/)
})
test('checks text operations, refuses non-text content and hidden text color/mode',()=>{
  const list=(fnArray:number[],argsArray:unknown[][])=>({fnArray,argsArray} as Parameters<typeof checkOperators>[0])
  expect(checkOperators(list([OPS.beginText,OPS.setFillRGBColor,OPS.showText,OPS.endText],[[],['#000000'],[[{unicode:'Grüße'},{unicode:' '},{unicode:'€'}]],[]]),OPS)).toBe('Grüße€')
  for(const [op,args] of [[OPS.paintImageXObject,[]],[OPS.constructPath,[]],[OPS.setGState,[]],[OPS.setFillRGBColor,['#ffffff']],[OPS.setTextRenderingMode,[3]], [OPS.setTextRise,[5]]] as [number,unknown[]][]) {
    expect(()=>checkOperators(list([op],[args]),OPS)).toThrow(/unsupported graphics/)
  }
  expect(()=>checkOperators(list([OPS.showText],[[[{unicode:'\ufffd'}]]]),OPS)).toThrow(/supported simple Latin/)
})
test('owned DOCX package contains only the three required parts, escaped editable text and source page breaks',()=>{
  const parts=unzipSync(buildDocx([['Café & <text>'],['Second page']]))
  expect(Object.keys(parts).sort()).toEqual([...DOCX_PARTS].sort())
  const doc=strFromU8(parts['word/document.xml'])
  expect(doc).toContain('Café &amp; &lt;text&gt;')
  expect(doc).toContain('<w:pageBreakBefore/>')
  expect(doc.match(/<w:pageBreakBefore\/>/g)).toHaveLength(1)
  expect(doc).not.toContain('word/media')
  expect(strFromU8(parts['_rels/.rels'])).toContain('Target="word/document.xml"')
})
test('bounds all source pages, paragraphs and codepoints before allocating an output',()=>{
  expect(()=>buildDocx([])).toThrow(/page limit/)
  expect(()=>buildDocx([[]])).toThrow(/OCR/)
  expect(()=>buildDocx(Array.from({length:21},()=>['valid']))).toThrow(/page limit/)
  expect(()=>buildDocx([["a".repeat(DOCX_LIMITS.paragraphChars+1)]])).toThrow(/limits/)
  expect(()=>buildDocx([["A".repeat(1000),...Array(40).fill('B'.repeat(1000))]])).toThrow(/limits/)
  expect(()=>buildDocx([['Bad 😀']])).toThrow(/supported simple Latin/)
  expect(validateParagraphs([['A'],['B']])).toEqual({lines:2,chars:2})
})
