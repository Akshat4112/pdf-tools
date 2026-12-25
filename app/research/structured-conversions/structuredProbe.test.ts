import { describe,it,expect,vi,beforeEach,afterEach } from 'vitest'
import { PDFDocument,PDFHexString,PDFName,PDFOperator,PDFOperatorNames,StandardFonts,rgb,endMarkedContent,type PDFRef,type PDFDict } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { mkdirSync,writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { parseMarkdownSubset,renderMarkdownSubset,renderEmailProbe,LIMIT } from './markdownProbe'
import { exportKnownTaggedMarkdown } from './taggedMarkdownProof'
import { openDocument } from '../../src/engines/pdfjs'
import { startPdfToText } from '../../src/tools/pdfToTextFlow'
const encode=(s:string)=>new TextEncoder().encode(s)
const proof=process.env.PDF_STRUCTURED_PROOF_DIR
const offline=()=>vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('Research tests have no network access.'))
let network:ReturnType<typeof offline>
beforeEach(()=>{network=offline()})
afterEach(()=>{try{expect(network.mock.calls.filter(([input])=>/^https?:/i.test(typeof input==='string'?input:input instanceof URL?input.href:input.url))).toEqual([])}finally{network.mockRestore()}})
function artifact(name:string,bytes:Uint8Array){if(proof){mkdirSync(proof,{recursive:true});writeFileSync(resolve(proof,name),bytes)}}
const markdown='# Project status\nOverview of planned work.\n\n## Work items\n| Item | Owner | Status |\n| --- | --- | --- |\n| Draft | Team A | Ready |\n| Review | Team B | Open |\n\n[Reference](https://example.invalid/brief)'

// Known synthetic declarations vs identical visual-only document. These are
// controlled diagnostic fixtures, not a PDF/UA claim or reconstruction engine.
async function fixture(tagged:boolean){
 const d=await PDFDocument.create({updateMetadata:false}),p=d.addPage([360,300]),ctx=d.context,font=await d.embedFont(StandardFonts.Helvetica)
 let root:PDFDict|undefined,rootRef:PDFRef|undefined,documentRef:PDFRef|undefined,tableRef:PDFRef|undefined
 const leaves:PDFRef[]=[],top:PDFRef[]=[],rows:PDFRef[]=[],cells:PDFRef[][]=[]
 if(tagged){
   const structure=ctx.obj({Type:'StructTreeRoot'});root=structure;rootRef=ctx.register(structure)
   documentRef=ctx.register(ctx.obj({Type:'StructElem',S:'Document',P:rootRef,Pg:p.ref}))
   const table=ctx.obj({Type:'StructElem',S:'Table',P:documentRef,Pg:p.ref});tableRef=ctx.register(table)
   for(let r=0;r<2;r++){const row=ctx.obj({Type:'StructElem',S:'TR',P:tableRef,Pg:p.ref});rows.push(ctx.register(row));cells.push([])}
 }
 function draw(text:string,x:number,y:number,size:number,role:string,row?:number){
   if(tagged){
     const parent=row===undefined?documentRef!:rows[row]
     const index=leaves.length,element=ctx.obj({Type:'StructElem',S:role,P:parent,Pg:p.ref,K:index})
     const ref=ctx.register(element);leaves.push(ref)
     if(row===undefined)top.push(ref);else cells[row].push(ref)
     p.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence,[PDFName.of(role),ctx.obj({MCID:index}).toString()]))
   }
   p.drawText(text,{x,y,size,font,color:rgb(.1,.1,.1)})
   if(tagged)p.pushOperators(endMarkedContent())
 }
 draw('Project status',24,260,20,'H1')
 for(let row=0;row<2;row++)for(let col=0;col<2;col++){
   p.drawRectangle({x:24+col*140,y:205-row*27,width:140,height:27,borderWidth:1,borderColor:rgb(.5,.5,.5)})
   draw([['Item','Owner'],['Draft','Team A']][row][col],30+col*140,214-row*27,12,row===0?'TH':'TD',row)
 }
 if(tagged){
   top.push(tableRef!);const table=ctx.lookup(tableRef!) as import('pdf-lib').PDFDict;table.set(PDFName.of('K'),ctx.obj(rows))
   for(let i=0;i<rows.length;i++){const row=ctx.lookup(rows[i]) as import('pdf-lib').PDFDict;row.set(PDFName.of('K'),ctx.obj(cells[i]))}
 }
 draw('Reference',24,135,12,'P')
 const link=ctx.register(ctx.obj({Type:'Annot',Subtype:'Link',Rect:[24,130,100,150],Border:[0,0,0],A:{S:'URI',URI:PDFHexString.fromText('https://example.invalid/brief')}}))
 p.node.addAnnot(link)
 if(tagged){
   const structure=root!;structure.set(PDFName.of('K'),documentRef!);(ctx.lookup(documentRef!) as PDFDict).set(PDFName.of('K'),ctx.obj(top));structure.set(PDFName.of('ParentTree'),ctx.obj({Nums:[0,leaves]}))
   p.node.set(PDFName.of('StructParents'),ctx.obj(0));d.catalog.set(PDFName.of('StructTreeRoot'),rootRef!);d.catalog.set(PDFName.of('MarkInfo'),ctx.obj({Marked:true}))
 }
 return d.save({updateFieldAppearances:false,useObjectStreams:false})
}
async function inspect(bytes:Uint8Array){
 const doc=await openDocument(bytes,{strict:true,quiet:true})
 try{
   const p=await doc.getPage(1) as unknown as PDFPageProxy
   try{
     const tree=await p.getStructTree(),roles:string[]=[]
     function visit(node:unknown){if(!node||typeof node!=='object')return;const n=node as {role?:unknown;children?:unknown[]};if(typeof n.role==='string')roles.push(n.role);for(const child of n.children??[])visit(child)}
     visit(tree)
     const annotations=await p.getAnnotations()
     return {roles,links:annotations.filter(a=>a.subtype==='Link').length}
   }finally{p.cleanup()}
 }finally{await doc.destroy()}
}
describe('Structured conversion research only',()=>{
 it('Markdown visual subset preserves heading, grid cell order and inert link text using bundled font',async()=>{
   const blocks=parseMarkdownSubset(encode(markdown))
   expect(blocks.map(b=>b.kind)).toEqual(['heading','line','heading','table','line'])
   expect(blocks[3]).toMatchObject({cells:[['Item','Owner','Status'],['Draft','Team A','Ready'],['Review','Team B','Open']]})
   expect(blocks[4]).toEqual({kind:'line',text:'Reference (https://example.invalid/brief)'})
   const bytes=encode(markdown),before=bytes.slice(),result=await renderMarkdownSubset(bytes);expect(bytes).toEqual(before);expect(result.verified).toBe(true);artifact('markdown.pdf',result.bytes)
   const d=await PDFDocument.load(result.bytes);expect(d.getPageCount()).toBe(1)
   expect(d.catalog.has(PDFName.of('StructTreeRoot'))).toBe(false)
   expect((await inspect(result.bytes)).links).toBe(0)
 })
 it('refuses unsupported markup, external images, unchecked URLs, encoding and nonfitting layout without outputs',async()=>{
   for(const input of ['# Heading\n![photo](https://example.invalid/img.png)','<img src="https://example.invalid/a">','[x](javascript:alert(1))','[x](http://example.invalid)','- item','**bold**','~~strikethrough~~','$math$','| A | B |\n| --- | --- |\n| X |', '# Unicode 😀','first\n\tindented','A'.repeat(241),'# '+ 'A'.repeat(220),Array(79).fill('one line').join('\n')]){
      await expect(renderMarkdownSubset(encode(input))).rejects.toThrow()
   }
   await expect(renderMarkdownSubset(new Uint8Array([0xff,0xff]))).rejects.toThrow()
   await expect(renderMarkdownSubset(new Uint8Array(LIMIT.bytes+1))).rejects.toThrow()
 })
 it('plain PDF extraction cannot distinguish visual-only from known heading/table declarations, and links remain separate',async()=>{
   const plain=await fixture(false),tagged=await fixture(true);artifact('visual-only.pdf',plain);artifact('tagged-fixture.pdf',tagged)
   const a=await inspect(plain),b=await inspect(tagged)
   expect(a).toEqual({roles:[],links:1})
   expect(b.roles).toEqual(expect.arrayContaining(['H1','Table','TR','TH','TD','P']));expect(b.links).toBe(1)
   const texts:string[]=[]
   for(const bytes of [plain,tagged]){const before=bytes.slice();const job=startPdfToText({file:{displayName:'synthetic.pdf',bytes}});await job.completion;expect(job.error).toBeUndefined();texts.push(job.result!.preview);expect(bytes).toEqual(before)}
   expect(texts[0].replace(/\s+/gu,' ').trim()).toBe(texts[1].replace(/\s+/gu,' ').trim());expect(texts[0]).toContain('Project status');expect(texts[0]).toContain('Team A');expect(texts[0]).not.toContain('https://example.invalid')
   // Only the project-built fixture is eligible; output follows independently
   // observed declared order and actual marked content, never visual guessing.
   const before=tagged.slice(),out=await exportKnownTaggedMarkdown(tagged)
   expect(tagged).toEqual(before)
   expect(new TextDecoder().decode(out)).toBe('# Project status\n\n| Item | Owner |\n| --- | --- |\n| Draft | Team A |\n\n[Reference](https://example.invalid/brief)\n')
   artifact('tagged-output.md',out)
   await expect(exportKnownTaggedMarkdown(plain)).rejects.toThrow('unsupported')
   const changed=tagged.slice();changed[changed.length-1]^=1;await expect(exportKnownTaggedMarkdown(changed)).rejects.toThrow('unsupported')
 })
 it('offline email parser qualifies synthetic plain metadata/body only and refuses HTML, multipart/attachments and duplicate/oversized input',async()=>{
   const all=JSON.parse(execFileSync('python3',['../spike/pt-structured-406/email_probe.py'],{encoding:'utf8'}))
   expect(all.plain).toMatchObject({status:'eligible-synthetic-plain',attachments:0,metadata:{From:'Example Sender <sender@example.invalid>',To:'Example Recipient <recipient@example.invalid>',Date:'Thu, 24 Dec 2026 10:00:00 +0000',Subject:'Synthetic meeting notes'}})
   expect(all.attachment).toEqual({status:'multipart-refused',directAttachmentCount:1})
   expect(all.html).toEqual({status:'unsupported-body-or-attachment'})
   expect(all.alternate).toEqual({status:'multipart-refused',directAttachmentCount:0})
   expect(all.duplicate).toEqual({status:'missing-or-duplicate-metadata'})
   expect(all.oversize).toEqual({status:'limit'})
   for(const key of ['attachment','html','alternate','duplicate','oversize'])expect(()=>renderEmailProbe(all[key])).toThrow()
   expect(JSON.stringify(all.attachment)).not.toContain('SYNTHETIC_ATTACHMENT_ONLY')
   const result=await renderEmailProbe(all.plain);expect(result.verified).toBe(true);artifact('email.pdf',result.bytes)
   expect((await inspect(result.bytes)).links).toBe(0)
 })
 it('explicit fixed inert attachment label representation omits payload and embedded file',async()=>{
   const all=JSON.parse(execFileSync('python3',['../spike/pt-structured-406/email_probe.py'],{encoding:'utf8'}))
   expect(all.selected).toMatchObject({status:'eligible-synthetic-attachment-label',attachments:1,selectedLabel:'note.txt',declaredType:'text/plain',contentIncluded:false})
   expect(all.unselected).toEqual({status:'attachment-label-not-confirmed'})
   expect(()=>renderEmailProbe(all.unselected)).toThrow('no PDF prepared')
   expect(()=>renderEmailProbe({...all.selected,contentIncluded:true})).toThrow('no PDF prepared')
   expect(()=>renderEmailProbe({...all.selected,selectedLabel:'other.txt'})).toThrow('no PDF prepared')
   expect(JSON.stringify(all.selected)).not.toContain('SYNTHETIC_SELECTED_ATTACHMENT_BODY')
   const out=await renderEmailProbe(all.selected);expect(out.verified).toBe(true);artifact('email-selected.pdf',out.bytes);expect((await inspect(out.bytes)).links).toBe(0)
 })
 it('refuses MIME name/filename metadata and raw duplicate, encoded, folded, malformed header/date/address cases before rendering',()=>{
   const all=JSON.parse(execFileSync('python3',['../spike/pt-structured-406/email_probe.py'],{encoding:'utf8'}))
   const refused={
     'mime-name':'unsupported-mime-metadata','mime-name-encoded':'unsupported-mime-metadata','filename':'unsupported-mime-metadata',
     'duplicate-content-type':'duplicate-mime-header','duplicate-cte':'duplicate-mime-header','duplicate-mime':'duplicate-mime-header',
     'encoded-subject':'unsupported-header-syntax','folded-subject':'unsupported-header-syntax','malformed-header':'unsupported-header-syntax',
     'bad-date':'malformed-headers','wrong-weekday':'unsupported-date','unknown-zone':'unsupported-date','bad-address':'malformed-headers',
   }
   for(const [key,status] of Object.entries(refused)){
     expect(all[key]).toEqual({status})
     expect(()=>renderEmailProbe(all[key])).toThrow('no PDF prepared')
   }
 })
})
