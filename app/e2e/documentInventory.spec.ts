import { test,expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtemp,readFile,rm,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeInventoryFixture,PRIVATE_SENTINELS } from '../src/__tests__/documentInventoryFixtures'

const CHECK=String.raw`
import json,sys
import pymupdf as p
src=p.open(sys.argv[1]);report=json.load(open(sys.argv[2]))
assert report['pageCount']==len(src)==3
assert report['version']=='1.7'
ref=lambda obj:int(obj['objectRef'].split()[0])
for i in range(len(src)):
    page=report['pages'][i]
    font_entries={ref(obj):obj for obj in report['fonts'] if i+1 in obj['pages']}
    expected_fonts={row[0] for row in src.get_page_fonts(i)}
    assert set(font_entries)==expected_fonts,(i,font_entries,expected_fonts)
    for xref,obj in font_entries.items():
        extracted=src.extract_font(xref)
        assert bool(extracted[3])==(obj['embedding']=='font-stream-declared'),(xref,obj,extracted[:3])
    expected_images=set()
    for row in src.get_page_images(i,full=True):
        expected_images.add(row[0])
        if row[1]:expected_images.add(row[1])
    image_entries={ref(obj):obj for obj in report['images'] if i+1 in obj['pages']}
    assert set(image_entries)==expected_images,(i,image_entries,expected_images)
    for xref,obj in image_entries.items():
        assert src.xref_get_key(xref,'Width')==('int',str(obj['width']))
        assert src.xref_get_key(xref,'Height')==('int',str(obj['height']))
        assert src.xref_get_key(xref,'Filter')==('name','/'+obj['filters'][0])
        has_mask=src.xref_get_key(xref,'SMask')[0]!='null' or src.xref_get_key(xref,'Mask')[0]!='null' or src.xref_get_key(xref,'ImageMask')==('bool','true')
        assert has_mask==(obj['masking']=='declared'),(xref,obj)
    annotations={ref(obj):obj['subtype'] for obj in report['annotations'] if i+1 in obj['pages']}
    expected_annots={a.xref:a.type[1] for a in src[i].annots() or []}
    expected_annots.update({link['xref']:'Link' for link in src[i].get_links()})
    assert annotations==expected_annots,(i,annotations,expected_annots)
    assert page['forms']==len({x[0] for x in src.get_page_xobjects(i)}),(i,page)
    assert sorted(page['fonts'])==sorted(v['id'] for v in font_entries.values())
    assert sorted(page['images'])==sorted(v['id'] for v in image_entries.values())
    assert sorted(page['annotations'])==sorted(obj['id'] for obj in report['annotations'] if i+1 in obj['pages'])
    # Inspect the page and its declared Form XObjects for the fixture's OCG membership.
    layer_refs=set()
    for xref in [src[i].xref]+[x[0] for x in src.get_page_xobjects(i)]:
        kind,value=src.xref_get_key(xref,'Resources/Properties/PRIVATE_RESOURCE')
        if kind=='xref':layer_refs.add(int(value.split()[0]))
    layer_entries={ref(obj) for obj in report['layers'] if i+1 in obj['pages']}
    assert layer_entries==layer_refs,(i,layer_entries,layer_refs)
assert {ref(obj) for obj in report['layers'] if obj['registered']}==set(src.get_ocgs().keys())
assert src.embfile_count()==1
assert {'kind':'embedded-files name-tree entry','presence':'declared'} in report['documentObjects']
`

test('inspect actual PDF declarations and independently verify the downloaded safe inventory',async({page,baseURL})=>{
  test.setTimeout(60_000)
  const external:string[]=[]
  const base=new URL(baseURL!),entry=new URL('doc-info/',base).pathname,assets=new URL('assets/',base).pathname,brand=new URL('brand/',base).pathname,icon=new URL('favicon.svg',base).pathname
  await page.route('**/*',route=>{const request=route.request(),url=new URL(request.url());
    if(['blob:','data:'].includes(url.protocol))return route.continue();
    if(url.origin===base.origin&&request.method()==='GET'&&!request.postData()&&!url.search&&(url.pathname===entry||url.pathname===icon||url.pathname.startsWith(assets)||url.pathname.startsWith(brand))&&!PRIVATE_SENTINELS.some(word=>url.pathname.includes(word)))return route.continue();
    external.push('Unexpected request outside static assets');return route.abort()})
  const source=Buffer.from(await makeInventoryFixture()),original=Buffer.from(source)
  await page.goto('doc-info/')
  await page.locator('input[type=file]').setInputFiles({name:'PRIVATE_SOURCE_FILENAME.pdf',mimeType:'application/pdf',buffer:source})
  await page.getByRole('button',{name:'Inspect PDF',exact:true}).click()
  const inventory=page.getByRole('region',{name:'PDF font and object inventory'})
  await expect(inventory).toContainText('read-only structural inventory')
  await expect(inventory.getByRole('button',{name:'Download object inventory (.txt)'})).toHaveCount(0)
  await inventory.getByRole('button',{name:'Inspect PDF objects'}).press('Enter')
  await expect(inventory.getByRole('status')).toContainText(/inventory ready|Partial object inventory/)
  await inventory.getByText('Fonts (2)',{exact:true}).click()
  await expect(inventory).toContainText('Type0 · Font stream declared')
  await expect(inventory).toContainText('Type1 · No font stream declared')
  await inventory.getByRole('combobox',{name:'Inventory page'}).selectOption('2')
  await inventory.getByText('Image XObjects (2)',{exact:true}).click()
  await expect(inventory).toContainText('16 × 12 px · filters: FlateDecode')
  await inventory.getByRole('combobox',{name:'Inventory page'}).selectOption('3')
  await inventory.getByText('Other declared page resources',{exact:true}).click()
  await expect(inventory).toContainText('Form XObjects: 1')
  const [download]=await Promise.all([page.waitForEvent('download'),inventory.getByRole('button',{name:'Download object inventory (.txt)'}).click()])
  expect(download.suggestedFilename()).toBe('pdf-object-inventory.txt')
  const path=(await download.path())!, exported=await readFile(path,'utf8')
  for(const word of PRIVATE_SENTINELS)expect(exported).not.toContain(word)
  expect(exported).not.toContain('example.invalid');expect(exported).not.toContain('%PDF-');expect(source).toEqual(original);expect(external).toEqual([])
  const dir=await mkdtemp(join(tmpdir(),'object-inventory-'))
  try{const sourcePath=join(dir,'source.pdf');await writeFile(sourcePath,source);execFileSync('python3',['-c',CHECK,sourcePath,path],{stdio:'pipe'})}
  finally{await rm(dir,{recursive:true,force:true})}
  await inventory.getByRole('button',{name:'Clear object inventory'}).click()
  await expect(inventory.getByRole('button',{name:'Download object inventory (.txt)'})).toHaveCount(0)
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await expect(inventory).toHaveCount(0)
})

test('locked inspection allows no object inventory or export',async({page})=>{
  await page.goto('doc-info/')
  const buffer=await readFile('../fixtures/pdf/F-010-encrypted-aes256.pdf')
  await page.locator('input[type=file]').setInputFiles({name:'private-locked.pdf',mimeType:'application/pdf',buffer})
  await page.getByRole('button',{name:'Inspect PDF',exact:true}).click()
  const inventory=page.getByRole('region',{name:'PDF font and object inventory'})
  await expect(inventory).toContainText('A readable, unencrypted PDF is required')
  await expect(inventory.getByRole('button',{name:'Inspect PDF objects'})).toHaveCount(0)
  await expect(inventory.getByRole('button',{name:'Download object inventory (.txt)'})).toHaveCount(0)
})
