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
])

export async function makeFixturePdf(bytes) {
  // Not an Office parser for user files: only the two exact generated test fixtures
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
    if (!text || text.children.length || !text.textContent || text.textContent.length > 80) {
      throw Error('unsupported layout')
    }
    return text.textContent
  })
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const page = pdf.addPage([612, 792])
  for (const [index, paragraph] of paragraphs.entries()) {
    if (font.widthOfTextAtSize(paragraph, 12) > 516) throw Error('fixture line too wide')
    page.drawText(paragraph, { x: 48, y: 744 - index * 18, font, size: 12 })
  }
  return pdf.save()
}
