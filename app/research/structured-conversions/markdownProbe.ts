/** Local feasibility probe, deliberately NOT a Markdown implementation or registered tool. */
import { PDFDocument, rgb, type PDFFont } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { OVERLAY_FONT_BASE64 } from '../../src/assets/overlayFont'
import { verifyOutput } from '../../src/outputs/verify'
import { openDocument } from '../../src/engines/pdfjs'

export const LIMIT = {bytes:16_384,lines:80,lineChars:240,columns:4,rows:20,outputBytes:256_000}
type Block = {kind:'heading';level:1|2;text:string}|{kind:'line';text:string}|{kind:'table';cells:string[][]}
const refuse=()=>{throw new Error('Unsupported or oversized research subset; no PDF prepared.')}
function printable(s:string):string {
  if(typeof s!=='string'||!s||s.length>LIMIT.lineChars||/[^ -~]/u.test(s))refuse()
  return s
}
function checkedText(s:string):string {
  // Strict printable ASCII profile. No raw HTML, Markdown extensions, escaping,
  // embedded resources, active links, inline markup or control characters.
  if(/[<>`*_!\\\[\]#|~{}$]/u.test(printable(s)))refuse()
  return s
}
function line(s:string){
  // A single, whole-line HTTPS link. Display both label and URL as inert text;
  // no active annotation, HTML interpreter, or network access.
  const link=/^\[([A-Za-z0-9 .,;:+-]{1,60})\]\((https:\/\/[A-Za-z0-9.-]+(?:\/[A-Za-z0-9./?=&%+-]*)?)\)$/.exec(s)
  if(link){const u=new URL(link[2]);if(u.protocol!=='https:'||u.username||u.password||!u.hostname.includes('.'))refuse();return checkedText(link[1]+' ('+link[2]+')')}
  if(/^(?:[-+] |\d+\. |[=-]{3,}$|:{3,})/.test(s)||/^\s/.test(s))refuse()
  return checkedText(s)
}
function cells(s:string){
  if(!s.startsWith('|')||!s.endsWith('|'))refuse()
  const items=s.slice(1,-1).split('|').map(v=>v.trim())
  if(items.length<2||items.length>LIMIT.columns)refuse()
  return items
}
export function parseMarkdownSubset(bytes:Uint8Array):Block[]{
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>LIMIT.bytes)refuse()
  let text:string;try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)}catch{return refuse()}
  const lines=text.replace(/\r\n/g,'\n').split('\n')
  if(lines.length>LIMIT.lines||lines.some(v=>v.length>LIMIT.lineChars||/[^ -~]/u.test(v)))refuse()
  const blocks:Block[]=[]
  for(let i=0;i<lines.length;i++){
    const s=lines[i]
    if(!s)continue
    const heading=/^(#{1,2}) (.+)$/.exec(s)
    if(heading){blocks.push({kind:'heading',level:heading[1].length as 1|2,text:checkedText(heading[2])});continue}
    if(s.startsWith('|')){
      const header=cells(s).map(checkedText),separator=cells(lines[++i]??'')
      if(separator.length!==header.length||!separator.every(v=>/^---+$/.test(v)))refuse()
      const rows=[header]
      while(i+1<lines.length&&lines[i+1].startsWith('|')){
        const row=cells(lines[++i]).map(checkedText)
        if(row.length!==header.length||rows.length>=LIMIT.rows)refuse()
        rows.push(row)
      }
      if(rows.length<2)refuse()
      blocks.push({kind:'table',cells:rows});continue
    }
    blocks.push({kind:'line',text:line(s)})
  }
  if(!blocks.length)refuse()
  return blocks
}

/** Single A4 page and measured text/table cells. Refuse rather than clip, silently
 * truncate or invent page-flow semantics. Existing bundled OFL regular face. */
export async function renderStructuredProbe(blocks:readonly Block[],name:string){
  if(!blocks.length||blocks.length>LIMIT.lines)refuse()
  const doc=await PDFDocument.create({updateMetadata:false})
  doc.registerFontkit(fontkit)
  const font=await doc.embedFont(Uint8Array.from(atob(OVERLAY_FONT_BASE64),c=>c.charCodeAt(0)),{subset:true})
  const page=doc.addPage([595.28,841.89]),M=48,W=595.28-2*M
  let y=841.89-M
  const lines:string[]=[]
  function ensure(value:number){if(y-value<M)refuse()}
  function measured(text:string,size:number,max:number,f:PDFFont=font){if(f.widthOfTextAtSize(text,size)>max)refuse()}
  function writeText(text:string,x:number,baseline:number,size:number){page.drawText(text,{x,y:baseline,size,font,color:rgb(.1,.1,.1)});lines.push(text)}
  for(const block of blocks){
    if(block.kind==='table'){
      if(block.cells.length<2||block.cells.length>LIMIT.rows||block.cells[0].length<2||block.cells[0].length>LIMIT.columns)refuse()
      const n=block.cells[0].length,cw=W/n,rh=24
      ensure(block.cells.length*rh+12)
      for(let r=0;r<block.cells.length;r++){
        const row=block.cells[r];if(row.length!==n)refuse()
        for(let c=0;c<n;c++){
          const text=checkedText(row[c]);measured(text,11,cw-12)
          const x=M+c*cw
          page.drawRectangle({x,y:y-rh,width:cw,height:rh,borderWidth:.7,borderColor:rgb(.4,.4,.4),...(r===0?{color:rgb(.92,.94,.96)}:{})})
          writeText(text,x+6,y-16,11)
        }
        y-=rh
      }
      y-=12
    }else{
      const text=printable(block.text),size=block.kind==='heading'?(block.level===1?20:16):11,pitch=size+8
      ensure(pitch);measured(text,size,W);writeText(text,M,y-size,size);y-=pitch
    }
  }
  const bytes=await doc.save({updateFieldAppearances:false})
  if(bytes.length>LIMIT.outputBytes)refuse()
  const reopened=await openDocument(bytes,{strict:true,quiet:true})
  try{if(reopened.numPages!==1)refuse();const p=await reopened.getPage(1);try{
    // Bounded synthetic copy readback using the existing independent PDF reader.
    const expected=lines.join('').replace(/\s/gu,''),reader=p.streamTextContent().getReader()
    let actual=''
    try{for(;;){const item=await reader.read();if(item.done)break;for(const value of item.value.items){actual+=value.str??'';if(actual.length>LIMIT.bytes*2)refuse()}}}
    finally{reader.releaseLock()}
    if(actual.replace(/\s/gu,'')!==expected)refuse()
  }finally{p.cleanup()}}finally{await reopened.destroy()}
  return verifyOutput({name,mimeType:'application/pdf',bytes,expectedPages:1})
}

export async function renderMarkdownSubset(bytes:Uint8Array){
  return renderStructuredProbe(parseMarkdownSubset(bytes),'markdown-research.pdf')
}

/** Only the local Python synthetic fixture's explicitly eligible metadata/body.
 * This is not a browser MIME parser or a general email conversion endpoint. */
export function renderEmailProbe(input:unknown){
  if(!input||typeof input!=='object')return refuse()
  const msg=input as {status?:unknown;metadata?:Record<string,unknown>;body?:unknown;attachments?:unknown;selectedLabel?:unknown;declaredType?:unknown;contentIncluded?:unknown}
  const plain=msg.status==='eligible-synthetic-plain'&&msg.attachments===0
  const selected=msg.status==='eligible-synthetic-attachment-label'&&msg.attachments===1&&msg.selectedLabel==='note.txt'&&msg.declaredType==='text/plain'&&msg.contentIncluded===false
  if((!plain&&!selected)||!msg.metadata||!Array.isArray(msg.body))return refuse()
  const keys=['From','To','Date','Subject']
  if(Object.keys(msg.metadata).length!==keys.length||keys.some(k=>typeof msg.metadata![k]!=='string')||!msg.body.every(v=>typeof v==='string'))return refuse()
  if(selected&&(JSON.stringify(keys.map(k=>msg.metadata![k]))!==JSON.stringify(['Example Sender <sender@example.invalid>','Example Recipient <recipient@example.invalid>','Thu, 24 Dec 2026 10:00:00 +0000','Synthetic meeting notes'])||JSON.stringify(msg.body)!==JSON.stringify(['The local message body.','Reference https://example.invalid/meeting'])))return refuse()
  const blocks:Block[]=[{kind:'heading',level:1,text:'Email research copy'},
    ...keys.map(k=>({kind:'line' as const,text:printable(k+': '+msg.metadata![k])})),
    {kind:'line',text:plain?'Attachments: 0 (plain fixture only)':'Attachments: 1 (explicit label only)'},
    ...(selected?[{kind:'line' as const,text:'Selected attachment: note.txt (declared text/plain)'},{kind:'line' as const,text:'Attachment content omitted; no file embedded.'}]:[]),{kind:'heading',level:2,text:'Message body'},
    ...msg.body.map(v=>({kind:'line' as const,text:printable(v)}))]
  return renderStructuredProbe(blocks,'email-research.pdf')
}
