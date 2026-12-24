/** Existing renderer independently rereads only retained synthetic candidates. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const [appDir, workDir]=process.argv.slice(2)
const require=createRequire(resolve(appDir,'package.json'))
const {getDocument}=await import(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href)
const packageRoot=dirname(require.resolve('pdfjs-dist/package.json'))
async function inspect(file) {
  const task=getDocument({data:new Uint8Array(readFileSync(file)),stopAtErrors:true,
    standardFontDataUrl:join(packageRoot,'standard_fonts')+'/'})
  try {
    const doc=await task.promise
    const pages=[]
    for(let i=1;i<=doc.numPages;i++){
      const page=await doc.getPage(i)
      const view=page.getViewport({scale:1})
      pages.push({text:(await page.getTextContent()).items.map(item=>item.str).join(' '),
        width:view.width,height:view.height,rotation:page.rotate})
      page.cleanup()
    }
    return pages
  } finally {await task.destroy()}
}
const reference=await inspect(join(workDir,'input-clean.pdf'))
const rows={}
const files=readdirSync(workDir).filter(name=>name.startsWith('candidate-')&&name.endsWith('.pdf')).sort()
assert.deepEqual(files,['candidate-bad-startxref.pdf','candidate-missing-eof.pdf','candidate-missing-xref.pdf'])
for(const file of files) {
  const pages=await inspect(join(workDir,file))
  assert.deepEqual(pages,reference,file)
  rows[file]=pages
}
console.log(JSON.stringify(rows,null,2))
