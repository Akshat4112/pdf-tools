/** Fixed project-owned synthetic sources, generated locally. The gated picker
 * accepts only an exact byte-identical copy of a known fixture. */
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

/** Select from disk only copies of our generated fixtures. Check names, sizes
 * and distinct IDs before reading candidate bytes; hash locally before admitting
 * any File. Nothing unknown is passed to the PDF parser. */
export async function admitSelectedFixtures(files:readonly File[],signal:AbortSignal):Promise<FixtureId[]>{
 const refused=()=>new Error('Choose only exact project-owned synthetic fixture files.')
 const owner=new AbortController(),abort=()=>owner.abort()
 signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()
 const timer=setTimeout(abort,10_000),check=()=>{if(owner.signal.aborted)throw refused()}
 const bounded=async<T>(pending:Promise<T>):Promise<T>=>{
  let reject:()=>void=()=>{};const stop=new Promise<never>((_,r)=>{reject=()=>r(refused())})
  owner.signal.addEventListener('abort',reject,{once:true});if(owner.signal.aborted)reject()
  try{return await Promise.race([pending,stop])}finally{owner.signal.removeEventListener('abort',reject)}
 }
 try{
  check()
  if(files.length<2||files.length>4||files.reduce((n,f)=>n+f.size,0)>8*1024*1024)throw refused()
  const ids=files.map(f=>Object.keys(FIXTURES).find(id=>f.name===`synthetic-${id}.pdf`))
  if(ids.some(id=>!id||!fixtureId(id))||new Set(ids).size!==ids.length)throw refused()
  const typed=ids as FixtureId[],expected:File[]=[]
  for(const id of typed){check();expected.push(await bounded(makeFixture(id)))}
  if(files.some((f,i)=>f.size!==expected[i].size))throw refused()
  for(const [i,f] of files.entries()){
   check()
   const canonical=await bounded(expected[i].arrayBuffer());check()
   const candidate=await bounded(f.arrayBuffer());check()
   const [a,b]=await bounded(Promise.all([crypto.subtle.digest('SHA-256',canonical),crypto.subtle.digest('SHA-256',candidate)]));check()
   const aa=new Uint8Array(a),bb=new Uint8Array(b)
   if(!aa.every((v,j)=>v===bb[j]))throw refused()
  }
  check();for(const f of files)owned.add(f)
  return typed
 }finally{clearTimeout(timer);signal.removeEventListener('abort',abort);owner.abort()}
}
