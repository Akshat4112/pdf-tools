// Research fixture only: consumes the fixed synthetic raster files emitted by
// verify-slide-image-fixture.py, never a user-uploaded file or route.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { planSlideImage } from '../../../spike/pt-conv-005/slide-image-plan.mjs'
import { makeBlankPptxShell } from './pptx-blank-shell.mjs'
import { buildPptxSlideGraph } from './pptx-slide-graph.mjs'
import { packPptxParts, planPptxPackage } from './pptx-package.mjs'

const [directory] = process.argv.slice(2)
assert(directory && process.argv.length === 3)
const fixed = [[288,432], [432,288], [288,288], [432,288]]
const order = [3,1,4,2]
for (const dpi of [96,150]) {
  const slides = order.map(page => {
    const [widthPt,heightPt] = fixed[page-1]
    const plan = planSlideImage({widthPt,heightPt,dpi,maxSide:1000,maxPixels:1_000_000})
    const png = readFileSync(join(directory, 'page-'+dpi+'-'+page+'.png'))
    // Fixed PNG IHDR checks tie the package geometry to the actual fixture.
    assert.equal(png.readUInt32BE(16),plan.pixelWidth)
    assert.equal(png.readUInt32BE(20),plan.pixelHeight)
    return {png,picture:plan.picture}
  })
  for (const [label, selected] of [['one',slides.slice(0,1)],['four',slides]]) {
    const shell = makeBlankPptxShell()
    const graph = buildPptxSlideGraph(selected,undefined,{linkPresentationProperties:true})
    const parts = new Map([...shell.parts,...graph.parts])
    const types = '<Default Extension="png" ContentType="image/png"/>' +
      [...graph.slideContentTypes].map(([path,mime]) => '<Override PartName="'+path+'" ContentType="'+mime+'"/>').join('')
    parts.set('[Content_Types].xml',new TextEncoder().encode(shell.contentTypes.replace('</Types>',types+'</Types>')))
    const budget = planPptxPackage(parts).byteLength
    assert.throws(() => packPptxParts(parts,budget-1),/output budget/)
    const deck = packPptxParts(parts,budget)
    assert.equal(deck.byteLength,budget)
    assert.deepEqual(packPptxParts(parts,budget),deck)
    writeFileSync(join(directory,'deck-'+dpi+'-'+label+'.pptx'),deck,{flag:'wx'})
  }
}
