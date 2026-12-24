import {test,expect} from '@playwright/test'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {makePosterFixture} from '../src/__tests__/posterFixtures'
import {explicitSignatureFixture,indirectStreamLengthFixture} from '../src/__tests__/rewriteSafetyFixtures'
import {installPrivacyAudit} from './helpers/privacyAudit'
const CHECK=String.raw`
import pymupdf as p,sys,math,json
source,out=p.open(sys.argv[1]),p.open(sys.argv[2])
scale,pw,ph,m,overlap,marks=json.loads(sys.argv[3])
original=source[1]; poster=original.get_pixmap(matrix=p.Matrix(scale,scale)); w,h=original.rect.width*scale,original.rect.height*scale
cw,ch=pw-2*m,ph-2*m;sx,sy=cw-overlap,ch-overlap
cols=1+max(0,math.ceil((w-cw-1e-8)/sx));rows=1+max(0,math.ceil((h-ch-1e-8)/sy))
assert len(out)==cols*rows
screens=[]
for idx,page in enumerate(out):
 r,c=divmod(idx,cols); tx,ty=c*sx,r*sy;tw,th=min(cw,w-tx),min(ch,h-ty)
 assert page.rotation==0 and abs(page.rect.width-pw)<.01 and abs(page.rect.height-ph)<.01
 pix=page.get_pixmap();screens.append(pix)
 checked=0
 # Sample source and page independently at physical coordinates away from antialiased vector boundaries.
 for y in range(5,math.floor(th)-5,11):
  for x in range(5,math.floor(tw)-5,11):
   xx,yy=math.floor(tx+x),math.floor(ty+y); expected=poster.pixel(xx,yy)
   if any(poster.pixel(xx+i,yy+j)!=expected for i in [-2,0,2] for j in [-2,0,2]):continue
   actual=pix.pixel(round(m+x),round(m+y))
   assert max(abs(a-b) for a,b in zip(expected,actual))<=1,(idx,x,y,expected,actual)
   checked+=1
 assert checked>30,(idx,checked)
 # On a partial right/bottom sheet, areas beyond artwork remain white except margin guide ticks.
 if tw<cw-30: assert pix.pixel(round(m+tw+22),round(m+th/2))==(255,255,255)
 if th<ch-30: assert pix.pixel(round(m+tw/2),round(m+th+22))==(255,255,255)
 # The source has no stroked paths, so all stroke-line items here are independently read guide marks.
 lines=[(d,item) for d in page.get_drawings() if d['type']=='s' for item in d['items'] if item[0]=='l']
 expected_lines=(8+2*(int(c>0)+int(c+1<cols)+int(r>0)+int(r+1<rows))) if marks and overlap else (8 if marks else 0)
 assert len(lines)==expected_lines,(idx,len(lines),expected_lines)
 for d,item in lines:
  for point in item[1:]:
   x,y=point
   assert 0<=x<=pw+.01 and 0<=y<=ph+.01
   assert x<m or x>m+tw or y<m or y>m+th,(idx,x,y)
 # Later column has trim tick exactly at overlap boundary, not over poster artwork.
 if marks and overlap and c>0:
  assert any(abs(item[1].x-(m+overlap))<.01 and abs(item[2].x-(m+overlap))<.01 and abs(d['width']-.6)<.01 for d,item in lines),(idx,'cut')
 # Later row has the corresponding horizontal trim tick.
 if marks and overlap and r>0:
  assert any(abs(item[1].y-(m+overlap))<.01 and abs(item[2].y-(m+overlap))<.01 and abs(d['width']-.6)<.01 for d,item in lines),(idx,'cut row')
# Compare actual corresponding overlap pixels between neighboring full-width/height samples.
if overlap:
 for r in range(rows):
  for c in range(cols-1):
   a,b=screens[r*cols+c],screens[r*cols+c+1]
   for y in range(8,math.floor(min(ch,h-r*sy))-8,19):
    for x in range(2,int(overlap)-2,5):
     assert a.pixel(round(m+cw-overlap+x),round(m+y))==b.pixel(round(m+x),round(m+y)),('overlap-x',r,c,x,y)
 for r in range(rows-1):
  for c in range(cols):
   a,b=screens[r*cols+c],screens[(r+1)*cols+c]
   for x in range(8,math.floor(min(cw,w-c*sx))-8,19):
    for y in range(2,int(overlap)-2,5):
     assert a.pixel(round(m+x),round(m+ch-overlap+y))==b.pixel(round(m+x),round(m+y)),('overlap-y',r,c,x,y)
`
for(const scenario of [
  {name:'Letter portrait with overlap and guides',scale:125,paper:'letter',orientation:'portrait',overlap:24,marks:true,pw:612,ph:792,summary:'2 rows × 3 columns · 6 sheets',count:6},
  {name:'A4 landscape without overlap or marks',scale:100,paper:'a4',orientation:'landscape',overlap:0,marks:false,pw:297*72/25.4,ph:210*72/25.4,summary:'2 rows × 2 columns · 4 sheets',count:4}
]){
  test('poster '+scenario.name+' previews and independently verifies actual downloaded sheet order, crop and geometry',async({page,context},info)=>{
    if(info.project.name.includes('mobile'))await page.setViewportSize({width:320,height:780})
    const audit=await installPrivacyAudit(page,context,'print-layout')
    await page.goto('print-layout/')
    await expect(page.getByRole('heading',{name:'Pages per Sheet',exact:true})).toBeVisible()
    await page.getByRole('button',{name:'Switch to poster tiling (clears selected PDF)'}).click()
    await expect(page.getByRole('heading',{name:'Poster tiling',exact:true})).toBeFocused()
    const baseline=await audit.snapshot()
    const source=await makePosterFixture(),original=source.slice()
    await page.locator('input[type=file]').setInputFiles({name:'oversized.pdf',mimeType:'application/pdf',buffer:Buffer.from(source)})
    await expect(page.getByText('Selected: oversized.pdf')).toBeVisible()
    await page.getByRole('combobox',{name:'Source page',exact:true}).selectOption('2')
    await page.getByLabel('Paper size').selectOption(scenario.paper)
    await page.getByLabel('Orientation',{exact:true}).selectOption(scenario.orientation)
    await page.getByLabel('Scale (%)').fill(String(scenario.scale))
    await page.getByLabel('Overlap (pt)').fill(String(scenario.overlap))
    await page.getByLabel('Cut and registration marks').setChecked(scenario.marks)
    await expect(page.getByTestId('poster-summary')).toContainText(scenario.summary)
    await expect(page.getByTestId('poster-tile')).toHaveCount(scenario.count)
    await expect(page.getByText('Source thumbnail ready; tile boundaries share the export plan.')).toBeVisible()
    const thumbnail=await page.locator('canvas').evaluate(canvas=>Array.from((canvas as HTMLCanvasElement).getContext('2d')!.getImageData(Math.floor((canvas as HTMLCanvasElement).width/2),Math.floor((canvas as HTMLCanvasElement).height/2),1,1).data));expect(thumbnail[3]).toBe(255);expect(thumbnail.slice(0,3)).not.toEqual([255,255,255])
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    await page.getByLabel('Review sheet').selectOption(String(scenario.count-1))
    expect(await page.getByTestId('sheet-art').getAttribute('width')).toBeTruthy()
    if(scenario.marks){await expect(page.getByTestId('sheet-guide')).toHaveCount(12);await expect(page.locator('[data-testid=sheet-guide][data-kind=cut]')).toHaveCount(4)}
    else await expect(page.getByTestId('sheet-guide')).toHaveCount(0)
    await page.getByRole('button',{name:'Create verified poster PDF'}).click()
    await expect(page.getByText('Verified poster sheets ready.')).toBeVisible()
    await expect(page.getByRole('heading',{name:'Verified poster copy'})).toBeFocused()
    const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download poster PDF'}).click()])
    expect(download.suggestedFilename()).toBe('oversized-poster.pdf')
    const dir=await mkdtemp(join(tmpdir(),'poster-proof-'))
    try{
      const a=join(dir,'source.pdf'),b=join(dir,'poster.pdf');await writeFile(a,source);await download.saveAs(b)
      execFileSync('python3',['-c',CHECK,a,b,JSON.stringify([scenario.scale/100,scenario.pw,scenario.ph,24,scenario.overlap,scenario.marks])],{stdio:'pipe'})
      expect(source).toEqual(original)
    }finally{await rm(dir,{recursive:true,force:true})}
    await expect(page.getByTestId('sheet-thumbnail')).toBeVisible()
    await page.getByLabel('Overlap (pt)').fill(scenario.overlap?'0':'24')
    await expect(page.getByRole('button',{name:'Download poster PDF'})).toHaveCount(0)
    await page.getByRole('button',{name:'Return to Pages per Sheet (clears PDF)'}).click()
    await expect(page.getByRole('button',{name:'Choose files',exact:true})).toBeFocused()
    await expect(page.getByRole('button',{name:'Create printable PDF',exact:true})).toBeDisabled()
    await audit.assertPrivate(baseline); await audit.assertClean()
  })
}
test('poster refuses unsafe source files without preview or download',async({page})=>{
  for(const bytes of [await explicitSignatureFixture(undefined,true),indirectStreamLengthFixture()]){
    await page.goto('print-layout/')
    await page.getByRole('button',{name:'Switch to poster tiling (clears selected PDF)'}).click()
    await page.locator('input[type=file]').setInputFiles({name:'guard.pdf',mimeType:'application/pdf',buffer:Buffer.from(bytes)})
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('button',{name:'Create verified poster PDF'})).toHaveCount(0)
    await expect(page.getByRole('button',{name:'Download poster PDF'})).toHaveCount(0)
  }
})
