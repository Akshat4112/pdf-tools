import { toolError } from '../registry'
import { normalizeOverlayOptions, type OverlayPosition } from './overlayPlan'
import { readableOutputStem, safeDownloadName } from '../security/fileNames'

export const BATES_LIMITS={files:20,pages:300,bytes:50*1048576,pageCharacters:200_000,totalCharacters:2_000_000} as const
export interface BatesOptions {prefix:string;suffix:string;start:number;padding:number;position:OverlayPosition;fontSize:number;margin:number}
export const batesDefaults=():BatesOptions=>({prefix:'BATES-',suffix:'',start:1,padding:6,position:'bottom-right',fontSize:12,margin:18})
export interface BatesEntry {index:number;name:string;pages:number;labels:string[];outputName:string}
const bad=(message:string)=>toolError('E-CONFIG-01',message,'fix-field')
export function batesOverlay(options:BatesOptions){
  if(typeof options.prefix!=='string'||typeof options.suffix!=='string'||!/^[-._A-Za-z0-9]{0,24}$/.test(options.prefix)||!/^[-._A-Za-z0-9]{0,24}$/.test(options.suffix))
    throw bad('Use up to 24 letters, digits, hyphens, dots or underscores in each prefix and suffix.')
  if(!Number.isSafeInteger(options.start)||options.start<1||!Number.isInteger(options.padding)||options.padding<1||options.padding>9)
    throw bad('Choose a positive starting number and padding from 1 to 9 digits.')
  if(!['bottom-left','bottom-center','bottom-right','top-left','top-center','top-right'].includes(options.position)||options.fontSize>48)
    throw bad('Choose a top or bottom position and a font size from 8 to 48 pt.')
  return normalizeOverlayOptions('page-numbers',{startNumber:options.start,position:options.position,fontSize:options.fontSize,margin:options.margin,opacity:1,color:'#171717'})
}
export function planBates(files:readonly {name:string;pages:number}[],options:BatesOptions):BatesEntry[]{
  batesOverlay(options)
  if(files.length<2||files.length>BATES_LIMITS.files)throw bad('Choose 2–20 PDFs in the intended order.')
  let total=0
  for(const file of files){if(!Number.isInteger(file.pages)||file.pages<1)throw bad('Every PDF must contain readable pages.');total+=file.pages}
  if(total>BATES_LIMITS.pages)throw toolError('E-INPUT-04','The batch exceeds 300 total pages.','show-limits')
  if(options.start+total-1>10**options.padding-1)throw bad('The sequence overflows the selected padding. Increase padding or lower the starting number.')
  let next=options.start
  const identities=new Set<string>(),names=new Set<string>()
  return files.map((file,index)=>{
    const labels=Array.from({length:file.pages},()=>{
      const label=options.prefix+String(next++).padStart(options.padding,'0')+options.suffix
      if(identities.has(label))throw bad('The batch contains a duplicate Bates identifier.')
      identities.add(label);return label
    })
    const outputName=safeDownloadName(String(index+1).padStart(2,'0')+'-'+readableOutputStem(file.name,'document',45)+'-bates.pdf','application/pdf')
    if(names.has(outputName.toLowerCase()))throw bad('The output filenames collide.')
    names.add(outputName.toLowerCase())
    return {index,name:file.name,pages:file.pages,labels,outputName}
  })
}
export const searchableText=(s:string)=>s.normalize('NFC').replace(/\s+/gu,'')
export function assertNoBatesCollision(plan:readonly BatesEntry[],texts:readonly string[]){
  // ASCII identifier syntax is intentionally bounded; escape literal regex dots.
  const alternatives=plan.flatMap(entry=>entry.labels).map(label=>label.replace(/\./g,'\\.')).join('|')
  const ids=new RegExp(alternatives,'i')
  if(texts.some(text=>ids.test(searchableText(text))))throw bad('A proposed Bates identifier already occurs in the searchable text of this batch. Change the sequence or prefix.')
}
