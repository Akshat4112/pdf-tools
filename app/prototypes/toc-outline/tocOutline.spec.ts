import {test,expect} from '@playwright/test'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {makeTextRuleFixture} from '../../src/__tests__/textRuleFixtures'
const options={order:'3,1,2',headings:'1 | 3 | Third page\n2 | 1 | First page\n1 | 2 | Second page'}
const CHECK=String.raw`
import pymupdf as p,sys,re
source=p.open(sys.argv[1]);out=p.open(sys.argv[2]);assert len(out)==4 and len(source)==3
assert out.get_toc()==[[1,'Third page',2],[2,'First page',3],[1,'Second page',4]],out.get_toc()
toc=out[0];links=toc.get_links();assert len(links)==3,links
for i,link in enumerate(links):
 # MuPDF exposes explicit Fit arrays as LINK_NAMED with one-based page strings.
 # Independently resolve the stored destination array to the actual output page xref.
 kind,raw=out.xref_get_key(link['xref'],'Dest');match=re.fullmatch(r'\[\s*(\d+)\s+0\s+R\s*/Fit\s*\]',raw)
 assert kind=='array' and match and int(match.group(1))==out[i+1].xref,(link,raw)
 assert (link['kind']==p.LINK_GOTO and link['page']==i+1) or (link['kind']==p.LINK_NAMED and link['page']==str(i+2) and link['view']=='Fit'),link
 assert 0<=link['from'].x0<link['from'].x1<=toc.rect.width and 0<=link['from'].y0<link['from'].y1<=toc.rect.height
 assert toc.get_textbox(link['from']).split()==[['Third','page','2'],['First','page','3'],['Second','page','4']][i]
 for other in links[i+1:]: assert not link['from'].intersects(other['from'])
for i,j in enumerate([2,0,1]):
 a,b=source[j],out[i+1]
 assert (a.mediabox,a.cropbox,a.rotation)==(b.mediabox,b.cropbox,b.rotation)
 assert a.get_text()==b.get_text() and not b.get_links()
 ia,ib=a.get_pixmap(),b.get_pixmap();assert (ia.width,ia.height,ia.samples)==(ib.width,ib.height,ib.samples)
`
async function pick(page:import('@playwright/test').Page){const source=await makeTextRuleFixture([['Original first'],['Original second'],['Original third']]);await page.locator('input[type=file]').setInputFiles({name:'synthetic-source.pdf',mimeType:'application/pdf',buffer:Buffer.from(source)});await expect(page.getByText('Selected: synthetic-source.pdf')).toBeVisible();return source}
test('review exact levels and reordered destinations before independent actual clickable PDF download',async({page},info)=>{
 if(info.project.name.includes('mobile'))await page.setViewportSize({width:320,height:780})
 const external:string[]=[];page.on('request',req=>{if(!req.url().startsWith('http://127.0.0.1:4281/')&&!req.url().startsWith('blob:')&&!req.url().startsWith('data:'))external.push(req.url())})
 await page.goto('prototypes/toc-outline/');const source=await pick(page),before=source.slice();await page.getByLabel('Original page order (optional)').fill(options.order);await page.getByLabel('Heading rows (level | original page | heading)').fill(options.headings);await page.getByRole('button',{name:'Review headings and destinations'}).click();const preview=page.getByRole('region',{name:'Contents and outline preview'});await expect(preview.getByTestId('toc-entry')).toHaveText(['Level 1: Third page · Original page 3 → Output page 2','Level 2: First page · Original page 1 → Output page 3','Level 1: Second page · Original page 2 → Output page 4']);await expect(page.getByRole('button',{name:'Download PDF copy'})).toHaveCount(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
 await preview.getByRole('button',{name:'Create verified contents PDF'}).click();await expect(page.getByText('Verified output ready.')).toBeVisible();const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download PDF copy'}).click()]);expect(download.suggestedFilename()).toBe('synthetic-source-contents.pdf');const dir=await mkdtemp(join(tmpdir(),'toc-outline385-proof-'));try{const a=join(dir,'source.pdf'),b=join(dir,'copy.pdf');await writeFile(a,source);await download.saveAs(b);execFileSync('python3',['-c',CHECK,a,b],{stdio:'pipe'});expect(source).toEqual(before)}finally{await rm(dir,{recursive:true,force:true})}
 await page.getByLabel('Original page order (optional)').fill('1,2,3');await expect(preview).toHaveCount(0);await expect(page.getByRole('button',{name:'Download PDF copy'})).toHaveCount(0);await page.getByRole('button',{name:'Start over'}).click();await expect(page.getByText('Selected: synthetic-source.pdf')).toHaveCount(0);expect(external).toEqual([]);expect(await page.evaluate(()=>[localStorage.length,sessionStorage.length])).toEqual([0,0])
})
test('invalid page permutations, duplicate/out-of-range destinations and missing level 1 refuse before preview and recover',async({page})=>{
 await page.goto('prototypes/toc-outline/');await pick(page);const order=page.getByLabel('Original page order (optional)'),headings=page.getByLabel('Heading rows (level | original page | heading)'),review=page.getByRole('button',{name:'Review headings and destinations'});await order.fill('1,1,2');await headings.fill(options.headings);await review.click();await expect(page.getByRole('alert')).toContainText('exactly once');await order.fill('3,1,2');await headings.fill('1 | 4 | Out of range');await review.click();await expect(page.getByRole('alert')).toContainText('existing original page');await headings.fill('2 | 1 | Missing parent');await review.click();await expect(page.getByRole('alert')).toContainText('preceding level-1');await headings.fill('1 | 1 | A\n2 | 1 | B');await review.click();await expect(page.getByRole('alert')).toContainText('unique title and destination');await expect(page.getByRole('button',{name:'Download PDF copy'})).toHaveCount(0);await headings.fill(options.headings);await review.click();await expect(page.getByRole('region',{name:'Contents and outline preview'})).toBeVisible()
})
test('existing outline source is outside the subset and refused without modifying the input',async({page})=>{await page.goto('prototypes/toc-outline/');await page.locator('input[type=file]').setInputFiles('../fixtures/pdf/F-014-outline.pdf');await expect(page.getByText('Selected: F-014-outline.pdf')).toBeVisible();await page.getByLabel('Heading rows (level | original page | heading)').fill('1 | 1 | New heading');await page.getByRole('button',{name:'Review headings and destinations'}).click();await expect(page.getByRole('alert')).toBeVisible();await expect(page.getByRole('region',{name:'Contents and outline preview'})).toHaveCount(0);await expect(page.getByRole('button',{name:'Download PDF copy'})).toHaveCount(0)})
