import { describe,expect,it } from 'vitest'
import { PDFDocument,PDFName,degrees,rgb } from 'pdf-lib'
import { indirectStreamLengthFixture,explicitSignatureFixture } from './rewriteSafetyFixtures'
import { facingPlan,inspectFacingSource,startFacingSplit } from '../tools/facingPageSplit'
import { cropDisplaySize,type CropPage } from '../tools/cropPlan'
import { openDocument } from '../engines/pdfjs'

const settings={divider:40,gutter:10,order:'left-right'} as const
const source:CropPage={box:[10,-20,110,180],rotation:0,userUnit:2}
describe('facing-page split geometry',()=>{
  it.each([
    [0,[10,-20,45,180],[55,-20,110,180],70,110],
    [90,[10,-20,110,50],[10,70,110,180],140,220],
    [180,[75,-20,110,180],[10,-20,65,180],70,110],
    [270,[10,110,110,180],[10,-20,110,90],140,220],
  ] as [number,number[],number[],number,number][])('uses displayed left/right after rotation %s and preserves user units', (rotation,left,right,leftWidth,rightWidth)=>{
    const plan=facingPlan([{...source,rotation}],settings)
    expect(plan.map(p=>p.geometry.box)).toEqual([left,right])
    expect(plan.map(p=>cropDisplaySize(p.geometry).width)).toEqual([leftWidth,rightWidth])
    expect(plan.every(p=>p.geometry.userUnit===2&&p.geometry.rotation===rotation)).toBe(true)
  })
  it('orders two pages per spread, with unequal sizes and optional gutter',()=>{
    const second:CropPage={box:[0,0,240,180],rotation:90,userUnit:1}
    const left=facingPlan([source,second],{divider:50,gutter:0,order:'left-right'})
    expect(left.map(p=>[p.sourcePage,p.side])).toEqual([[1,'left'],[1,'right'],[2,'left'],[2,'right']])
    expect(left.map(p=>cropDisplaySize(p.geometry).width)).toEqual([100,100,90,90])
    const reverse=facingPlan([source,second],{...settings,order:'right-left'})
    expect(reverse.map(p=>[p.sourcePage,p.side])).toEqual([[1,'right'],[1,'left'],[2,'right'],[2,'left']])
  })
  it('rejects invalid gutter/divider, tiny halves, invalid order and output-page limit',()=>{
    for(const bad of [{...settings,divider:0},{...settings,gutter:80},{...settings,gutter:-1},{...settings,divider:NaN},{...settings,divider:.01,gutter:0}]){
      expect(()=>facingPlan([source],bad)).toThrow()
    }
    expect(()=>facingPlan(Array(21).fill(source),settings)).toThrow('20 source spreads')
  })
})

async function fixture(){
  const pdf=await PDFDocument.create()
  for(let i=0;i<4;i++){
    const p=pdf.addPage([300,340]);p.setMediaBox(-10,-20,300,340)
    p.setCropBox(30,40,180,200);p.setRotation(degrees(i*90))
    p.node.set(PDFName.of('UserUnit'),pdf.context.obj(2))
    p.drawRectangle({x:40,y:50,width:80,height:70,color:rgb(1,0,0)})
    p.drawText(`Spread ${i+1}`,{x:70,y:140,size:12})
  }
  return pdf.save()
}
describe('facing-page local copy',()=>{
  it('reopens two correctly rotated visual pages per source, with separate media and crop boxes',async()=>{
    const bytes=await fixture(),before=bytes.slice()
    const sourcePages=await inspectFacingSource(bytes,new AbortController().signal), plan=facingPlan(sourcePages,settings)
    const job=startFacingSplit({file:{displayName:'spread.pdf',bytes},settings})
    await job.completion
    expect(job.state).toBe('done')
    expect(job.result?.name).toBe('spread-facing-pages.pdf')
    expect(job.result?.expectedPages).toBe(8)
    expect(bytes).toEqual(before)
    const result=await PDFDocument.load(job.result!.bytes,{updateMetadata:false})
    expect(result.getPageCount()).toBe(8)
    for(const [i,page] of result.getPages().entries()){
      const [x0,y0,x1,y1]=plan[i].geometry.box
      expect(page.getMediaBox()).toEqual({x:x0,y:y0,width:x1-x0,height:y1-y0})
      expect(page.getCropBox()).toEqual(page.getMediaBox())
      expect(page.getRotation().angle).toBe(plan[i].geometry.rotation)
    }
    const reader=await openDocument(job.result!.bytes,{strict:true,quiet:true})
    try{expect(reader.numPages).toBe(8)}finally{await reader.destroy()}
  })
  it('refuses ambiguous stream parsing and orphan signature indicators before rewriting',async()=>{
    const ambiguous=indirectStreamLengthFixture()
    const source=await openDocument(ambiguous,{strict:true,quiet:true})
    try{const items=await (await source.getPage(1)).getTextContent();expect(items.items.map(item=>item.str).join(' ')).toContain('Second')}finally{await source.destroy()}
    for(const bytes of [ambiguous,await explicitSignatureFixture(undefined,true)]){
      const original=bytes.slice()
      const job=startFacingSplit({file:{displayName:'guarded.pdf',bytes},settings})
      await job.completion
      expect(job.state).toBe('failed')
      expect(job.result).toBeUndefined()
      expect(job.error?.message).toMatch(/signature indicator|cannot be safely rewritten/)
      expect(bytes).toEqual(original)
    }
  })
  it('refuses references to a different source spread and emits no output',async()=>{
    const pdf=await PDFDocument.create(),first=pdf.addPage(),second=pdf.addPage()
    second.drawText('PRIVATE_OTHER_SPREAD_SYNTHETIC')
    first.node.set(PDFName.of('SyntheticNestedReference'),pdf.context.obj({Data:second.ref}))
    const bytes=await pdf.save(),original=bytes.slice()
    const job=startFacingSplit({file:{displayName:'guarded.pdf',bytes},settings})
    await job.completion
    expect(job.state).toBe('failed')
    expect(job.result).toBeUndefined()
    expect(bytes).toEqual(original)
  })
  it('rejects interactive and signed-marked inputs and excessive source spreads without a result',async()=>{
    for(const flag of ['form','action','annotated','limit']){
      const pdf=await PDFDocument.create(),page=pdf.addPage()
      if(flag==='form'){const field=pdf.getForm().createTextField('test');field.addToPage(page,{x:20,y:20,width:50,height:20})}
      if(flag==='action')pdf.catalog.set(PDFName.of('OpenAction'),pdf.context.obj({S:'JavaScript',JS:'app.alert("test")'}))
      if(flag==='annotated')page.node.addAnnot(pdf.context.register(pdf.context.obj({Type:'Annot',Subtype:'Square',Rect:[20,20,50,50]})))
      if(flag==='limit')for(let i=0;i<20;i++)pdf.addPage()
      const job=startFacingSplit({file:{displayName:'unsupported.pdf',bytes:await pdf.save()},settings})
      await job.completion
      expect(job.state).toBe('failed')
      expect(job.result).toBeUndefined()
      expect(job.error?.message).toMatch(flag==='limit'?/20 source spreads/:/plain unsigned/)
    }
  })
})
