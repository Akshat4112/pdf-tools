import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPptxSlideGraph } from './pptx-slide-graph.mjs'

const png = marker => Uint8Array.from([137,80,78,71,13,10,26,10,marker])
const item = marker => ({ png: png(marker), picture: { x: 10, y: 20, width: 100, height: 200 } })
const text = (graph, name) => new TextDecoder().decode(graph.parts.get(name))
const one = buildPptxSlideGraph([item(3)])

test('one slide generates only its own graph and MIME entries', () => {
  assert.equal(one.parts.size, 5)
  assert.deepEqual([...one.slideContentTypes.keys()], ['/ppt/slides/slide1.xml'])
  assert.deepEqual(one.imageDefault, {extension:'png', contentType:'image/png'})
  assert.match(text(one,'ppt/presentation.xml'), /<p:sldId id="256" r:id="rId2"\/>/)
  assert.match(text(one,'ppt/_rels/presentation.xml.rels'), /Id="rId2"[^>]+Target="slides\/slide1.xml"/)
})

test('five reordered images resolve in sequence through the slide graph', () => {
  const order = [5,3,1,4,2]
  const graph = buildPptxSlideGraph(order.map(item))
  assert.equal(graph.parts.size, 17)
  assert.equal(graph.slideContentTypes.size, 5)
  for (const [i, marker] of order.entries()) {
    const n=i+1
    assert.match(text(graph,'ppt/presentation.xml'),new RegExp('id="'+(256+i)+'" r:id="rId'+(n+1)+'"'))
    assert.match(text(graph,'ppt/slides/slide'+n+'.xml'), /<a:blip r:embed="rId2"\/>/)
    assert(text(graph,'ppt/slides/_rels/slide'+n+'.xml.rels').includes('Target="../media/image'+n+'.png"'))
    assert.deepEqual(graph.parts.get('ppt/media/image'+n+'.png'),png(marker))
  }
})

test('one picture and supplied geometry, with no text shape', () => {
  const slide=text(one,'ppt/slides/slide1.xml')
  assert.equal([...slide.matchAll(/<p:pic>/g)].length,1)
  assert(!/<a:t\b|<p:sp[ >]/.test(slide))
  assert.match(slide, /<a:off x="10" y="20"\/><a:ext cx="100" cy="200"\/>/)
})

test('validates input count, slide dimensions and image format', () => {
  assert.throws(()=>buildPptxSlideGraph([]), /1 to 300/)
  assert.throws(()=>buildPptxSlideGraph(Array(301).fill(item(1))), /1 to 300/)
  assert.throws(()=>buildPptxSlideGraph([item(1)],{width:0,height:2000000}), /slide size/)
  assert.throws(()=>buildPptxSlideGraph([{...item(1),png:Uint8Array.of(1)}]), /PNG/)
})

test('accepts edge-aligned geometry and rejects even one EMU of overflow', () => {
  const slide={width:2000000,height:1000000}
  const picture={x:1900000,y:800000,width:100000,height:200000}
  const graph=buildPptxSlideGraph([{...item(1),picture}],slide)
  assert.match(text(graph,'ppt/presentation.xml'), /cx="2000000" cy="1000000"/)
  for(const x of [1900001, -1, 0.5, Number.MAX_SAFE_INTEGER]) {
    assert.throws(()=>buildPptxSlideGraph([{...item(1),picture:{...picture,x}}],slide), /outside/)
  }
})

test('owned shell opt-in adds one internal properties link without changing slide IDs or bytes', () => {
  const slides = [5,3,1,4,2].map(item)
  const original = buildPptxSlideGraph(slides)
  const withProperties = buildPptxSlideGraph(slides, undefined, {linkPresentationProperties:true})
  const path = 'ppt/_rels/presentation.xml.rels'
  const link = '<Relationship Id="rIdPresProps" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps" Target="presProps.xml"/>'
  const joined = text(withProperties,path)
  assert.equal(joined.split(link).length,2)
  assert.equal(joined.replace(link,''),text(original,path))
  for (const [part, data] of original.parts) {
    if (part !== path) assert.deepEqual(withProperties.parts.get(part),data)
  }
  assert.equal(withProperties.parts.size,original.parts.size)
  assert.deepEqual(withProperties.slideContentTypes,original.slideContentTypes)
})
