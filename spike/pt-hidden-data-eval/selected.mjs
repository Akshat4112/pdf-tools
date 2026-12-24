/** Synthetic subset only. No arbitrary input or production sanitization interface. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
const [appDir, workDir]=process.argv.slice(2)
const require=createRequire(resolve(appDir,'package.json'))
const {PDFDocument,PDFName,PDFDict,PDFArray}=require('pdf-lib')
const name=PDFName.of
const allowedCatalog=new Set(['/Type','/Pages','/Names','/AF','/Metadata'])
const allowedPage=new Set(['/Type','/Parent','/MediaBox','/Resources','/Contents','/Annots'])
const selected=['Info','XMP','embedded files','catalog script','text comments']
const decisions={}
async function prepare(label, fixture, selection, confirmed) {
  const result={reviewSelection:selection,confirmed,candidateWritten:false}
  decisions[label]=result
  const path=join(workDir,`candidate-${label}.pdf`)
  try { unlinkSync(path) } catch(error) { if(error.code!=='ENOENT')throw error }
  try {
    assert(confirmed && JSON.stringify(selection)===JSON.stringify(selected),'Explicit complete fixture selection required')
    const bytes=readFileSync(join(workDir,`input-${fixture}.pdf`))
    const doc=await PDFDocument.load(bytes,{updateMetadata:false,throwOnInvalidObject:true,ignoreEncryption:false})
    // Only the known fixed page/content/resources structure can be copied.
    // Marker counting is a guard for these fixtures, not a general revision detector.
    assert.equal((bytes.toString('latin1').match(/%%EOF/g)??[]).length,1,'Revision history unsupported')
    assert(doc.catalog.keys().every(key=>allowedCatalog.has(key.toString())),'Unsupported catalog structure (e.g. layers/actions/forms)')
    const names=doc.catalog.lookup(name('Names'),PDFDict)
    assert(names.keys().every(key=>['/JavaScript','/EmbeddedFiles'].includes(key.toString())),'Unsupported catalog name tree')
    assert.equal(doc.getPageCount(),1)
    const page=doc.getPages()[0]
    assert(page.node.keys().every(key=>allowedPage.has(key.toString())),'Unsupported page structure')
    const resources=page.node.Resources()
    assert(resources.keys().every(key=>key.toString()==='/Font'),'Unsupported non-font page resources')
    const annots=page.node.lookup(name('Annots'),PDFArray)
    for(let i=0;i<annots.size();i++) assert.equal(annots.lookup(i,PDFDict).lookup(name('Subtype'),PDFName).toString(),'/Text','Only selected text comments supported')
    // Discard the selected annotation from the page before copying only the page
    // and its allowed resources to a fresh document. No old object graph/trailer
    // is saved and no in-place source edit occurs.
    page.node.delete(name('Annots'))
    const clean=await PDFDocument.create({updateMetadata:false})
    const [copy]=await clean.copyPages(doc,[0])
    clean.addPage(copy)
    const candidate=await clean.save({useObjectStreams:false,updateFieldAppearances:false,addDefaultPage:false})
    writeFileSync(path,candidate)
    result.candidateWritten=true
    result.status='Candidate only; independent readback required'
  } catch(error) {
    result.status='Refused'
    result.detail=error.message
  }
}
await prepare('selected','eligible',selected,true)
await prepare('complex','complex',selected,true)
await prepare('layers-only','layers-only',selected,true)
await prepare('revision-only','revision-only',selected,true)
await prepare('unsupported-annotation','unsupported-annotation',selected,true)
await prepare('no-confirmation','eligible',selected,false)
await prepare('partial-selection','eligible',['Info','XMP'],true)
assert(decisions.selected.candidateWritten,JSON.stringify(decisions))
assert(Object.entries(decisions).filter(([key])=>key!=='selected').every(([,result])=>!result.candidateWritten),JSON.stringify(decisions))
writeFileSync(join(workDir,'decisions.json'),JSON.stringify(decisions,null,2))
