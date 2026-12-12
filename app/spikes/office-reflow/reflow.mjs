import { unzipSync } from 'fflate'
import { PDFDocument, StandardFonts } from 'pdf-lib'

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const is = (el, name) => el?.namespaceURI === word && el.localName === name
const only = (el, name) => el.children.length === 1 && is(el.firstElementChild, name)
  ? el.firstElementChild
  : null

const fixtureHashes = new Set([
  '5dfe24169fc35a92285ceb48132622d254fb03e0074633b867b63c826fcc1154',
  '923a69cb0d6cacffa442075c75ffddc6fcd45c50f5250370afc0c92115bc38b5',
  '6382316ee0c9f4c158e90d24e58d21c8d70150f28de3e97aa439434847abf712',
])

function wrapParagraph(text, font) {
  const width = value => font.widthOfTextAtSize(value, 12)
  const lines = []
  let line = ''
  for (const word of text.split(' ')) {
    if (width(word) > 516) throw Error('fixture word too wide')
    const next = line ? line + ' ' + word : word
    if (width(next) > 516) {
      lines.push(line)
      line = word
    } else {
      line = next
    }
  }
  return [...lines, line]
}

export async function makeFixturePdf(bytes) {
  // Not an Office parser for user files: only the three exact generated test fixtures
  // are admitted, after hash verification. No file input or production route is provided.
  if (!(bytes instanceof Uint8Array) || bytes.length > 4096) throw Error('fixture refused')
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('')
  if (!fixtureHashes.has(hash)) throw Error('fixture refused')
  const part = unzipSync(bytes, { filter: ({ name }) => name === 'word/document.xml' })['word/document.xml']
  if (!part || part.length > 4096) throw Error('fixture refused')
  const xml = new DOMParser().parseFromString(new TextDecoder('utf-8', { fatal: true }).decode(part), 'application/xml')
  const root = xml.documentElement
  const body = is(root, 'document') && only(root, 'body')
  if (!body) throw Error('unsupported document')
  const elements = Array.from(body.children)
  const section = elements.pop()
  if (!is(section, 'sectPr') || section.children.length || !elements.length || elements.length > 10) {
    throw Error('unsupported layout')
  }
  const paragraphs = elements.map(node => {
    const run = is(node, 'p') && only(node, 'r')
    const text = run && only(run, 't')
    if (!text || text.children.length || text.textContent.length > 240 || !/^\S+( \S+)*$/.test(text.textContent)) {
      throw Error('unsupported layout')
    }
    return text.textContent
  })
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const page = pdf.addPage([612, 792])
  let baseline = 744
  for (const paragraph of paragraphs) {
    for (const line of wrapParagraph(paragraph, font)) {
      if (baseline < 48) throw Error('fixture exceeds one page')
      page.drawText(line, { x: 48, y: baseline, font, size: 12 })
      baseline -= 18
    }
    baseline -= 8
  }
  return pdf.save()
}
