/** Fixed synthetic-only structural proof. No app entry, arbitrary input
 * workflow, text inference, remote fetch, or general tagged-PDF claim. */
import {createHash} from 'node:crypto'
import { PDFArray,PDFDict,PDFDocument,PDFHexString,PDFString,PDFName,PDFNumber } from 'pdf-lib'
import {openDocument} from '../../src/engines/pdfjs'
import type {PDFPageProxy} from 'pdfjs-dist/legacy/build/pdf.mjs'
const refuse=()=>{throw new Error('unsupported synthetic declared structure; no Markdown output')}
const text=(s:unknown):string=>{if(typeof s!=='string'||!s.length||s.length>80||! /^[A-Za-z0-9 .-]+$/.test(s)||s.trim()!==s)return refuse();return s}
type Node={role?:unknown;type?:unknown;id?:unknown;children?:unknown}
function role(value:unknown,wanted:string,count:number):unknown[]{const n=value as Node;if(!n||typeof n!=='object'||n.role!==wanted||!Array.isArray(n.children)||n.children.length!==count)return refuse();return n.children}
function leaf(node:unknown,wanted:string){const [raw]=role(node,wanted,1),v=raw as Node;if(!v||v.type!=='content'||typeof v.id!=='string'||v.id.length>64)return refuse();return v.id}
interface Marked {text:string; x:number; y:number; width:number; height:number}
/** Caller is only the fixed fixture test; not a general document admission API. */
export async function exportKnownTaggedMarkdown(bytes:Uint8Array):Promise<Uint8Array>{
 // Reject every byte variant before invoking either parser. The existing
 // locked project-generated fixture has a repeatable exact digest.
 if(bytes.length!==2619||createHash('sha256').update(bytes).digest('hex')!=='58d988396867fcc7e53c327ab492189a4a9b2c595dfa2bec8ef33cee0d2c9685')return refuse()
 const doc=await openDocument(bytes,{strict:true,quiet:true,maxBytes:16_384,maxPages:1})
 try{
  if(doc.numPages!==1)return refuse()
  const page=await doc.getPage(1) as unknown as PDFPageProxy
  try{
   const tree=await page.getStructTree(),[document]=role(tree,'Root',1),[heading,table,paragraph]=role(document,'Document',3),[head,body]=role(table,'Table',2)
   const ids=[leaf(heading,'H1'),...role(head,'TR',2).map(v=>leaf(v,'TH')),...role(body,'TR',2).map(v=>leaf(v,'TD')),leaf(paragraph,'P')]
   if(new Set(ids).size!==ids.length)return refuse()
   let active:string|null=null,visits=0;const actual=new Map<string,Marked>()
   const reader=page.streamTextContent({includeMarkedContent:true,disableNormalization:true}).getReader()
   try{
    for(;;){const result=await reader.read();if(result.done)break
     for(const raw of result.value.items){if(++visits>64)return refuse();const v=raw as {type?:string;id?:string;str?:string;transform?:number[];width?:number;height?:number}
      if(v.type==='beginMarkedContentProps'){if(active||!v.id||!ids.includes(v.id)||actual.has(v.id))return refuse();active=v.id}
      else if(v.type==='endMarkedContent'){if(!active||!actual.has(active))return refuse();active=null}
      else if(v.type!==undefined)return refuse()
      else if(v.str?.trim()){if(!active||actual.has(active)||!v.transform||v.transform.length!==6||!Number.isFinite(v.width)||!Number.isFinite(v.height))return refuse();const x=v.transform[4],y=v.transform[5];if(!Number.isFinite(x)||!Number.isFinite(y))return refuse();actual.set(active,{text:text(v.str.trim()),x,y,width:v.width!,height:v.height!})}
     }
    }
   }finally{reader.releaseLock()}
   if(active||actual.size!==ids.length)return refuse()
   const annotations=await page.getAnnotations();if(annotations.length!==1)return refuse();const link=annotations[0],linked=actual.get(ids[5])!
   // The app's reader does not expose a usable active URL here. Read only
   // the known fixture's raw annotation declaration as inert metadata; no
   // link service, action invocation or network request is involved.
   const source=await PDFDocument.load(bytes,{updateMetadata:false,ignoreEncryption:false,throwOnInvalidObject:true}),n=PDFName.of
   const list=source.getPage(0).node.lookup(n('Annots'));if(!(list instanceof PDFArray)||list.size()!==1||link.subtype!=='Link')return refuse()
   const annot=list.lookup(0);if(!(annot instanceof PDFDict)||annot.lookup(n('Subtype'))!==n('Link'))return refuse()
   const action=annot.lookup(n('A')),rect=annot.lookup(n('Rect'));if(!(action instanceof PDFDict)||action.keys().length!==2||action.lookup(n('S'))!==n('URI')||!(rect instanceof PDFArray)||rect.size()!==4)return refuse()
   const uri=action.lookup(n('URI'));if(!(uri instanceof PDFHexString||uri instanceof PDFString))return refuse()
   const url=uri.decodeText();if(!/^https:\/\/example\.invalid\/[A-Za-z0-9-]+$/.test(url))return refuse()
   const positions=Array.from({length:4},(_,i)=>{const v=rect.lookup(i);if(!(v instanceof PDFNumber))return refuse();return v.asNumber()})
   const [x0,y0,x1,y1]=positions;if(!(x0<=linked.x&&linked.x+linked.width<=x1&&y0<=linked.y&&linked.y+linked.height<=y1))return refuse()
   const [h,a,b,c,d,p]=ids.map(id=>actual.get(id)!.text)
   return new TextEncoder().encode(`# ${h}\n\n| ${a} | ${b} |\n| --- | --- |\n| ${c} | ${d} |\n\n[${p}](${url})\n`)
  }finally{page.cleanup()}
 }finally{await doc.destroy()}
}
