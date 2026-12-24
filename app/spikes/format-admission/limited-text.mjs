import { PDFDocument, StandardFonts } from 'pdf-lib'
import { inspectStoredArchive, limits } from './archive.mjs'

// Narrow spike grammar, NOT a general XML/RTF/Office parser. Only the exact
// element skeletons defined below are interpreted; everything else is refused.
const asciiDecoder = new TextDecoder('windows-1252')
const utf8Decoder = new TextDecoder('utf-8', { fatal: true })
const decode = bytes => utf8Decoder.decode(bytes)
const fail = () => { throw Error('unsupported format subset') }
const match = (str, prefix, suffix) => str.startsWith(prefix) && str.endsWith(suffix) && str.length > prefix.length + suffix.length
  ? str.slice(prefix.length, str.length - suffix.length) : fail()
const repeat = (str, regex) => {
  const items = []
  let offset = 0
  for (const m of str.matchAll(regex)) {
    if (m.index !== offset || items.length >= 24) fail()
    items.push(m)
    offset += m[0].length
  }
  if (!items.length || offset !== str.length) fail()
  return items
}
const textNode = s => {
  if (!s || s.length > 200 || /[<>\u0000-\u001f]/u.test(s) || /&(?!amp;|lt;|gt;|quot;|apos;)/u.test(s)) fail()
  const replacements = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  return s.replace(/&(amp|lt|gt|quot|apos);/gu, (_, name) => replacements[name])
}
const p = /<text:p>([^<]*)<\/text:p>/gu

export function simpleRtf(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > limits.entryBytes) fail()
  const body = match(asciiDecoder.decode(bytes), '{\\rtf1\\ansi\\ansicpg1252 ', '}')
  const paragraphs = body.split('\\par ')
  if (paragraphs.length > 24) fail()
  return paragraphs.map(line => {
    if (!line || line.length > 200 || !/^(?:[\x20-\x5b\x5d-\x7a\x7c\x7e]|\\'[\da-fA-F]{2})+$/u.test(line)) fail()
    return line.replace(/\\'([\da-fA-F]{2})/g, (_, hex) => asciiDecoder.decode(Uint8Array.of(parseInt(hex, 16))))
  })
}

const odfMimes = Object.freeze({ odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet', odp: 'application/vnd.oasis.opendocument.presentation' })
export const odfNamespaces = ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"' +
  ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"' +
  ' xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"' +
  ' xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"' +
  ' xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.2"'
export const odfManifest = mime => '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">' +
  '<manifest:file-entry manifest:full-path="/" manifest:media-type="' + mime + '" manifest:version="1.2"/>' +
  '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>'
export async function simpleOdf(format, bytes) {
  if (!Object.hasOwn(odfMimes, format)) fail()
  const files = await inspectStoredArchive(bytes, n => ['mimetype', 'content.xml', 'META-INF/manifest.xml'].includes(n))
  if (files.size !== 3 || !files.has('mimetype') || !files.has('content.xml') || !files.has('META-INF/manifest.xml') ||
      decode(files.get('mimetype')) !== odfMimes[format] || decode(files.get('META-INF/manifest.xml')) !== odfManifest(odfMimes[format])) fail()
  const kind = { odt: 'text', ods: 'spreadsheet', odp: 'presentation' }[format]
  const content = match(decode(files.get('content.xml')), `<office:document-content${odfNamespaces}><office:body><office:${kind}>`,
    `</office:${kind}></office:body></office:document-content>`)
  if (format === 'odt') return repeat(content, p).map(m => textNode(m[1]))
  if (format === 'ods') {
    const table = match(content, '<table:table table:name="Sheet1">', '</table:table>')
    return repeat(table, /<table:table-row>(.*?)<\/table:table-row>/gu).map(row =>
      repeat(row[1], /<table:table-cell office:value-type="string"><text:p>([^<]*)<\/text:p><\/table:table-cell>/gu)
        .map(cell => { const value = textNode(cell[1]); if (value.includes('|')) fail(); return value }).join(' | '))
  }
  // Text-only slide list in a new text layout, not slide rendering. Strict frame
  // markup avoids silently accepting images, masters, transforms, or shapes.
  return repeat(content, /<draw:page draw:name="([A-Za-z0-9 ]{1,40})"><draw:frame svg:x="1cm" svg:y="1cm" svg:width="10cm" svg:height="3cm"><draw:text-box>(.*?)<\/draw:text-box><\/draw:frame><\/draw:page>/gu)
    .flatMap(m => [m[1], ...repeat(m[2], p).map(value => textNode(value[1]))])
}

export const epubContainer = '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
export const epubMetadata = '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">synthetic-book</dc:identifier><dc:title>Fixture book</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata>'
export const epubPrefix = '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">' + epubMetadata + '<manifest>'
export const epubNav = '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="chapter2.xhtml">Two</a></li><li><a href="chapter1.xhtml">One</a></li></ol></nav></body></html>'
const epubNavItem = '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
export async function simpleEpub(bytes) {
  const files = await inspectStoredArchive(bytes, n => ['mimetype', 'META-INF/container.xml', 'EPUB/package.opf', 'EPUB/nav.xhtml'].includes(n) || /^EPUB\/chapter[1-9]\.xhtml$/.test(n))
  if (!files.has('mimetype') || !files.has('META-INF/container.xml') || !files.has('EPUB/package.opf') || !files.has('EPUB/nav.xhtml') ||
      decode(files.get('mimetype')) !== 'application/epub+zip' || decode(files.get('META-INF/container.xml')) !== epubContainer ||
      decode(files.get('EPUB/nav.xhtml')) !== epubNav) fail()
  const packageBody = match(decode(files.get('EPUB/package.opf')), epubPrefix + epubNavItem, '</spine></package>')
  const parts = packageBody.split('</manifest><spine>')
  if (parts.length !== 2) fail()
  const manifest = new Map()
  for (const m of repeat(parts[0], /<item id="(c[1-9])" href="(chapter[1-9]\.xhtml)" media-type="application\/xhtml\+xml"\/>/gu)) {
    if (manifest.has(m[1]) || [...manifest.values()].includes(m[2])) fail()
    manifest.set(m[1], m[2])
  }
  // This navigation fixture intentionally has only two chapters. No claim of
  // support for arbitrary EPUB packaging, CSS layout, media, fonts or DRM.
  if (manifest.size !== 2 || files.size !== 6 || ![...manifest.values()].includes('chapter1.xhtml') || ![...manifest.values()].includes('chapter2.xhtml')) fail()
  const order = repeat(parts[1], /<itemref idref="(c[1-9])"\/>/gu).map(m => m[1])
  if (order.length !== manifest.size || new Set(order).size !== order.length || order.some(id => !manifest.has(id))) fail()
  return order.flatMap(id => {
    const path = 'EPUB/' + manifest.get(id)
    if (!files.has(path)) fail()
    const str = match(decode(files.get(path)), '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter</title></head><body>', '</body></html>')
    return repeat(str, /<(h1|p)>([^<]*)<\/\1>/gu).map(m => textNode(m[2]))
  })
}

export async function reflowPdf(paragraphs) {
  if (!Array.isArray(paragraphs) || !paragraphs.length || paragraphs.length > 64) fail()
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  let page = pdf.addPage([612,792]), baseline = 744
  for (const para of paragraphs) {
    if (typeof para !== 'string' || !para.trim() || para.length > 1000 || /[\u0000-\u001f\u007f-\u009f]/u.test(para)) fail()
    let line = ''
    const draw = value => {
      if (baseline < 48) {
        if (pdf.getPageCount() >= 8) fail()
        page = pdf.addPage([612,792]); baseline = 744
      }
      page.drawText(value, { x: 48, y: baseline, size: 12, font }); baseline -= 18
    }
    for (const word of para.split(/ +/u)) {
      if (font.widthOfTextAtSize(word, 12) > 516) fail()
      const next = line ? line + ' ' + word : word
      if (font.widthOfTextAtSize(next, 12) > 516) { draw(line); line = word }
      else line = next
    }
    if (line) draw(line)
    baseline -= 8
  }
  return pdf.save()
}

export async function simpleTextBatch(bytes) {
  const files = await inspectStoredArchive(bytes, name => /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}\.txt$/.test(name))
  // One output per whitelisted member; all members must pass. No nested inputs,
  // auto-detection, overwrites, or partial results. The actual archive never
  // goes to the filesystem or network, and no UI exposes this experiment.
  const output = new Map()
  for (const [name, data] of files) {
    output.set(name.replace(/\.txt$/, '.pdf'), await reflowPdf(decode(data).split(/\r?\n/u)))
  }
  return output
}
