import { zipSync, strToU8 } from 'fflate'
import { serializeTextWorksheet } from '../../spike/pt-conv-004/text-worksheet.mjs'
import { makeBlankPptxShell } from '../../spike/pt-conv-005/pptx-blank-shell.mjs'
import { buildPptxSlideGraph } from '../../spike/pt-conv-005/pptx-slide-graph.mjs'
import { packPptxParts } from '../../spike/pt-conv-005/pptx-package.mjs'

const HEADER='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const CT='http://schemas.openxmlformats.org/package/2006/content-types'
const REL='http://schemas.openxmlformats.org/package/2006/relationships'
const OFFICE='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const XLS='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const xml=s=>strToU8(HEADER+s)

// A fixed authored shell, never a document-derived template or import parser.
// The caller must pass the currently approved, immutable review snapshot.
export function packageReviewedWorkbook(review, view) {
  const rows=review.exportRows(view)
  if(rows===null) throw Error('current reviewed table required')
  const parts={
    '[Content_Types].xml':xml('<Types xmlns="'+CT+'"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels':xml('<Relationships xmlns="'+REL+'"><Relationship Id="rId1" Type="'+OFFICE+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml':xml('<workbook xmlns="'+XLS+'" xmlns:r="'+OFFICE+'"><sheets><sheet name="Reviewed text" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels':xml('<Relationships xmlns="'+REL+'"><Relationship Id="rId1" Type="'+OFFICE+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml':strToU8(serializeTextWorksheet(rows)),
  }
  // Exact fixed-name ZIP32 stored profile; cap payload before packaging.
  const projected=22+Object.entries(parts).reduce((sum,[name,content])=>sum+76+2*name.length+content.length,0)
  if(projected>1024*1024) throw Error('synthetic workbook budget exceeded')
  const bytes=zipSync(parts,{level:0,mtime:new Date(2000,0,1)})
  if(bytes.length!==projected||review.exportRows(view)!==rows) throw Error('stale or invalid reviewed workbook')
  return bytes
}

// Integrates the existing project-owned shell, image-only graph and exact
// stored ZIP budget; not a PPTX renderer/importer, no template input.
export function packageSnapshots(slides) {
  const shell=makeBlankPptxShell()
  const graph=buildPptxSlideGraph(slides,undefined,{linkPresentationProperties:true})
  const parts=new Map([...shell.parts,...graph.parts])
  const overrides=[...graph.slideContentTypes].map(([path,mime])=>'<Override PartName="'+path+'" ContentType="'+mime+'"/>').join('')
  parts.set('[Content_Types].xml',strToU8(shell.contentTypes.replace('</Types>','<Default Extension="png" ContentType="image/png"/>'+overrides+'</Types>')))
  return packPptxParts(parts,12*1024*1024)
}
