import { execFileSync } from 'node:child_process'
import { PDFDocument, PDFName, degrees } from 'pdf-lib'
import { expect,test } from 'vitest'
import { openReviewSession } from './localSession'
const base={kind:'note',id:'note-one',page:0,x:20,y:90,author:'Invented reviewer',contents:'Synthetic note – Grüße'} as const
async function source(){const d=await PDFDocument.create();d.addPage([200,300]).drawText('Artificial page');d.addPage([300,200]).drawText('Second page');return d.save()}
test('session adds, writes, reopens and removes only selected thread from original, via independent reader',async()=>{
 const raw=await source(), pristine=raw.slice(), s=await openReviewSession(raw)
 s.add(base);s.add({...base,kind:'reply',id:'reply-one',parentId:base.id,x:45,contents:'Reply'});s.add({...base,kind:'status',id:'status-one',parentId:base.id,x:70,contents:'Accepted',state:'Accepted'});s.add({...base,id:'note-two',page:1,contents:'Retain'})
 await expect(s.prepareCopy(false)).rejects.toThrow();expect(()=>s.removeThread(base.id,false)).toThrow()
 const reviewed=await s.prepareCopy(true)
 s.removeThread(base.id,true)
 const removed=await s.prepareCopy(true)
 expect(s.snapshot().entries.map(e=>e.id)).toEqual(['note-two']);expect(raw).toEqual(pristine)
 const independent=execFileSync('python3',['-c',`import sys,json,base64,fitz
raw=json.load(sys.stdin)
docs=[fitz.open(stream=base64.b64decode(raw[k]),filetype='pdf') for k in ('original','reviewed','removed')]
assert [[len(list(p.annots() or [])) for p in d] for d in docs]==[[0,0],[3,1],[0,1]]
annotations=list(docs[1][0].annots())
assert [a.info['content'] for a in annotations]==['Synthetic note – Grüße','Reply','Accepted']
assert all(a.info['title']=='Invented reviewer' for a in annotations)
assert annotations[1].irt_xref==annotations[0].xref and annotations[2].irt_xref==annotations[0].xref
assert docs[1].xref_get_key(annotations[2].xref,'State')==('name','/Accepted')
for i in range(2):
 assert len({d[i].read_contents() for d in docs})==1
 assert len({d[i].get_pixmap(annots=False).samples for d in docs})==1
assert next(docs[2][1].annots()).info['content']=='Retain'
print('independent annotation and unflattened page checks passed')`],{input:JSON.stringify(Object.fromEntries(Object.entries({original:raw,reviewed,removed}).map(([k,v])=>[k,Buffer.from(v).toString('base64')]))),encoding:'utf8'})
 expect(independent).toContain('independent annotation')
 await expect(openReviewSession(reviewed)).rejects.toThrow()
})
test('rejects invalid plan and source without changing retained draft',async()=>{
 const bytes=await source(), s=await openReviewSession(bytes);s.add(base)
 expect(()=>s.add({...base,id:'outside',x:200})).toThrow();expect(()=>s.add({...base})).toThrow()
 expect(s.snapshot().entries).toEqual([base]);s.snapshot().entries.length=0;expect(s.snapshot().entries).toEqual([base])
 const d=await PDFDocument.load(bytes);d.getPage(0).setRotation(degrees(90));await expect(openReviewSession(await d.save())).rejects.toThrow()
 d.getPage(0).setRotation(degrees(0));d.catalog.set(PDFName.of('OpenAction'),d.context.obj([]));await expect(openReviewSession(await d.save())).rejects.toThrow()
})


test('refuses orphan annotation dictionaries with indirect or optional Type and ambiguous names',async()=>{
 for(const variant of ['indirect-type','optional-type','indirect-subtype','ambiguous-type','unknown-rectangular-subtype'] as const){
  const doc=await PDFDocument.create();doc.addPage([200,300]).drawText('Synthetic orphan control')
  const object=doc.context.obj({Subtype:'Text',Rect:[20,20,40,40]})
  if(variant==='indirect-type')object.set(PDFName.of('Type'),doc.context.register(PDFName.of('Annot')))
  if(variant==='indirect-subtype')object.set(PDFName.of('Subtype'),doc.context.register(PDFName.of('Text')))
  if(variant==='ambiguous-type')object.set(PDFName.of('Type'),doc.context.obj(17))
  if(variant==='unknown-rectangular-subtype')object.set(PDFName.of('Subtype'),PDFName.of('InventedUnknown'))
  doc.context.register(object)
  await expect(openReviewSession(await doc.save())).rejects.toThrow()
 }
})
