import {test,expect} from '@playwright/test'
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {makeTextRuleFixture,textRuleSplitLines} from '../../src/__tests__/textRuleFixtures'
import {explicitSignatureFixture,indirectStreamLengthFixture} from '../../src/__tests__/rewriteSafetyFixtures'

const CHECK=String.raw`
import pymupdf as p,sys,zipfile
source=p.open(sys.argv[1])
with zipfile.ZipFile(sys.argv[2]) as z:
 assert z.namelist()==['01-alpha.pdf','02-beta.pdf','03-Alpha.pdf']
 assert z.testzip() is None
 index=0
 for name in z.namelist():
  copied=p.open(stream=z.read(name),filetype='pdf')
  for page in copied:
   before=source[index]
   assert (page.mediabox,page.cropbox,page.rotation)==(before.mediabox,before.cropbox,before.rotation),(index,page.rect,before.rect)
   assert page.get_text()==before.get_text(),index
   a,b=before.get_pixmap(),page.get_pixmap()
   assert (a.width,a.height,a.samples)==(b.width,b.height,b.samples),index
   index+=1
 assert index==len(source)==4
`
async function choose(page:import('@playwright/test').Page,bytes:Uint8Array){
 await page.locator('input[type=file]').setInputFiles({name:'synthetic-source.pdf',mimeType:'application/pdf',buffer:Buffer.from(bytes)})
 await expect(page.getByText('Selected: synthetic-source.pdf')).toBeVisible()
}
test('explicit review of missing matches, boundaries, sanitized collisions and ordinal names precedes independently verified actual ZIP',async({page},info)=>{
  if(info.project.name.includes('mobile'))await page.setViewportSize({width:320,height:780})
  const external:string[]=[];page.on('request',req=>{if(!req.url().startsWith('http://127.0.0.1:4277/')&&!req.url().startsWith('blob:')&&!req.url().startsWith('data:'))external.push(req.url())})
  await page.goto('prototypes/text-rule-split/')
  const source=await makeTextRuleFixture(textRuleSplitLines),before=source.slice()
  await choose(page,source)
  await page.getByRole('button',{name:'Review text rule'}).click()
  const preview=page.getByRole('region',{name:'Text rule preview'})
  await expect(preview.getByTestId('page-match')).toHaveCount(4)
  await expect(preview.getByTestId('page-match').nth(1)).toContainText('Missing marker')
  await expect(preview.getByRole('button',{name:'Create verified ZIP'})).toBeDisabled()
  await page.getByLabel('Allow unmatched selectable-text pages to continue the previous matched section').check()
  await expect(preview).toHaveCount(0)
  await page.getByRole('button',{name:'Review text rule'}).click()
  await expect(preview.getByTestId('page-match').nth(1)).toContainText('Continues alpha')
  await expect(preview.getByTestId('planned-file').nth(0)).toContainText('Pages 1–2 · alpha · alpha.pdf')
  await expect(preview.getByTestId('planned-file').nth(1)).toContainText('Pages 3–3 · beta · beta.pdf')
  await expect(preview.getByTestId('planned-file').nth(2)).toContainText('Pages 4–4 · Alpha · Alpha.pdf')
  await expect(preview.getByText(/Original sanitized names collide/)).toHaveCount(2)
  await expect(preview.getByRole('button',{name:'Create verified ZIP'})).toBeDisabled()
  await page.getByLabel('Add ordinal filename prefixes to resolve sanitized-name collisions').check()
  await expect(preview).toHaveCount(0)
  await page.getByRole('button',{name:'Review text rule'}).click()
  await expect(preview.getByTestId('planned-file').nth(0)).toContainText('01-alpha.pdf')
  await expect(preview.getByTestId('planned-file').nth(1)).toContainText('02-beta.pdf')
  await expect(preview.getByTestId('planned-file').nth(2)).toContainText('03-Alpha.pdf')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await expect(page.getByRole('button',{name:'Download ZIP'})).toHaveCount(0)
  await preview.getByRole('button',{name:'Create verified ZIP'}).click()
  await expect(page.getByText('Verified output ready.')).toBeVisible()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download ZIP'}).click()])
  expect(download.suggestedFilename()).toBe('text-rule-split.zip')
  const dir=await mkdtemp(join(tmpdir(),'rule-proof-'))
  try{const a=join(dir,'source.pdf'),b=join(dir,'split.zip');await writeFile(a,source);await download.saveAs(b);execFileSync('python3',['-c',CHECK,a,b],{stdio:'pipe'});expect(source).toEqual(before)}finally{await rm(dir,{recursive:true,force:true})}
  expect(external).toEqual([])
  await page.getByRole('button',{name:'Start over',exact:true}).click()
  await expect(page.getByRole('button',{name:'Download ZIP'})).toHaveCount(0)
  await expect(preview).toHaveCount(0)
  expect(await page.evaluate(()=>({local:localStorage.length,session:sessionStorage.length}))).toEqual({local:0,session:0})
})
test('rename preview accepts one unique identifier and downloads an exact unchanged PDF copy',async({page})=>{
  await page.goto('prototypes/text-rule-split/')
  const source=await makeTextRuleFixture([['Invoice: R-100'],['Selectable continuation'],['Invoice: R-100']])
  await choose(page,source)
  await page.getByRole('combobox',{name:'Operation'}).selectOption('rename')
  await page.getByRole('button',{name:'Review text rule'}).click()
  const preview=page.getByRole('region',{name:'Text rule preview'})
  await expect(preview.getByTestId('planned-file')).toHaveCount(1)
  await expect(preview.getByTestId('planned-file').first()).toContainText('Pages 1–3 · R-100 · R-100-renamed.pdf')
  await preview.getByRole('button',{name:'Create verified PDF copy'}).click()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download PDF copy'}).click()])
  expect(download.suggestedFilename()).toBe('R-100-renamed.pdf')
  const dir=await mkdtemp(join(tmpdir(),'rule-rename-'))
  try{const path=join(dir,'copy.pdf');await download.saveAs(path);expect(await readFile(path)).toEqual(Buffer.from(source));execFileSync('python3',['-c','import pymupdf,sys;d=pymupdf.open(sys.argv[1]);assert len(d)==3;assert "R-100" in d[0].get_text()',path],{stdio:'pipe'})}finally{await rm(dir,{recursive:true,force:true})}
})
test('ambiguous and invalid occurrences, missing matches and OCR-needed pages are visible without generating output',async({page})=>{
  await page.goto('prototypes/text-rule-split/')
  const source=await makeTextRuleFixture([['Invoice: A','Invoice: B'],['Invoice: A/B'],[],['Selectable but no marker']])
  await choose(page,source);await page.getByRole('button',{name:'Review text rule'}).click()
  const preview=page.getByRole('region',{name:'Text rule preview'})
  await expect(preview.getByTestId('page-match').nth(0)).toContainText('Ambiguous identifiers')
  await expect(preview.getByTestId('page-match').nth(1)).toContainText('Invalid marker occurrence')
  await expect(preview.getByTestId('page-match').nth(2)).toContainText('OCR needed')
  await expect(preview.getByTestId('page-match').nth(3)).toContainText('Missing marker')
  await expect(preview.getByRole('button',{name:'Create verified ZIP'})).toBeDisabled()
  await expect(preview.getByTestId('planned-file')).toHaveCount(0)
  await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
})
test('existing unsafe synthetic fixtures fail before a review or any output',async({page})=>{
  for(const bytes of [await explicitSignatureFixture(undefined,true),indirectStreamLengthFixture()]){
    await page.goto('prototypes/text-rule-split/')
    await choose(page,bytes)
    await page.getByRole('button',{name:'Review text rule'}).click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('region',{name:'Text rule preview'})).toHaveCount(0)
    await expect(page.getByRole('button',{name:/^Download /})).toHaveCount(0)
  }
})
