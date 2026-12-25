import { test,expect,type Page } from '@playwright/test'
import { PDFDocument,degrees,rgb } from 'pdf-lib'
import { explicitSignatureFixture,indirectStreamLengthFixture } from '../../src/__tests__/rewriteSafetyFixtures'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp,readFile,rm,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function fixture(){const pdf=await PDFDocument.create();for(const rotation of [0,90,180,270]){const p=pdf.addPage([320,440]);p.setCropBox(12,18,290,400);p.setRotation(degrees(rotation));p.drawText(`Original page ${rotation}`,{x:35,y:220,size:13});p.drawRectangle({x:20,y:250,width:30,height:30,color:rgb(.9,.2,.1)})}return Buffer.from(await pdf.save())}
const CHECK=String.raw`
import pymupdf as p,sys,re
src,out=p.open(sys.argv[1]),p.open(sys.argv[2])
planned=[ [('Consent','Consent label',True,'Yes',(40,90,24,24)),('Prüfung','Prüfung label',True,'Résumé',(40,40,120,24))], [('住所','住所 label',True,'Café',(60,50,120,24))], [('नाम','नाम label',False,'',(40,40,120,24))], [('Opt','Opt label',True,'Off',(40,90,24,24))] ]
assert len(src)==len(out)==4
for i,(a,b,fields) in enumerate(zip(src,out,planned)):
    assert a.rect==b.rect and a.cropbox==b.cropbox and a.rotation==b.rotation 
    assert all(line in b.get_text() for line in a.get_text().splitlines())
    widgets=list(b.widgets());assert [w.field_name for w in widgets]==[f[0] for f in fields]
    for w,(name,label,required,value,(x,y,width,height)) in zip(widgets,fields):
        assert w.field_label==label and bool(w.field_flags&2)==required,(name,w.field_label,w.field_flags)
        assert (w.field_value or '')==value,(name,w.field_value,value)
        rect=w.rect*b.rotation_matrix
        assert all(abs(n-m)<.05 for n,m in zip(rect,(x,y,x+width,y+height))),(i,name,rect,(x,y,width,height))
        kind,parent=out.xref_get_key(w.xref,'Parent'); parent=int(parent.split()[0]); assert kind=='xref'
        dv=out.xref_get_key(parent,'DV');assert dv[1]==('/'+value if name in ['Consent','Opt'] else value),(name,dv)
        assert out.xref_get_key(w.xref,'AP/N')[0]!='null'
        inside=b.get_pixmap(clip=p.Rect(x+4,y+4,x+width-4,y+height-4))
        if value not in ('','Off'):assert min(inside.samples)<100,(name,min(inside.samples))
        else:assert min(inside.samples)>220,(name,min(inside.samples))
    original,changed=a.get_pixmap(),b.get_pixmap()
    assert (original.width,original.height)==(changed.width,changed.height)
    width,height=original.width,original.height;aa,bb=original.samples,changed.samples
    for y in range(height):
        for x in range(width):
            if any(rx-2<=x<=rx+rw+2 and ry-2<=y<=ry+rh+2 for _,_,_,_,(rx,ry,rw,rh) in fields):continue
            j=(y*width+x)*3;assert aa[j:j+3]==bb[j:j+3],(i,x,y,aa[j:j+3],bb[j:j+3])
    assert out.xref_get_key(b.xref,'Tabs')[0]=='null'
root=out.pdf_catalog();kind,form=out.xref_get_key(root,'AcroForm');form=int(form.split()[0]);assert kind=='xref'
# Actual independent fill/update and saved reopening, not just inspecting widgets.
first=out[0];widgets={w.field_name:w for w in first.widgets()};widgets['Prüfung'].field_value='Changed';widgets['Prüfung'].update();widgets['Consent'].field_value='Off';widgets['Consent'].update()
out.save(sys.argv[3]);filled=p.open(sys.argv[3]);again={w.field_name:w for w in filled[0].widgets()};assert again['Prüfung'].field_value=='Changed' and again['Consent'].field_value=='Off'
assert min(filled[0].get_pixmap(clip=p.Rect(44,44,156,60)).samples)<100
`
async function add(page:Page,opts:{name:string;page:number;kind?:'text'|'checkbox';value:string|boolean;required:boolean;y:number;x?:number}){
  const kind=opts.kind??'text'
  await page.getByRole('combobox',{name:'Field type',exact:true}).selectOption(kind)
  await page.getByLabel('Field name (unique, no dots)',{exact:true}).fill(opts.name)
  await page.getByLabel('Field label (tooltip/accessibility)',{exact:true}).fill(`${opts.name} label`)
  await page.getByRole('combobox',{name:'Target page'}).selectOption(String(opts.page))
  await page.getByLabel('Left (pt)',{exact:true}).fill(String(opts.x??40));await page.getByLabel('Top (pt)',{exact:true}).fill(String(opts.y))
  await page.getByLabel('Width (pt)',{exact:true}).fill(kind==='checkbox'?'24':'120');await page.getByLabel('Height (pt)',{exact:true}).fill('24')
  if(kind==='checkbox')await page.getByLabel('Checked by default',{exact:true}).setChecked(Boolean(opts.value));else await page.getByLabel('Default text',{exact:true}).fill(String(opts.value))
  await page.getByLabel('Required field',{exact:true}).setChecked(opts.required)
  await page.getByRole('button',{name:'Add field',exact:true}).click()
}
test('gated authoring: create, reposition, reorder, preview and independently fill/reopen actual download',async({page,baseURL})=>{
  const external:string[]=[],origin=new URL(baseURL!).origin;await page.route('**/*',route=>{const request=route.request(),url=new URL(request.url());if(['blob:','data:'].includes(url.protocol))return route.continue();if(url.origin===origin&&request.method()==='GET'&&!request.postData()&&!['Prüfung','住所','नाम','Résumé','Café','source.pdf'].some(value=>decodeURIComponent(url.href).includes(value)))return route.continue();external.push('Unexpected request outside local assets');return route.abort()})
  const source=await fixture(),original=Buffer.from(source)
  await page.goto('prototypes/acroform-authoring/')
  await page.getByLabel('Choose a static PDF').setInputFiles({name:'source.pdf',mimeType:'application/pdf',buffer:source})
  await expect(page.getByText('Source ready. Enter a field and choose its position.')).toBeVisible()
  await add(page,{name:'Prüfung',page:1,value:'Résumé',required:true,y:40})
  await add(page,{name:'Consent',page:1,kind:'checkbox',value:true,required:true,y:90})
  await page.getByRole('button',{name:'Move Consent earlier'}).press('Enter')
  await add(page,{name:'住所',page:2,value:'Café',required:true,y:40})
  await page.getByRole('button',{name:'Edit or reposition 住所'}).click();await page.getByLabel('Left (pt)',{exact:true}).fill('60');await page.getByLabel('Top (pt)',{exact:true}).fill('50');await page.getByRole('button',{name:'Update field',exact:true}).click()
  await add(page,{name:'नाम',page:3,value:'',required:false,y:40})
  await add(page,{name:'Opt',page:4,kind:'checkbox',value:false,required:true,y:90})
  await add(page,{name:'Opt',page:4,kind:'checkbox',value:false,required:false,y:130})
  await expect(page.getByRole('alert')).toContainText('must be unique');await page.getByRole('button',{name:'Clear proposed field'}).click()
  await page.getByRole('button',{name:'Create verified editable copy'}).click()
  await expect(page.getByText('Verified editable PDF copy ready.',{exact:true})).toBeVisible()
  await page.getByRole('combobox',{name:'Review exported page'}).selectOption('2')
  await expect(page.getByRole('img',{name:'Edited copy page 2'})).toBeVisible();await expect(page.getByText('Page preview ready.',{exact:true})).toBeVisible()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download editable PDF copy'}).click()])
  expect(download.suggestedFilename()).toBe('source-fillable.pdf');expect(source).toEqual(original);expect(external).toEqual([])
  const dir=await mkdtemp(join(tmpdir(),'authoring-'))
  try{const before=join(dir,'source.pdf'),out=join(dir,'authored.pdf'),filled=join(dir,'filled.pdf');await writeFile(before,source);await download.saveAs(out);execFileSync('qpdf',['--check',out],{stdio:'pipe'});execFileSync('python3',['-c',CHECK,before,out,filled],{stdio:'pipe'})}finally{await rm(dir,{recursive:true,force:true})}
  await page.getByRole('button',{name:'Start over',exact:true}).click();await expect(page.getByRole('button',{name:'Download editable PDF copy'})).toHaveCount(0)
})
test('reject an existing form and leave no authoring or download controls',async({page})=>{
  const pdf=await PDFDocument.create();const p=pdf.addPage();pdf.getForm().createTextField('existing').addToPage(p)
  await page.goto('prototypes/acroform-authoring/');await page.getByLabel('Choose a static PDF').setInputFiles({name:'existing.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())})
  await expect(page.getByRole('alert')).toContainText('without existing forms');await expect(page.getByRole('button',{name:'Create verified editable copy'})).toHaveCount(0)
})


test('refuse an orphan parsed signature and ambiguous indirect stream Length before authoring',async({page})=>{
  for(const bytes of [await explicitSignatureFixture(undefined,true),indirectStreamLengthFixture()]){
    await page.goto('prototypes/acroform-authoring/');await page.getByLabel('Choose a static PDF').setInputFiles({name:'guard.pdf',mimeType:'application/pdf',buffer:Buffer.from(bytes)})
    await expect(page.getByRole('alert')).toContainText(/requires a readable unsigned static PDF|digital signature indicator|cannot be safely rewritten/);await expect(page.getByRole('button',{name:'Create verified editable copy'})).toHaveCount(0)
  }
})

// Characterization only: a green test demonstrates trustworthy observed evidence,
// not that the reader necessarily follows the requested array order.
test('synthetic PDF.js keyboard order characterization',async({page,browser,browserName,baseURL})=>{
  const origin=new URL(baseURL!).origin,external:string[]=[]
  await page.context().route('**/*',route=>{
    const req=route.request(),url=new URL(req.url())
    if(['blob:','data:'].includes(url.protocol)||url.origin===origin&&req.method()==='GET'&&!req.postData())return route.continue()
    external.push('Unexpected request outside local assets');return route.abort()
  })
  const source=await fixture(),original=Buffer.from(source)
  await page.goto('prototypes/acroform-authoring/')
  await page.getByLabel('Choose a static PDF').setInputFiles({name:'source.pdf',mimeType:'application/pdf',buffer:source})
  await expect(page.getByText('Source ready. Enter a field and choose its position.')).toBeVisible()
  await add(page,{name:'Right',page:1,x:165,y:40,value:'Right',required:false})
  await add(page,{name:'Lower',page:1,y:90,kind:'checkbox',value:true,required:true})
  await add(page,{name:'Left',page:1,y:40,value:'Left',required:true})
  await add(page,{name:'Next',page:2,y:40,value:'Next',required:false})
  await page.getByRole('button',{name:'Create verified editable copy'}).click()
  await expect(page.getByText('Verified editable PDF copy ready.',{exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'Download editable PDF copy'})).toBeEnabled()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download editable PDF copy'}).click()])
  const dir=await mkdtemp(join(tmpdir(),'authoring-tab-order-'))
  try{
    const out=join(dir,'authored.pdf');await download.saveAs(out)
    expect(source).toEqual(original)
    execFileSync('python3',['-c',`
import pymupdf as p,sys
d=p.open(sys.argv[1])
assert [w.field_name for w in d[0].widgets()]==['Right','Lower','Left']
assert [w.field_name for w in d[1].widgets()]==['Next']
assert d.xref_get_key(d[0].xref,'Tabs')[0]=='null'
assert d.xref_get_key(d[1].xref,'Tabs')[0]=='null'
for page in d:
    for w in page.widgets() or []:
        assert w.field_label==w.field_name+' label'
`,out],{stdio:'pipe'})
    const authored=await readFile(out),digest=createHash('sha256').update(authored).digest('hex')
    const handoff={role:'authoring-tab-order376-controlled-test',bytes:Array.from(authored),digest,length:authored.length}
    const openEvidence=async(expectedDigest:string)=>{
      await page.goto('prototypes/acroform-authoring/tab-order.html')
      await expect(page.locator('input[type=file]')).toHaveCount(0)
      await page.evaluate(async data=>{
        const modulePath='/prototypes/acroform-authoring/tab-order.ts'
        const reader=await import(modulePath)
        await reader.runSyntheticEvidence(data)
      },{...handoff,digest:expectedDigest})
    }
    // Same benign bytes, deliberately incorrect transfer hash; no parser
    // entry or widget affordance should be offered on this rejected handoff.
    await openEvidence((digest[0]==='0'?'1':'0')+digest.slice(1))
    await expect(page.getByRole('status')).toHaveText('Synthetic reader could not render the controlled copy (digest)')
    await expect(page.locator('#viewer .annotationLayer input, #viewer canvas')).toHaveCount(0)
    await expect(page.getByRole('button',{name:'Start keyboard traversal'})).toBeDisabled()
    await openEvidence(digest)
    await expect(page.getByRole('status')).toHaveText('PDF.js 6.4.299 annotation layers ready')
    const controls=page.locator('#viewer .annotationLayer input')
    await expect(controls).toHaveCount(4)
    for(const c of await controls.all())await expect(c).toBeVisible()
    const active=()=>page.evaluate(()=>{
      const a=document.activeElement
      return a instanceof HTMLInputElement?{name:a.name,label:a.getAttribute('aria-label')||a.closest('section')?.title||a.title}:null
    })
    await page.getByRole('button',{name:'Start keyboard traversal'}).click()
    const forward=[]
    for(let i=0;i<4;i++){await page.keyboard.press('Tab');forward.push(await active())}
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button',{name:'End keyboard traversal'})).toBeFocused()
    const reverse=[]
    for(let i=0;i<4;i++){await page.keyboard.press('Shift+Tab');reverse.push(await active())}
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByRole('button',{name:'Start keyboard traversal'})).toBeFocused()
    const names=forward.map(v=>v?.name)
    expect([...names].sort()).toEqual(['Left','Lower','Next','Right'])
    expect(reverse).toEqual([...forward].reverse())
    for(const entry of forward)expect(entry?.label).toBe(entry?.name+' label')
    const requested=['Right','Lower','Left','Next']
    console.log(JSON.stringify({reader:'PDF.js 6.4.299 annotation layer',browser:browserName,browserVersion:browser.version(),requested,forward,reverse,matchesRequested:JSON.stringify(names)===JSON.stringify(requested)}))
    await page.evaluate(async()=>{
      const modulePath='/prototypes/acroform-authoring/tab-order.ts'
      const reader=await import(modulePath)
      await reader.disposeSyntheticEvidence()
    })
    await expect(controls).toHaveCount(0)
    await expect(page.locator('#viewer canvas')).toHaveCount(0)
    await expect(page.getByRole('button',{name:'Start keyboard traversal'})).toBeDisabled()
    await expect(page.getByRole('status')).toHaveText('Synthetic reading session closed')
    expect(external).toEqual([])
  }finally{await rm(dir,{recursive:true,force:true})}
})
