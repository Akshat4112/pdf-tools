import {PDFDocument,PDFHexString,PDFName,PDFString} from 'pdf-lib'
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
