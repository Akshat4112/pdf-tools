import {PDFDocument,PDFHexString,PDFName,PDFString,type PDFRef,type PDFObject,type PDFDict} from 'pdf-lib'
const n=PDFName.of
export async function makeAccessibilityFixture(kind:'tagged'|'cycle'|'invalid-lang'|'xfa'|'unflagged-signature'='tagged'){
 const p=await PDFDocument.create();const page=p.addPage([200,250]);page.drawText('PRIVATE_BODY_TEXT');const ctx=p.context
 const root=ctx.obj({Type:'StructTreeRoot'}),rr=ctx.register(root)
 const f=ctx.obj({Type:'StructElem',S:'CustomFigure',P:rr,Pg:page.ref,K:0,Alt:PDFString.of('PRIVATE_ALT_TEXT')}),fref=ctx.register(f)
 const missing=ctx.register(ctx.obj({Type:'StructElem',S:'Figure',P:rr,Pg:page.ref,K:1}));const empty=ctx.register(ctx.obj({Type:'StructElem',S:'Formula',P:rr,Pg:page.ref,K:1,Alt:PDFString.of(' ')}))
 root.set(n('K'),ctx.obj([fref,missing,empty]));root.set(n('RoleMap'),ctx.obj({CustomFigure:'Figure'}));root.set(n('ParentTree'),ctx.obj({Nums:[0,[fref,missing]]}));page.node.set(n('StructParents'),ctx.obj(0));p.catalog.set(n('StructTreeRoot'),rr);p.catalog.set(n('MarkInfo'),ctx.obj({Marked:true,Suspects:false}));p.catalog.set(n('Lang'),PDFString.of(kind==='invalid-lang'?'PRIVATE invalid language!':'en-US'))
 const first=ctx.register(ctx.obj({FT:'Tx',T:PDFString.of('PRIVATE_FIELD_NAME'),TU:PDFString.of('PRIVATE_FIELD_LABEL'),V:PDFString.of('PRIVATE_FIELD_VALUE')}));const second=ctx.register(ctx.obj({FT:'Tx',T:PDFString.of('PRIVATE_FIELD_2')}));const third=ctx.register(ctx.obj({FT:'Ch',T:PDFString.of('PRIVATE_FIELD_3'),TU:PDFString.of(' ')}));p.catalog.set(n('AcroForm'),ctx.obj({Fields:[first,second,third],...(kind==='xfa'?{XFA:PDFString.of('PRIVATE_XFA')}: {})}));
 if(kind==='cycle')f.set(n('K'),ctx.obj([fref]));if(kind==='unflagged-signature')ctx.register(ctx.obj({Type:'Sig',ByteRange:[0,1,2,3],Contents:PDFHexString.of('3000')}));return p.save({updateFieldAppearances:false,useObjectStreams:false})
}

/** Fixed tagged synthetic fixture. Marked-content stream order is [0,1],
 * structure declaration order [1,0]; this demonstrates why parser agreement
 * is not a semantic/visual reading-order verdict. */
export async function makeDeclaredOrderFixture(kind:'matching'|'differing'|'unsupported'|'inherited-annotation'|'limit'='matching'){
 const lib=await import('pdf-lib'),pdf=await lib.PDFDocument.create({updateMetadata:false}),ctx=pdf.context,font=await pdf.embedFont(lib.StandardFonts.Helvetica)
 const root=ctx.obj({Type:'StructTreeRoot'}),rr=ctx.register(root),kids:PDFRef[]=[],nums:PDFObject[]=[]
 const count=kind==='limit'?33:kind==='differing'?2:1
 for(let index=0;index<count;index++){
  const page=pdf.addPage([210,250]);page.node.set(n('StructParents'),ctx.obj(index))
  const elems:PDFRef[]=[]
  for(let id=0;id<2;id++){
   page.pushOperators(lib.PDFOperator.of(lib.PDFOperatorNames.BeginMarkedContentSequence,[n('P'),`<< /MCID ${id} >>`]))
   page.drawText(`PRIVATE_ORDER_${index}_${id}`,{font,x:12,y:220-id*38,size:10});page.pushOperators(lib.endMarkedContent())
   elems.push(ctx.register(ctx.obj({Type:'StructElem',S:'P',P:rr,Pg:page.ref,K:id,Alt:PDFString.of('PRIVATE_DECLARED_ALT')})))
  }
  kids.push(elems[1],elems[0]);nums.push(ctx.obj(index),ctx.obj(kind==='differing'&&index===1?[elems[0],null]:elems))
 }
 if(kind!=='limit')pdf.addPage([210,250]).drawText('PRIVATE_UNTAGGED_BODY',{font,x:12,y:220,size:10})
 if(kind==='inherited-annotation'){const parent=pdf.catalog.lookup(n('Pages')) as PDFDict;parent.set(n('Annots'),ctx.obj([{Type:'Annot',Subtype:'Text',Rect:[0,0,10,10]}]))}
 root.set(n('K'),ctx.obj(kids));root.set(n('ParentTree'),ctx.obj({Nums:nums}));root.set(n('ParentTreeNextKey'),ctx.obj(count));if(kind==='unsupported')root.set(n('RoleMap'),ctx.obj({PrivateRole:'P'}));pdf.catalog.set(n('StructTreeRoot'),rr);pdf.catalog.set(n('MarkInfo'),ctx.obj({Marked:true}));pdf.catalog.set(n('Lang'),PDFString.of('en-US'))
 return pdf.save({updateFieldAppearances:false,useObjectStreams:false})
}
