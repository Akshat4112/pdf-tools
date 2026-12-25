import {test,expect} from '@playwright/test'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {makeHeaderFooterFixture} from '../../src/__tests__/headerFooterFixtures'
const CHECK=String.raw`
import pymupdf as p,sys
from PIL import Image,ImageChops
src=p.open(sys.argv[1]);out=p.open(sys.argv[2]);assert len(src)==len(out)==4
for i,(a,b) in enumerate(zip(src,out)):
 assert (a.mediabox,a.cropbox,a.rotation)==(b.mediabox,b.cropbox,b.rotation)
 assert a.get_text().strip()==f'Original body {i+1}'
 texts=[s for block in b.get_text('dict')['blocks'] if block['type']==0 for line in block['lines'] for s in line['spans']]
 words={s['text']:p.Rect(s['bbox'])*b.rotation_matrix for s in texts}
 assert set(words)=={f'Original body {i+1}',f'A {i+1}','Center','Right','2026-12-24','sample.pdf',f'{i+1}/4'},list(words)
 w,h=b.rect.width,b.rect.height
 for label,side,row in [(f'A {i+1}','left','top'),('Center','center','top'),('Right','right','top'),('2026-12-24','left','bottom'),('sample.pdf','center','bottom'),(f'{i+1}/4','right','bottom')]:
  box=words[label]
  assert 10<box.x0<box.x1<w-10 and 10<box.y0<box.y1<h-10,(i,label,box,w,h)
  if side=='left': assert box.x0<35
  if side=='right': assert box.x1>w-35
  if side=='center': assert abs((box.x0+box.x1)/2-w/2)<3
  if row=='top': assert box.y1<45
  else: assert box.y0>h-45
 pa,pb=a.get_pixmap(),b.get_pixmap();assert (pa.width,pa.height)==(pb.width,pb.height)
 ia,ib=[Image.frombytes('RGB',(v.width,v.height),v.samples) for v in (pa,pb)]
 assert ImageChops.difference(ia.crop((0,50,pa.width,pa.height-50)),ib.crop((0,50,pb.width,pb.height-50))).getbbox() is None
 assert ImageChops.difference(ia,ib).getbbox() is not None
`
test('all six positions and variables appear in actual verified mixed-rotation download, source body unchanged; reapply invalidates output',async({page},info)=>{
 if(info.project.name.includes('mobile'))await page.setViewportSize({width:320,height:780})
 const external:string[]=[];page.on('request',req=>{if(!req.url().startsWith('http://127.0.0.1:4279/')&&!req.url().startsWith('blob:')&&!req.url().startsWith('data:'))external.push(req.url())})
 await page.goto('prototypes/header-footer/');const original=await makeHeaderFooterFixture(),before=original.slice();await page.locator('input[type=file]').setInputFiles({name:'sample.pdf',mimeType:'application/pdf',buffer:Buffer.from(original)});await expect(page.getByText('Selected: sample.pdf')).toBeVisible()
 for(const [label,value] of [['Header left','A {page}'],['Header center','Center'],['Header right','Right'],['Footer left','{date}'],['Footer center','{filename}'],['Footer right','{page}/{pages}'],['Date','2026-12-24']])await page.getByLabel(label,{exact:true}).fill(value)
 await page.getByRole('button',{name:'Review header/footer copy'}).click()
 const preview=page.getByRole('region',{name:'Verified preview'})
 const digest=async(label:string)=>{
  const canvas=preview.getByRole('img',{name:label,exact:true})
  await expect(canvas).toHaveAttribute('data-preview-ready','true')
  const data=await canvas.evaluate(el=>(el as HTMLCanvasElement).toDataURL())
  expect(data.startsWith('data:image/png;base64,')).toBe(true)
  return createHash('sha256').update(data).digest('hex')
 }
 await digest('Marked copy page 1')
 await expect(preview.getByText(/Page 2 · 400 × 380 pt · rotation 90°/)).toBeVisible()
 await preview.getByLabel('Preview page').selectOption('2')
 const marked=await digest('Marked copy page 2')
 await preview.getByLabel('Show original instead').check()
 expect(await digest('Original page 2')).not.toBe(marked)
 await expect(preview.getByRole('button',{name:'Download reviewed PDF copy'})).toBeDisabled()
 await preview.getByLabel('Show original instead').uncheck()
 expect(await digest('Marked copy page 2')).toBe(marked)
 const [download]=await Promise.all([page.waitForEvent('download'),preview.getByRole('button',{name:'Download reviewed PDF copy'}).click()]);expect(download.suggestedFilename()).toBe('sample-header-footer.pdf');const dir=await mkdtemp(join(tmpdir(),'header387-proof-'));try{const a=join(dir,'source.pdf'),b=join(dir,'result.pdf');await writeFile(a,original);await download.saveAs(b);execFileSync('python3',['-c',CHECK,a,b],{stdio:'pipe'});expect(original).toEqual(before)}finally{await rm(dir,{recursive:true,force:true})}
 await page.getByLabel('Header center',{exact:true}).fill('');await expect(preview).toHaveCount(0);await page.getByRole('button',{name:'Review header/footer copy'}).click();await expect(preview.getByText('Page preview ready.')).toBeVisible();await expect(preview.getByText('Header center: Center')).toHaveCount(0);expect(external).toEqual([]);await page.getByRole('button',{name:'Start over'}).click();await expect(preview).toHaveCount(0);expect(await page.evaluate(()=>[localStorage.length,sessionStorage.length])).toEqual([0,0]);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
test('nonfitting template refuses output and can recover from original',async({page})=>{await page.goto('prototypes/header-footer/');await page.locator('input[type=file]').setInputFiles({name:'sample.pdf',mimeType:'application/pdf',buffer:Buffer.from(await makeHeaderFooterFixture())});await expect(page.getByText('Selected: sample.pdf')).toBeVisible();await page.getByLabel('Header center',{exact:true}).fill('W'.repeat(100));await page.getByRole('button',{name:'Review header/footer copy'}).click();await expect(page.getByRole('alert')).toContainText('does not fit');await expect(page.getByRole('button',{name:'Download reviewed PDF copy'})).toHaveCount(0);await page.getByLabel('Header center',{exact:true}).fill('Short');await page.getByRole('button',{name:'Review header/footer copy'}).click();await expect(page.getByText('Page preview ready.')).toBeVisible()})
