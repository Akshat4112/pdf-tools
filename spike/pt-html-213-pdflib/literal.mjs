// Browser-compatible pure literal-block parser + PDF-lib primitives.
// Offline synthetic research only; never inject input into any DOM.
const MAX_BYTES = 4096
const BLOCKS_PER_PAGE = 20
const MAX_PAGES = 2
const BOX = [595, 842]
const MARGIN = 48
const LINE_STEP = 37
const ENTITIES = Object.freeze({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"})
const SIZES = Object.freeze({h1:20,h2:16,p:11})

function fail(condition, reason) {
  if (!condition) throw new Error(reason)
}

export function parseLiteralBlocks(source) {
  fail(typeof source === 'string' && new TextEncoder().encode(source).length <= MAX_BYTES, 'source byte limit')
  // Only top-level complete literal blocks; no generic HTML parse, namespaces,
  // comments, attributes, nesting, or attribute/entity interpretation by a DOM.
  fail(/^[\x20-\x7e\r\n\t]*$/.test(source), 'non-ASCII source')
  const pattern = /\s*<(h1|h2|p)>([^<>]*)<\/\1>/gy
  const blocks = []
  let offset = 0
  while (offset < source.length && source.slice(offset).trim() !== '') {
    pattern.lastIndex = offset
    const match = pattern.exec(source)
    fail(match, 'outside literal block profile')
    const body = match[2]
    fail(!/[\r\n\t]/.test(body), 'block line break/control')
    fail(!/&(?!(?:amp|lt|gt|quot|apos);)/.test(body), 'unsupported entity')
    // Exactly one decoding pass; decoded markup-looking text stays text.
    const text = body.replace(/&(amp|lt|gt|quot|apos);/g, (_, key) => ENTITIES[key])
    fail(text.length && text.trim() === text && !/ {2}/.test(text), 'unsupported whitespace/empty block')
    blocks.push(Object.freeze({kind:match[1],text}))
    fail(blocks.length <= BLOCKS_PER_PAGE * MAX_PAGES, 'pagination limit')
    offset = pattern.lastIndex
  }
  fail(blocks.length > 0, 'empty input')
  return Object.freeze(blocks)
}

export async function renderLiteralBlocks(source, PDFLib) {
  const blocks = parseLiteralBlocks(source)
  const {PDFDocument,StandardFonts,rgb}=PDFLib
  const doc = await PDFDocument.create()
  // Fixed author metadata; no source URL, links, or attached content.
  doc.setCreator('Synthetic HTML literal-block probe')
  doc.setProducer('Synthetic HTML literal-block probe')
  const fixed = new Date('2026-01-01T00:00:00Z')
  doc.setCreationDate(fixed); doc.setModificationDate(fixed)
  const normal = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const prepared = blocks.map(block => {
    const font = block.kind==='p' ? normal : bold
    const size = SIZES[block.kind]
    fail(font.widthOfTextAtSize(block.text,size)<=BOX[0]-2*MARGIN,'measured line width')
    return {font,size,text:block.text}
  })
  for(let i=0;i<prepared.length;i+=BLOCKS_PER_PAGE) {
    const page=doc.addPage(BOX)
    for(const [j,row] of prepared.slice(i,i+BLOCKS_PER_PAGE).entries()) {
      page.drawText(row.text,{x:MARGIN,y:BOX[1]-MARGIN-20-j*LINE_STEP,font:row.font,size:row.size,color:rgb(0,0,0)})
    }
  }
  return doc.save({useObjectStreams:false,addDefaultPage:false,updateFieldAppearances:false})
}
