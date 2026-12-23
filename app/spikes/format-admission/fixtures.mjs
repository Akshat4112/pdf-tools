import { zipSync, strToU8 } from 'fflate'
import { odfNamespaces, odfManifest, epubContainer, epubPrefix, epubNav } from './limited-text.mjs'

export const pack = (entries, level = 0) => zipSync(Object.fromEntries(entries.map(([n,v]) => [n, typeof v === 'string' ? strToU8(v) : v])), { level, mtime: new Date(2026,0,1) })
export const p = s => `<text:p>${s}</text:p>`
export const odf = (kind, body) => {
  const [mime, part] = ({ odt: ['text','text'], ods: ['spreadsheet','spreadsheet'], odp: ['presentation','presentation'] })[kind]
  const fullMime = 'application/vnd.oasis.opendocument.' + mime
  return pack([['mimetype', fullMime], ['META-INF/manifest.xml', odfManifest(fullMime)],
    ['content.xml', `<office:document-content${odfNamespaces}><office:body><office:${part}>${body}</office:${part}></office:body></office:document-content>`]])
}
const cell = value => `<table:table-cell office:value-type="string">${p(value)}</table:table-cell>`
export const row = (...values) => '<table:table-row>' + values.map(cell).join('') + '</table:table-row>'
export const sheet = content => `<table:table table:name="Sheet1">${content}</table:table>`
export const slide = (name, content) => `<draw:page draw:name="${name}"><draw:frame svg:x="1cm" svg:y="1cm" svg:width="10cm" svg:height="3cm"><draw:text-box>${content}</draw:text-box></draw:frame></draw:page>`
export const epub = ({ order = ['c2','c1'], first = '<h1>One</h1><p>First &amp; final</p>', extras = [], manifestExtra = '' } = {}) => {
  const manifest = '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
    '<item id="c1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>' +
    '<item id="c2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>' + manifestExtra
  const opf = epubPrefix + manifest + '</manifest><spine>' + order.map(id => `<itemref idref="${id}"/>`).join('') + '</spine></package>'
  const chapter = value => '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter</title></head><body>' + value + '</body></html>'
  // Archive member order is intentionally unlike spine order.
  return pack([['mimetype','application/epub+zip'], ['META-INF/container.xml',epubContainer], ['EPUB/package.opf',opf],
    ['EPUB/nav.xhtml',epubNav], ['EPUB/chapter1.xhtml',chapter(first)], ['EPUB/chapter2.xhtml',chapter('<h1>Two</h1><p>Second</p>')], ...extras])
}
