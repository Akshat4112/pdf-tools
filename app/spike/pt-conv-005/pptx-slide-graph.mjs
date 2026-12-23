const p = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const a = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const packageRelationships = 'http://schemas.openxmlformats.org/package/2006/relationships'
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const slideMime = 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml'
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]
const maxSlides = 300
const minSlideEmu = 914400
const maxSlideEmu = 51206400

const isEmu = value => Number.isSafeInteger(value) && value >= 0
const isSlideEmu = n => isEmu(n) && n >= minSlideEmu && n <= maxSlideEmu
const rel = (id, type, target) => '<Relationship Id="'+id+'" Type="'+r+'/'+type+'" Target="'+target+'"/>'
const rels = contents => xml+'<Relationships xmlns="'+packageRelationships+'">'+contents+'</Relationships>'
const ns = 'xmlns:p="'+p+'" xmlns:a="'+a+'" xmlns:r="'+r+'"'

function slideXml({ x, y, width, height }) {
  // A slide contains a single picture, not editable page text or shapes.
  const group = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'
  const picture = '<p:pic><p:nvPicPr><p:cNvPr id="2" name="PDF page image"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>'
    + '<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
    + '<p:spPr><a:xfrm><a:off x="'+x+'" y="'+y+'"/><a:ext cx="'+width+'" cy="'+height+'"/></a:xfrm>'
    + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>'
  return xml+'<p:sld '+ns+'><p:cSld><p:spTree>'+group+picture+'</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>'
}

/**
 * Generate the variable part graph for an image-only deck. Input PNGs are the
 * renderer's already-verified output. Input order is the requested slide order.
 * This is not a full package: the caller supplies the trusted shell, including
 * slideMaster1, its blank slideLayout7, theme, root relationship and content
 * types; merge the returned slide overrides and the PNG default into that shell.
 * Set linkPresentationProperties only when the shell supplies its fixed
 * ppt/presProps.xml part and declares the matching content type.
 */
export function buildPptxSlideGraph(slides, slide = { width: 12192000, height: 6858000 }, { linkPresentationProperties = false } = {}) {
  if (!Array.isArray(slides) || !slides.length || slides.length > maxSlides) throw new RangeError('Choose 1 to 300 slides')
  if (!slide || !isSlideEmu(slide.width) || !isSlideEmu(slide.height)) throw new RangeError('Invalid slide size')
  const parts = new Map()
  const slideContentTypes = new Map()
  const encoder = new TextEncoder()
  const put = (path, body) => parts.set(path, encoder.encode(body))
  const ids = [], presentationRels = [rel('rId1','slideMaster','slideMasters/slideMaster1.xml')]
  for (const [i, input] of slides.entries()) {
    const { png, picture } = input ?? {}
    if (!(png instanceof Uint8Array) || png.length <= pngSignature.length || !pngSignature.every((b, j) => png[j] === b)) {
      throw new TypeError('Expected generated PNG bytes')
    }
    const { x, y, width, height } = picture ?? {}
    if (![x, y, width, height].every(isEmu) || !width || !height || x > slide.width - width || y > slide.height - height) {
      throw new RangeError('Picture is outside the slide')
    }
    const n = i + 1
    const id = 'rId'+(n+1)
    ids.push('<p:sldId id="'+(255+n)+'" r:id="'+id+'"/>')
    presentationRels.push(rel(id, 'slide', 'slides/slide'+n+'.xml'))
    const path = 'ppt/slides/slide'+n+'.xml'
    put(path, slideXml(picture))
    put('ppt/slides/_rels/slide'+n+'.xml.rels', rels(rel('rId1','slideLayout','../slideLayouts/slideLayout7.xml')+rel('rId2','image','../media/image'+n+'.png')))
    parts.set('ppt/media/image'+n+'.png', png)
    slideContentTypes.set('/'+path, slideMime)
  }
  put('ppt/presentation.xml', xml+'<p:presentation '+ns+'><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
    + '<p:sldIdLst>'+ids.join('')+'</p:sldIdLst><p:sldSz cx="'+slide.width+'" cy="'+slide.height+'"/>'
    + '<p:notesSz cx="6858000" cy="9144000"/></p:presentation>')
  if (linkPresentationProperties === true) presentationRels.push(rel('rIdPresProps', 'presProps', 'presProps.xml'))
  put('ppt/_rels/presentation.xml.rels', rels(presentationRels.join('')))
  return { parts, slideContentTypes, imageDefault: { extension: 'png', contentType: 'image/png' } }
}
