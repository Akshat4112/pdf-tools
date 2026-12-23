/** Existing browser PDF writer library in Node: inspect synthetic metadata only. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
const [appDir, workDir, referencePath] = process.argv.slice(2)
const require = createRequire(resolve(appDir, 'package.json'))
const { PDFDocument, PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, decodePDFRawStream } = require('pdf-lib')
const reference = JSON.parse(readFileSync(referencePath, 'utf8'))
const name = PDFName.of
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const output = {}
for (const fixture of ['mixed', 'missing', 'misleading']) {
  const path = join(workDir, `synthetic-${fixture}.pdf`), bytes = readFileSync(path)
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true })
  const intentArray = doc.catalog.lookupMaybe(name('OutputIntents'), PDFArray)
  const intents = []
  for (let i = 0; i < (intentArray?.size() ?? 0); i++) {
    const intent = intentArray.lookup(i, PDFDict)
    const profile = intent.lookup(name('DestOutputProfile'), PDFRawStream)
    const decoded = Buffer.from(decodePDFRawStream(profile).decode())
    intents.push({ subtype: intent.lookup(name('S'), PDFName).toString(),
      iccBytes: decoded.length, iccDeclaredChannels: profile.dict.lookup(name('N'), PDFNumber).asNumber(),
      iccHeaderColorSpace: decoded.subarray(16, 20).toString('ascii').trim() })
  }
  const page = doc.getPages()[0]
  const boxes = Object.fromEntries(['MediaBox', 'CropBox', 'TrimBox', 'BleedBox', 'ArtBox'].map(key => {
    const box = page.node.lookupMaybe(name(key), PDFArray)
    return ['/' + key, box ? Array.from({ length: box.size() }, (_, i) => box.lookup(i, PDFNumber).asNumber()) : null]
  }))
  const colors = page.node.Resources()?.lookupMaybe(name('ColorSpace'), PDFDict)
  const declarations = (colors?.entries() ?? []).map(([key]) => {
    const value = colors.lookup(key, PDFArray)
    return `${key}: ${value.lookup(0, PDFName)} ${value.lookup(1, PDFName)}`
  })
  assert.deepEqual(boxes, reference[fixture].pages[0].explicitBoxesPt)
  assert.deepEqual(declarations, reference[fixture].pages[0].declaredColorResources)
  assert.deepEqual(intents, reference[fixture].outputIntents.map(({ subtype, iccBytes, iccDeclaredChannels, iccHeaderColorSpace }) =>
    ({ subtype, iccBytes, iccDeclaredChannels, iccHeaderColorSpace })))
  assert.equal(sha(readFileSync(path)), sha(bytes))
  output[fixture] = { boxes, intents, declarations, result: 'Matches independent pypdf/MuPDF metadata; no save or conformance claim' }
}
console.log(JSON.stringify(output, null, 2))
