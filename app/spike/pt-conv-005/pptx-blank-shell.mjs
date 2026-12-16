// Fixed, project-authored blank slide shell. No template or user PPTX is read.
const packageBase = 'http://schemas.openxmlformats.org/package/2006/'
const officeBase = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
const p = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const a = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const enc = new TextEncoder()
const ns = `xmlns:p="${p}" xmlns:a="${a}" xmlns:r="${officeBase.slice(0, -1)}"`
const master = 'ppt/slideMasters/slideMaster1.xml'
// Stable path expected by the slide graph; the suffix is not a layout count.
const layout = 'ppt/slideLayouts/slideLayout7.xml'
const properties = 'ppt/presProps.xml'
const theme = 'ppt/theme/theme1.xml'
const tree = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>'
const rels = (...entries) => `<Relationships xmlns="${packageBase}relationships">${entries.map(([id, type, target]) =>
  `<Relationship Id="${id}" Type="${officeBase}${type}" Target="${target}"/>`).join('')}</Relationships>`
const colors = { dk1: '000000', lt1: 'FFFFFF', dk2: '253348', lt2: 'F5F7FA', accent1: '365A89', accent2: '336F61',
  accent3: 'A65A30', accent4: '6C4A80', accent5: '405A63', accent6: '926237', hlink: '164B99', folHlink: '674180' }
const scheme = Object.entries(colors).map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join('')
const font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>'
const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
const colorMap = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"'
const mimeBase = 'application/vnd.openxmlformats-officedocument.'
const defaultType = (extension, mime) => `<Default Extension="${extension}" ContentType="${mime}"/>`
const overrideType = (path, mime) => `<Override PartName="/${path}" ContentType="${mime}"/>`

// Fresh bytes on each call so callers may transfer their copy without mutating defaults.
export function makeBlankPptxShell() {
  const parts = new Map(Object.entries({
    '_rels/.rels': rels(['rId1', 'officeDocument', 'ppt/presentation.xml']),
    [master]: `<p:sldMaster ${ns}><p:cSld name="Blank master">${tree}</p:cSld><p:clrMap ${colorMap}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels(['rId1', 'slideLayout', '../slideLayouts/slideLayout7.xml'], ['rId2', 'theme', '../theme/theme1.xml']),
    [layout]: `<p:sldLayout ${ns} type="blank" preserve="1"><p:cSld name="Blank layout">${tree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout7.xml.rels': rels(['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']),
    [properties]: `<p:presentationPr xmlns:p="${p}"/>`,
    [theme]: `<a:theme xmlns:a="${a}" name="Blank"><a:themeElements><a:clrScheme name="Blank">${scheme}</a:clrScheme><a:fontScheme name="Blank"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="Blank"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${[6350,12700,19050].map(w => `<a:ln w="${w}">${fill}</a:ln>`).join('')}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
  }).map(([path, value]) => [path, enc.encode(xml + value)]))
  const contentTypes = xml + `<Types xmlns="${packageBase}content-types">` +
    defaultType('rels', 'application/vnd.openxmlformats-package.relationships+xml') +
    defaultType('xml', 'application/xml') +
    overrideType('ppt/presentation.xml', mimeBase + 'presentationml.presentation.main+xml') +
    overrideType(master, mimeBase + 'presentationml.slideMaster+xml') +
    overrideType(layout, mimeBase + 'presentationml.slideLayout+xml') +
    overrideType(properties, mimeBase + 'presentationml.presProps+xml') +
    overrideType(theme, mimeBase + 'theme+xml') + '</Types>'
  return { parts, contentTypes }
}
