import { PDFArray,PDFDocument,PDFHexString,PDFName,degrees,rgb } from 'pdf-lib'
import { describe,expect,it } from 'vitest'
import { inspectAuthoringSource,startFormAuthoring,validateAuthoringFields,authoredWidgetOptions,type AuthoredField } from '../engines/authorAcroForm'
import { fillAcroForm } from '../engines/acroform'
import { explicitSignatureFixture,indirectStreamLengthFixture } from './rewriteSafetyFixtures'

const N=PDFName.of
async function fixture(){const pdf=await PDFDocument.create();for(const rotation of [0,90,180,270]){const p=pdf.addPage([320,440]);p.setCropBox(12,18,290,400);p.setRotation(degrees(rotation));p.drawText(`Original page ${rotation}`,{x:35,y:220,size:13});p.drawRectangle({x:20,y:250,width:30,height:30,color:rgb(.9,.2,.1)})}return pdf.save()}
const text=(name:string,page:number,required=false,defaultValue='Café'):AuthoredField=>({kind:'text',name,label:`Label ${name}`,page,rect:{x:40,y:40,width:120,height:24},required,defaultValue})
const checkBox=(name:string,page:number,defaultValue=true):AuthoredField=>({kind:'checkbox',name,label:'Consent checkbox',page,rect:{x:40,y:90,width:24,height:24},required:true,defaultValue})
const run=async(bytes:Uint8Array,fields:AuthoredField[])=>{const job=startFormAuthoring({file:{displayName:'Synthetic.pdf',bytes},fields});await job.completion;return job}

describe('Manual AcroForm authoring candidate',()=>{
  it('creates Unicode-labelled named fields, checkbox states, explicit ordered page widgets and rotated/cropped rectangle geometry; fills a new editable copy',async()=>{
    const source=await fixture(),original=source.slice(),geometry=(await inspectAuthoringSource({displayName:'x.pdf',bytes:source},new AbortController().signal)).pages
    const fields=[text('住所',2,true),checkBox('checked',1),text('Prüfung',1,true,'Résumé'),text('नाम',3,false,''),checkBox('unchecked',4,false)]
    const result=await run(source,fields);expect(result.error).toBeUndefined();expect(result.result?.verified).toBe(true);expect(source).toEqual(original)
    const output=await PDFDocument.load(result.result!.bytes,{updateMetadata:false}),form=output.getForm()
    expect(form.getFields().map(f=>f.getName())).toEqual(['checked','Prüfung','住所','नाम','unchecked'])
    expect(form.getTextField('Prüfung').getText()).toBe('Résumé');expect(form.getTextField('Prüfung').isRequired()).toBe(true)
    expect(form.getTextField('नाम').getText()??'').toBe('');expect(form.getCheckBox('checked').isChecked()).toBe(true);expect(form.getCheckBox('unchecked').isChecked()).toBe(false)
    for(const field of fields){const actual=form.getField(field.name),widget=actual.acroField.getWidgets()[0],target=authoredWidgetOptions(geometry[field.page-1],field.rect).rect;expect(widget.getRectangle()).toMatchObject(target);expect(actual.acroField.dict.lookup(N('TU'),PDFHexString).decodeText()).toBe(field.label);expect(output.getPage(field.page-1).node.get(N('Tabs'))).toBeUndefined()}
    expect(output.getPage(0).node.lookup(N('Annots'),PDFArray).size()).toBe(2)
    const filled=await fillAcroForm({displayName:'authored.pdf',bytes:result.result!.bytes},[{kind:'text',name:'Prüfung',value:'Überarbeitet'},{kind:'checkbox',name:'checked',value:false}])
    const reopened=(await PDFDocument.load(filled.bytes,{updateMetadata:false})).getForm();expect(reopened.getTextField('Prüfung').getText()).toBe('Überarbeitet');expect(reopened.getCheckBox('checked').isChecked()).toBe(false)
  })
  it('rejects duplicate normalized names, dotted names, overlaps, unsupported defaults and out-of-page positions',async()=>{
    const source=await fixture(),pages=(await inspectAuthoringSource({displayName:'x.pdf',bytes:source},new AbortController().signal)).pages
    expect(()=>validateAuthoringFields([text('é',1),text('e\u0301',2)],pages)).toThrow('unique')
    expect(()=>validateAuthoringFields([text('with.dot',1)],pages)).toThrow('no dots')
    expect(()=>validateAuthoringFields([text('a',1),text('b',1)],pages)).toThrow('overlap')
    expect(()=>validateAuthoringFields([{...text('a',1),rect:{x:280,y:0,width:50,height:20}}],pages)).toThrow('inside')
    const out=await run(source,[text('value',1,false,'文字')]);expect(out.result).toBeUndefined();expect(out.error?.message).toContain('font')
  })
  it('supports a checkbox-only copy and discards cancelled authoring',async()=>{
    const source=await fixture(),result=await run(source,[checkBox('Only',1,false)]);expect(result.error).toBeUndefined();expect(result.result?.verified).toBe(true)
    const job=startFormAuthoring({file:{displayName:'source.pdf',bytes:source},fields:[text('new',1)]});job.cancel();await job.completion;expect(job.state).toBe('cancelled');expect(job.result).toBeUndefined()
  })
  it('refuses parsed signature indicators even without field flags and ambiguous indirect stream Length',async()=>{
    for(const input of [await explicitSignatureFixture(undefined,true),await explicitSignatureFixture(0),indirectStreamLengthFixture()]){const result=await run(input,[text('new',1)]);expect(result.result).toBeUndefined();expect(result.error?.code).toBe('E-CONFIG-01')}
  })
  it('refuses existing forms, annotations, action catalogs and nonordinary target user units',async()=>{
    const doc=await PDFDocument.create();const page=doc.addPage();doc.getForm().createTextField('old').addToPage(page);expect((await run(await doc.save(),[text('new',1)])).result).toBeUndefined()
    const src=await PDFDocument.create();src.addPage();src.catalog.set(N('OpenAction'),src.context.obj({S:'JavaScript',JS:'(synthetic)'}));expect((await run(await src.save(),[text('new',1)])).result).toBeUndefined()
    src.catalog.delete(N('OpenAction'));const annot=src.context.register(src.context.obj({Type:'Annot',Subtype:'Link',Rect:[0,0,20,20]}));src.getPage(0).node.addAnnot(annot);expect((await run(await src.save(),[text('new',1)])).result).toBeUndefined()
    src.getPage(0).node.delete(N('Annots'));src.getPage(0).node.set(N('UserUnit'),src.context.obj(2));expect((await run(await src.save(),[text('new',1)])).result).toBeUndefined()
  })
})
