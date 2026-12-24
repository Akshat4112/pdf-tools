/** Fixed project-owned synthetic sources, generated locally. No upload picker,
 * arbitrary input path or API for personal PDFs is exposed by this harness. */
import {PDFDocument,StandardFonts} from 'pdf-lib'
import {png} from '../../src/__tests__/imageFixtures'
export const FIXTURES=Object.freeze({
 reader:'Reflow sample (three pages, one blank)',a:'Search sample A (two pages, one blank)',b:'Search sample B (two pages)',
 many:'Repeated matches and long line',none:'No matching text',scan:'Image-only synthetic control (no text layer)',
 unreadable:'Unreadable synthetic file',overPages:'Seven-page limit control',large:'Long selectable-text stream control',
} as const)
export type FixtureId=keyof typeof FIXTURES
const owned=new WeakSet<File>()
export const isOwnedSynthetic=(file:File)=>owned.has(file)
export function fixtureId(value:string):value is FixtureId{return Object.hasOwn(FIXTURES,value)}
export async function makeFixture(id:FixtureId):Promise<File>{
 if(!fixtureId(id))throw new Error('Choose a project-owned synthetic fixture.')
 let bytes:Uint8Array
 if(id==='unreadable')bytes=new Uint8Array([0,1,2])
 else{
  const d=await PDFDocument.create({updateMetadata:false}),font=await d.embedFont(StandardFonts.Helvetica)
  const lines:Record<Exclude<FixtureId,'unreadable'>,string[]>={reader:['First page','','Second text'],a:['INVOICE one needle xx needle',''],b:['Needle only','second needle'],many:['a'.repeat(40)+' needle '.repeat(8)+'z'.repeat(40)],none:['No matching information'],scan:[''],overPages:Array.from({length:7},()=> 'ordinary page'),large:['Large local stream']}
  for(const line of lines[id]){const p=d.addPage([id==='many'?1400:600,800]);if(line)p.drawText(line,{font,x:24,y:750,size:12});if(id==='scan')p.drawImage(await d.embedPng(png()),{x:40,y:40,width:300,height:150});if(id==='large')for(let i=0;i<2400;i++)p.drawText('Local synthetic selectable stream '+i,{font,x:24,y:20+(i%45)*16,size:8})}
  bytes=await d.save()
 }
 const file=new File([new Uint8Array(bytes)],`synthetic-${id}.pdf`,{type:'application/pdf'});owned.add(file);return file
}
