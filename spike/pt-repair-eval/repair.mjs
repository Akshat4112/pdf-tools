/** Existing pdf-lib writer on fixed synthetic damage cases; not a public repair implementation. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
const [appDir, workDir] = process.argv.slice(2)
const require = createRequire(resolve(appDir, 'package.json'))
const { PDFDocument, PDFName } = require('pdf-lib')
const names = ['clean','bad-startxref','missing-xref','missing-eof','missing-page-stream','truncated','empty','locked','form']
const diagnoses = JSON.parse(readFileSync(join(workDir,'before.json')))
const result = {}
for (const name of names) {
  const relative = join(workDir, `candidate-${name}.pdf`)
  try { unlinkSync(relative) } catch (error) { if (error.code !== 'ENOENT') throw error }
  const bytes = readFileSync(join(workDir, `input-${name}.pdf`))
  const row = { candidateWritten: false }
  result[name] = row
  if (name === 'clean') {
    assert.equal(diagnoses[name].mupdf, 'Opened without repair')
    row.classification = 'Parseable; no repair offered'
    continue
  }
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true, ignoreEncryption: false })
    row.writerPageCount = doc.getPageCount()
    if (['locked','form','empty','truncated'].includes(name)) {
      // No source reference for malformed corpus fixtures; no result by default.
      row.classification = 'Refused unsupported or unverified corpus case'
      continue
    }
    for (const key of ['AcroForm','OCProperties','Names','OpenAction','Perms','AA','Metadata']) {
      assert(!doc.catalog.has(PDFName.of(key)), `Unsupported catalog key ${key}`)
    }
    assert(doc.getPageCount() >= 1 && doc.getPageCount() <= 2, 'Unexpected fixture page count')
    assert(doc.getPages().every(page => !page.node.has(PDFName.of('Annots'))), 'Unsupported annotations')
    const copied = await doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false })
    writeFileSync(relative, copied)
    row.candidateWritten = true
    row.classification = 'Candidate only; independent validation required'
  } catch (error) {
    row.classification = 'Failed or refused by writer'
    row.writerErrorKind = error.constructor?.name ?? 'Error'
  }
}
writeFileSync(join(workDir,'candidates.json'), JSON.stringify(result,null,2))
