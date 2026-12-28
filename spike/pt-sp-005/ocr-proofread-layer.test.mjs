/** Synthetic injected recognition error only. No actual OCR accuracy or public feature claim. */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createCanvas,GlobalFonts} from '@napi-rs/canvas'
import fontkit from '@pdf-lib/fontkit'
import {PDFDocument,TextRenderingMode,beginText,endText,popGraphicsState,pushGraphicsState,setFontAndSize,setTextMatrix,setTextRenderingMode,showText} from 'pdf-lib'
import {freezeProofreadingPlan,prepareReviewedExport} from '../pt-adv-002/ocr-proofread.mjs'
import {planOcrRasterWordMatrix} from './word-matrix.mjs'

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const box=(x0,y0,x1,y1)=>({x0,y0,x1,y1})
test('corrected token appears in independent text extraction at frozen geometry without visible page changes', async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ocr-correction-'))
 try{
  const fontSource=await readFile(new URL('../../app/src/assets/overlayFont.ts',import.meta.url),'utf8')
  const fontBytes=Buffer.from(fontSource.match(/BASE64 = '([^']+)'/)[1],'base64')
  assert(GlobalFonts.register(fontBytes,'Proofread Probe'))
  const canvas=createCanvas(1000,680),ctx=canvas.getContext('2d')
  ctx.fillStyle='white';ctx.fillRect(0,0,1000,680);ctx.fillStyle='black';ctx.font='34px Proofread Probe'
  ctx.fillText('INVOICE',80,140);ctx.fillText('125',290,140)
  const doc=await PDFDocument.create(),sourcePage=doc.addPage([500,340])
  const png=await doc.embedPng(canvas.toBuffer('image/png'))
  sourcePage.drawImage(png,{x:0,y:0,width:500,height:340})
  const bytes=Buffer.from(await doc.save()),source=join(dir,'input.pdf'),out=join(dir,'corrected.pdf')
  await writeFile(source,bytes)
  assert.equal(execFileSync('pdftotext',[source,'-'],{encoding:'utf8'}).trim(),'')
  const sourceSha256=sha(bytes),words=[
   {text:'INVO1CE',box:box(80,112,210,144),confidence:60},
   {text:'125',box:box(290,112,350,144),confidence:90}
  ]
  const ocrRunSha256=sha(Buffer.from(JSON.stringify(words)))
  const plan=freezeProofreadingPlan({sourceSha256,ocrRunSha256,pages:[{page:1,width:1000,height:680,lines:[words]}],
   regions:[{page:1,box:box(70,105,220,150)}]})
  const reviewed=prepareReviewedExport(plan,[{id:'p1-l1-w1',original:'INVO1CE',decision:'replace',replacement:'INVOICE'}],
   {confirmed:true,sourceSha256,ocrRunSha256,planSha256:plan.planSha256})
  assert.equal(await reviewed.blob.text(),'INVOICE 125')
  assert.equal(reviewed.receipt.changedTokens,1);assert.equal(reviewed.receipt.unreviewedTokens,1)
  const output=await PDFDocument.load(bytes);output.registerFontkit(fontkit)
  const font=await output.embedFont(fontBytes,{subset:true}),glyphs=new Set(font.getCharacterSet()),page=output.getPage(0)
  const fontName=page.node.newFontDictionary(font.name,font.ref)
  for(const word of reviewed.correctedPages[0].lines.flat()){
   assert([...word.text].every(c=>glyphs.has(c.codePointAt(0))))
   const {fontSize,matrix}=planOcrRasterWordMatrix({width:1000,height:680,transform:[2,0,0,-2,0,680]},word.box,
    {width:1000,height:680,scale:1,offsetX:0,offsetY:0},size=>font.widthOfTextAtSize(word.text,size))
   page.pushOperators(pushGraphicsState(),beginText(),setFontAndSize(fontName,fontSize),
    setTextRenderingMode(TextRenderingMode.Invisible),setTextMatrix(...matrix),showText(font.encodeText(word.text)),
    endText(),popGraphicsState())
  }
  await writeFile(out,Buffer.from(await output.save()))
  assert.equal(sha(await readFile(source)),sourceSha256,'original PDF bytes must remain unchanged')
  assert.equal(execFileSync('pdftotext',[out,'-'],{encoding:'utf8'}).trim().replace(/\s+/gu,' '),'INVOICE 125')
  const raw=execFileSync('pdftotext',['-bbox',out,'-'],{encoding:'utf8'})
  const found=[...raw.matchAll(/<word xMin="([^"]+)" yMin="([^"]+)" xMax="([^"]+)" yMax="([^"]+)">([^<]+)<\/word>/g)]
  assert.deepEqual(found.map(r=>r[5]),['INVOICE','125'])
  for(const [i,row] of found.entries()){
   const [x0,y0,x1,y1]=row.slice(1,5).map(Number),expected=words[i].box
   const delta=Math.max(Math.abs(x0-expected.x0/2),Math.abs(x1-expected.x1/2),Math.abs((y0+y1)/2-(expected.y0+expected.y1)/4))
   assert(delta<=3,`word geometry delta ${delta} pt exceeds 3 pt`)
  }
  const raster=file=>execFileSync('pdftoppm',['-r','144','-f','1','-l','1','-singlefile',file],{maxBuffer:5_000_000})
  assert.equal(sha(raster(source)),sha(raster(out)),'independent visible raster must remain identical')
 }finally{await rm(dir,{recursive:true,force:true})}
})
