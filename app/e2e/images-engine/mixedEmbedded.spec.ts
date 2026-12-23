import { test, expect } from '@playwright/test'
import { PDFDocument, drawObject, popGraphicsState, pushGraphicsState, scale, translate } from 'pdf-lib'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js'
import { readFile, writeFile } from 'node:fs/promises'
import { inflateSync } from 'node:zlib'

const RGB = [244, 4, 33, 5, 230, 41, 12, 52, 251, 243, 206, 11], GRAY = [0,47,143,251]
async function fixture() {
  const pdf = await PDFDocument.create(), a=pdf.addPage([180,90]), b=pdf.addPage([180,90])
  const flate = (values: number[], options: Record<string,unknown> = {}) => pdf.context.register(pdf.context.flateStream(Uint8Array.from(values), { Type:'XObject', Subtype:'Image', ColorSpace:'DeviceRGB', Width:2, Height:2, BitsPerComponent:8,...options }))
  const alpha = flate([0,85,170,255],{ ColorSpace:'DeviceGray' }), masked=flate(RGB,{SMask:alpha}), rgb=flate(RGB)
  const cmyk=flate([0,255,255,0,255,0,255,0,255,255,0,0,0,0,0,127],{ColorSpace:'DeviceCMYK'})
  function paint(page:typeof a, label:string, ref:ReturnType<typeof flate>, x:number) {
    const key=page.node.newXObject(label,ref)
    page.pushOperators(pushGraphicsState(),translate(x,10),scale(18,30),drawObject(key),popGraphicsState())
  }
  paint(a,'Masked',masked,10);paint(a,'CMYK',cmyk,35);paint(a,'RGB',rgb,60)
  const jpegBytes=await readFile('e2e/images-engine/corners.jpg'),jpeg=await pdf.embedJpg(jpegBytes)
  a.drawImage(jpeg,{x:90,y:10,width:18,height:30})
  paint(b,'RepeatRGB',rgb,10);b.drawImage(jpeg,{x:35,y:10,width:18,height:30})
  paint(b,'Gray',flate(GRAY,{ColorSpace:'DeviceGray'}),60);paint(b,'IndependentRGB',flate(RGB),85)
  return { file:{name:'Mixed fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())},jpegBytes }
}
function pngSamples(bytes: Uint8Array) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  expect(Buffer.from(bytes.slice(37,41)).toString()).toBe('IDAT')
  return [...inflateSync(bytes.slice(41,41+view.getUint32(33)))]
}

test('isolated mixed prototype exports actual bytes, refuses ZIP limit, retries and downloads locally', async ({page},info) => {
  page.on('pageerror', failure => { throw failure })
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.hostname!=='127.0.0.1' && !['blob:','data:'].includes(url.protocol)) throw new Error(`Unexpected external request: ${url.origin}`)
    return route.continue()
  })
  await page.goto('e2e/images-engine/mixedEmbeddedHarness.html')
  const {file,jpegBytes}=await fixture()
  await writeFile(info.outputPath('combined-browser-source.pdf'),file.buffer)
  await page.getByLabel('PDF fixture').setInputFiles(file)
  const run=page.getByRole('button',{name:'Run prototype'}),status=page.getByRole('status'),download=page.getByRole('link',{name:'Download prototype ZIP'})
  await run.press('Enter')
  await expect(status).toHaveText('Complete: 4 images; 2 skipped.')
  const size=Number((await page.locator('#receipt').innerText()).match(/ZIP size: (\d+) bytes/)?.[1])
  expect(size).toBeGreaterThan(0)
  await page.getByLabel('ZIP byte limit').fill(String(size-1));await run.click()
  await expect(status).toHaveText('Over limit. No ZIP prepared.')
  await expect(download).toHaveCount(0)
  await page.getByLabel('ZIP byte limit').fill(String(size));await run.click()
  await expect(status).toHaveText('Complete: 4 images; 2 skipped.')
  const waiting=page.waitForEvent('download');await download.click()
  const fileDownload=await waiting
  expect(fileDownload.suggestedFilename()).toBe('prototype-mixed-images.zip')
  const output=info.outputPath('combined-browser-images.zip');await fileDownload.saveAs(output)
  const bytes=await readFile(output);expect(bytes.length).toBe(size)
  const zip=new ZipReader(new Uint8ArrayReader(bytes))
  try {
    const entries=await zip.getEntries()
    expect(entries.map(entry=>entry.filename)).toEqual(['Mixed_fixture-003.png','Mixed_fixture-004.jpg','Mixed_fixture-005.png','Mixed_fixture-006.png'])
    for (const [i,entry] of entries.entries()) {
      if(entry.directory || !entry.getData)throw new Error('Expected file entry')
      expect(entry.compressionMethod).toBe(0)
      const data=await entry.getData(new Uint8ArrayWriter(),{checkSignature:true,useWebWorkers:false})
      if(i===1)expect(Buffer.from(data)).toEqual(jpegBytes)
      else expect(pngSamples(data)).toEqual(i===2 ? [0,0,47,0,143,251] : [0,...RGB.slice(0,6),0,...RGB.slice(6)])
    }
  } finally {await zip.close()}
})
