import { test,expect,type Page } from '@playwright/test'
import { PDFDocument,degrees,rgb } from 'pdf-lib'
import { explicitSignatureFixture,indirectStreamLengthFixture } from '../src/__tests__/rewriteSafetyFixtures'
import { execFileSync } from 'node:child_process'
import { mkdtemp,rm,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {installPrivacyAudit} from './helpers/privacyAudit'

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
async function add(page:Page,opts:{name:string;page:number;kind?:'text'|'checkbox';value:string|boolean;required:boolean;y:number}){
  const kind=opts.kind??'text'
  await page.getByRole('combobox',{name:'Field type',exact:true}).selectOption(kind)
  await page.getByLabel('Field name (unique, no dots)',{exact:true}).fill(opts.name)
  await page.getByLabel('Field label (tooltip/accessibility)',{exact:true}).fill(`${opts.name} label`)
  await page.getByRole('combobox',{name:'Target page'}).selectOption(String(opts.page))
  await page.getByLabel('Left (pt)',{exact:true}).fill('40');await page.getByLabel('Top (pt)',{exact:true}).fill(String(opts.y))
  await page.getByLabel('Width (pt)',{exact:true}).fill(kind==='checkbox'?'24':'120');await page.getByLabel('Height (pt)',{exact:true}).fill('24')
  if(kind==='checkbox')await page.getByLabel('Checked by default',{exact:true}).setChecked(Boolean(opts.value));else await page.getByLabel('Default text',{exact:true}).fill(String(opts.value))
  await page.getByLabel('Required field',{exact:true}).setChecked(opts.required)
  await page.getByRole('button',{name:'Add field',exact:true}).click()
}
test('public opt-in authoring: create, reposition, reorder, preview and independently fill/reopen actual download',async({page,context})=>{
  const audit=await installPrivacyAudit(page,context,'fill-forms')
  const source=await fixture(),original=Buffer.from(source)
  await page.goto('fill-forms/');await expect(page.getByRole('heading',{name:'Fill PDF Forms',exact:true})).toBeVisible();await page.getByRole('button',{name:'Create fillable fields on a static PDF',exact:true}).click();await expect(page.getByRole('heading',{name:'Author a fillable PDF',exact:true})).toBeFocused();const baseline=await audit.snapshot()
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
  await expect(page.getByText('Verified editable PDF copy ready.',{exact:true})).toBeVisible();await expect(page.getByRole('heading',{name:'Verified editable copy',exact:true})).toBeFocused()
  await page.getByRole('combobox',{name:'Review exported page'}).selectOption('2')
  await expect(page.getByRole('img',{name:'Edited copy page 2'})).toBeVisible();await expect(page.getByText('Page preview ready.',{exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'Download editable PDF copy'})).toBeEnabled();await page.getByLabel('Preview saved editable copy').uncheck();await expect(page.getByRole('button',{name:'Download editable PDF copy'})).toBeDisabled();await page.getByLabel('Preview saved editable copy').check();await expect(page.getByRole('img',{name:'Edited copy page 2'})).toBeVisible();await expect(page.getByRole('button',{name:'Download editable PDF copy'})).toBeEnabled()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download editable PDF copy'}).click()])
  expect(download.suggestedFilename()).toBe('source-fillable.pdf');expect(source).toEqual(original)
  const dir=await mkdtemp(join(tmpdir(),'authoring-'))
  try{const before=join(dir,'source.pdf'),out=join(dir,'authored.pdf'),filled=join(dir,'filled.pdf');await writeFile(before,source);await download.saveAs(out);execFileSync('qpdf',['--check',out],{stdio:'pipe'});execFileSync('python3',['-c',CHECK,before,out,filled],{stdio:'pipe'})}finally{await rm(dir,{recursive:true,force:true})}
  await page.getByRole('button',{name:'Start over',exact:true}).click();await expect(page.getByRole('button',{name:'Download editable PDF copy'})).toHaveCount(0);await page.getByRole('button',{name:'Return to Fill PDF Forms (clears draft)'}).click();await expect(page.getByRole('heading',{name:'Fill PDF Forms',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Prepare PDF',exact:true})).toBeDisabled();await audit.assertPrivate(baseline);await audit.assertClean()
})
test('reject an existing form and leave no authoring or download controls',async({page})=>{
  const pdf=await PDFDocument.create();const p=pdf.addPage();pdf.getForm().createTextField('existing').addToPage(p)
  await page.goto('fill-forms/');await page.getByRole('button',{name:'Create fillable fields on a static PDF',exact:true}).click();await page.getByLabel('Choose a static PDF').setInputFiles({name:'existing.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())})
  await expect(page.getByRole('alert')).toContainText('without existing forms');await expect(page.getByRole('button',{name:'Create verified editable copy'})).toHaveCount(0)
})


test('refuse an orphan parsed signature and ambiguous indirect stream Length before authoring',async({page})=>{
  for(const bytes of [await explicitSignatureFixture(undefined,true),indirectStreamLengthFixture()]){
    await page.goto('fill-forms/');await page.getByRole('button',{name:'Create fillable fields on a static PDF',exact:true}).click();await page.getByLabel('Choose a static PDF').setInputFiles({name:'guard.pdf',mimeType:'application/pdf',buffer:Buffer.from(bytes)})
    await expect(page.getByRole('alert')).toContainText(/requires a readable unsigned static PDF|digital signature indicator|cannot be safely rewritten/);await expect(page.getByRole('button',{name:'Create verified editable copy'})).toHaveCount(0)
  }
})

const READER_ROUND_TRIP=String.raw`
import pymupdf as p,sys
source,authored=p.open(sys.argv[1]),p.open(sys.argv[2])
assert len(source)==len(authored)==4
rotations=(0,90,180,270)
original_appearances=[]
def inside_samples(page,rect):
    return page.get_pixmap(clip=rect+(4,4,-4,-4)).samples
def outside_fields_unchanged(left,right,rects):
    a,b=left.get_pixmap(),right.get_pixmap()
    assert (a.width,a.height,a.n)==(b.width,b.height,b.n)
    aa,bb=a.samples,b.samples
    for y in range(a.height):
        for x in range(a.width):
            if any(r.x0-2<=x<=r.x1+2 and r.y0-2<=y<=r.y1+2 for r in rects): continue
            j=(y*a.width+x)*a.n
            assert aa[j:j+a.n]==bb[j:j+a.n],(left.number,x,y)
for i,rotation in enumerate(rotations):
    page=authored[i]
    assert source[i].rect==page.rect and source[i].rotation==page.rotation==rotation
    assert source[i].cropbox==page.cropbox
    widgets=list(page.widgets())
    assert [w.field_name for w in widgets]==['Text'+str(rotation),'Check'+str(rotation)]
    assert [w.field_type for w in widgets]==[p.PDF_WIDGET_TYPE_TEXT,p.PDF_WIDGET_TYPE_CHECKBOX]
    text,check=widgets
    assert text.field_label=='Text'+str(rotation)+' label'
    assert check.field_label=='Check'+str(rotation)+' label'
    assert bool(text.field_flags&2)==(i%2==0)
    assert bool(check.field_flags&2)==(i%2!=0)
    assert (text.field_value or '')==('' if i==3 else 'Before')
    assert check.field_value==('Yes' if i%2==0 else 'Off')
    rects=[w.rect*page.rotation_matrix for w in widgets]
    assert rects==[p.Rect(40,40,160,64),p.Rect(40,90,64,114)],(rotation,rects)
    outside_fields_unchanged(source[i],page,rects)
    before_text=inside_samples(page,rects[0])
    before_check=inside_samples(page,rects[1])
    original_appearances.append((before_text,before_check))
    assert (min(before_text)<100)==(i!=3)
    assert (min(before_check)<100)==(i%2==0)
    text.field_value='After'
    text.update()
    check.field_value='Yes' if i%2 else 'Off'
    check.update()
authored.save(sys.argv[3])
filled=p.open(sys.argv[3])
assert len(filled)==4
for i,rotation in enumerate(rotations):
    page=filled[i]
    assert page.rect==source[i].rect and page.cropbox==source[i].cropbox and page.rotation==rotation
    widgets=list(page.widgets())
    assert [w.field_name for w in widgets]==['Text'+str(rotation),'Check'+str(rotation)]
    assert [w.field_value for w in widgets]==['After','Yes' if i%2 else 'Off'],(rotation,[w.field_value for w in widgets])
    rects=[w.rect*page.rotation_matrix for w in widgets]
    assert rects==[p.Rect(40,40,160,64),p.Rect(40,90,64,114)]
    assert all(filled.xref_get_key(w.xref,'AP/N')[0]!='null' for w in widgets)
    after_text,after_check=(inside_samples(page,r) for r in rects)
    assert min(after_text)<100
    assert (min(after_check)<100)==(i%2!=0)
    assert after_text!=original_appearances[i][0] and after_check!=original_appearances[i][1],rotation
    outside_fields_unchanged(source[i],page,rects)
`

test('independent reader edits both supported fields on every cropped rotation, saves and reopens without changing untouched pixels',async({page})=>{
  test.setTimeout(90_000)
  const source=await fixture(),original=Buffer.from(source)
  await page.goto('fill-forms/')
  await page.getByRole('button',{name:'Create fillable fields on a static PDF',exact:true}).click()
  await page.getByLabel('Choose a static PDF').setInputFiles({name:'round-trip.pdf',mimeType:'application/pdf',buffer:source})
  await expect(page.getByText('Source ready. Enter a field and choose its position.')).toBeVisible()
  for(const [i,rotation] of [0,90,180,270].entries()){
    await add(page,{name:`Text${rotation}`,page:i+1,value:i===3?'':'Before',required:i%2===0,y:40})
    await add(page,{name:`Check${rotation}`,page:i+1,kind:'checkbox',value:i%2===0,required:i%2!==0,y:90})
  }
  await page.getByRole('button',{name:'Create verified editable copy'}).click()
  await expect(page.getByText('Verified editable PDF copy ready.',{exact:true})).toBeVisible()
  const downloadButton=page.getByRole('button',{name:'Download editable PDF copy'})
  await expect(downloadButton).toBeEnabled()
  const [download]=await Promise.all([page.waitForEvent('download'),downloadButton.click()])
  expect(download.suggestedFilename()).toBe('round-trip-fillable.pdf');expect(source).toEqual(original)
  const dir=await mkdtemp(join(tmpdir(),'authoring-reader-roundtrip-'))
  try{
    const before=join(dir,'source.pdf'),out=join(dir,'authored.pdf'),filled=join(dir,'filled.pdf')
    await writeFile(before,source);await download.saveAs(out)
    // Separate independent parser/edit/render from the app's pdf-lib/PDF.js path.
    execFileSync('python3',['-c',READER_ROUND_TRIP,before,out,filled],{stdio:'pipe'})
  }finally{await rm(dir,{recursive:true,force:true})}
})


test('authoring replacement rejects invalid sources, preserves a draft on cancel, and replaces only after confirmation',async({page,context})=>{
  test.setTimeout(90_000)
  const audit=await installPrivacyAudit(page,context,'fill-forms'),original=await fixture()
  const invalid=await PDFDocument.create();invalid.getForm().createTextField('existing').addToPage(invalid.addPage())
  const replacement=await PDFDocument.create();replacement.addPage([200,260]).drawText('Replacement only marker',{x:30,y:100,size:12})
  const validBytes=Buffer.from(await replacement.save())
  await page.goto('fill-forms/');await page.getByRole('button',{name:'Create fillable fields on a static PDF',exact:true}).click()
  const baseline=await audit.snapshot(),picker=page.getByLabel('Choose a static PDF')
  const fieldName=page.getByLabel('Field name (unique, no dots)',{exact:true}),fieldLabel=page.getByLabel('Field label (tooltip/accessibility)',{exact:true})
  const retained=page.getByRole('button',{name:'Edit or reposition RetainedField',exact:true}),dialog=page.getByRole('dialog',{name:'Replace the authoring source?'})
  const chooseReplacement=()=>picker.setInputFiles({name:'new-source.pdf',mimeType:'application/pdf',buffer:validBytes})
  await picker.setInputFiles({name:'original.pdf',mimeType:'application/pdf',buffer:original})
  await expect(page.getByText('Source ready. Enter a field and choose its position.')).toBeVisible()
  await add(page,{name:'RetainedField',page:1,value:'Retained',required:true,y:40})
  await fieldName.fill('PendingField');await fieldLabel.fill('Pending label')
  await picker.setInputFiles({name:'unsupported.pdf',mimeType:'application/pdf',buffer:Buffer.from(await invalid.save())})
  await expect(page.getByRole('alert')).toContainText('Current PDF remains open.')
  await expect(page.getByText('Current source: original.pdf',{exact:true})).toBeVisible()
  await expect(retained).toBeVisible();await expect(fieldName).toHaveValue('PendingField');await expect(fieldLabel).toHaveValue('Pending label')
  await picker.setInputFiles([])
  await expect(retained).toBeVisible();await expect(fieldName).toHaveValue('PendingField')
  await chooseReplacement();await expect(dialog).toBeVisible();await expect(dialog.getByRole('button',{name:'Keep current source'})).toBeFocused()
  await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(picker).toBeFocused()
  await expect(retained).toBeVisible();await expect(fieldName).toHaveValue('PendingField');await expect(fieldLabel).toHaveValue('Pending label')
  await page.getByRole('button',{name:'Clear proposed field',exact:true}).click()
  await page.getByRole('button',{name:'Create verified editable copy'}).click()
  await expect(page.getByText('Verified editable PDF copy ready.',{exact:true})).toBeVisible()
  const downloadButton=page.getByRole('button',{name:'Download editable PDF copy'});await expect(downloadButton).toBeEnabled()
  await chooseReplacement();await expect(dialog).toBeVisible();await dialog.getByRole('button',{name:'Keep current source'}).click()
  await expect(dialog).toHaveCount(0);await expect(downloadButton).toBeEnabled()
  const [download]=await Promise.all([page.waitForEvent('download'),downloadButton.click()])
  expect(download.suggestedFilename()).toBe('original-fillable.pdf')
  const dir=await mkdtemp(join(tmpdir(),'authoring-replace-'))
  try{
    const out=join(dir,'copy.pdf');await download.saveAs(out);execFileSync('qpdf',['--check',out],{stdio:'pipe'})
    execFileSync('python3',['-c',"import pymupdf as p,sys; d=p.open(sys.argv[1]); assert len(d)==4; w=list(d[0].widgets()); assert len(w)==1 and w[0].field_name=='RetainedField' and w[0].field_value=='Retained'; assert 'Original page 0' in d[0].get_text(); assert 'Replacement only marker' not in d[0].get_text()",out],{stdio:'pipe'})
  }finally{await rm(dir,{recursive:true,force:true})}
  await chooseReplacement();await expect(dialog).toBeVisible();await dialog.getByRole('button',{name:'Discard changes and replace source'}).click()
  await expect(page.getByText('Source ready. Enter a field and choose its position.')).toBeVisible()
  await expect(page.getByText('Current source: new-source.pdf',{exact:true})).toBeVisible()
  await expect(downloadButton).toHaveCount(0);await expect(retained).toHaveCount(0);await expect(fieldName).toHaveValue('')
  await expect(page.getByRole('combobox',{name:'Target page'}).locator('option')).toHaveCount(1)
  await expect(page.getByRole('button',{name:'Create verified editable copy'})).toBeDisabled()
  await audit.assertPrivate(baseline);await audit.assertClean()
})
