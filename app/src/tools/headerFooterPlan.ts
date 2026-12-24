import {toolError} from '../registry'
import {overlayPlacement,unsupportedCharacters,type OverlayPlacement,type OverlayViewport,type OverlayPosition} from './overlayPlan'
import {sanitizeFileName} from '../security/fileNames'
export const HEADER_FOOTER_LIMITS={pages:20,bytes:20*1048576,side:1440,template:100,expanded:120,totalRuns:40000,totalChars:500000} as const
export const HEADER_FOOTER_SLOTS=['top-left','top-center','top-right','bottom-left','bottom-center','bottom-right'] as const
export type HeaderFooterSlot=typeof HEADER_FOOTER_SLOTS[number]
export interface HeaderFooterOptions {templates:Record<HeaderFooterSlot,string>;date:string;fontSize:number;margin:number}
export interface HeaderFooterMark {slot:HeaderFooterSlot;text:string;placement:OverlayPlacement}
export interface HeaderFooterPage {page:number;width:number;height:number;rotation:number;marks:HeaderFooterMark[]}
const bad=(message:string)=>toolError('E-CONFIG-01',message,'fix-field')
export const localDate=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
export const headerFooterDefaults=():HeaderFooterOptions=>({templates:{'top-left':'','top-center':'','top-right':'','bottom-left':'','bottom-center':'{page} / {pages}','bottom-right':''},date:localDate(),fontSize:12,margin:18})
export function validateHeaderFooter(options:HeaderFooterOptions){
 if(!Number.isFinite(options.fontSize)||options.fontSize<8||options.fontSize>32||!Number.isFinite(options.margin)||options.margin<8||options.margin>72)throw bad('Choose an 8–32 pt font and an 8–72 pt inset.')
 if(typeof options.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(options.date))throw bad('Choose a date in YYYY-MM-DD format.')
 const d=new Date(options.date+'T00:00:00Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==options.date)throw bad('Choose a real calendar date.')
 if(!options.templates||Object.keys(options.templates).length!==6||HEADER_FOOTER_SLOTS.some(slot=>typeof options.templates[slot]!=='string'))throw bad('Choose six supported header/footer slots.')
 for(const slot of HEADER_FOOTER_SLOTS){const t=options.templates[slot];if(Array.from(t).length>HEADER_FOOTER_LIMITS.template||/[\p{C}\u2028\u2029]/u.test(t)||/[{}]/.test(t.replace(/\{(?:page|pages|date|filename)\}/g,'')))throw bad('Use one-line templates up to 100 characters and only {page}, {pages}, {date}, {filename} variables.')}
 if(!HEADER_FOOTER_SLOTS.some(slot=>options.templates[slot].trim()))throw bad('Enter at least one header or footer.')
}
export function expandHeaderFooter(template:string,options:HeaderFooterOptions,page:number,pages:number,filename:string){
 const values={page:String(page),pages:String(pages),date:options.date,filename:sanitizeFileName(filename)}
 const text=template.replace(/\{(page|pages|date|filename)\}/g,(_,key:keyof typeof values)=>values[key]).normalize('NFC').trim()
 if(Array.from(text).length>HEADER_FOOTER_LIMITS.expanded||unsupportedCharacters(text).length||/[\p{C}\u2028\u2029]/u.test(text))throw bad('An expanded mark is too long or contains characters outside the bundled font. Shorten it or omit the filename token.')
 return text
}
export function planHeaderFooter(view:OverlayViewport,rotation:number,page:number,pages:number,filename:string,options:HeaderFooterOptions,metrics:{width:(text:string)=>number;ascent:number;descent:number}):HeaderFooterPage{
 validateHeaderFooter(options)
 if(![view.width,view.height].every(v=>Number.isFinite(v)&&v>0&&v<=HEADER_FOOTER_LIMITS.side))throw bad(`Page ${page} is outside the supported size.`)
 const marks:HeaderFooterMark[]=[]
 for(const slot of HEADER_FOOTER_SLOTS){const text=expandHeaderFooter(options.templates[slot],options,page,pages,filename);if(!text)continue
   let placement:OverlayPlacement
   try{placement=overlayPlacement(view,metrics.width(text)+4,metrics.ascent+2,metrics.descent+2,{text,position:slot as OverlayPosition,fontSize:options.fontSize,margin:options.margin,opacity:1,color:'#171717',startNumber:1,replaceUnsupported:false})}
   catch{throw bad(`A header or footer does not fit page ${page}. Shorten the template or reduce font/inset.`)}
   marks.push({slot,text,placement})
 }
 // Layout boxes include 2 pt padding on each side. All slots on every page
 // must fit and remain separated before any drawing occurs.
 for(let i=0;i<marks.length;i++)for(let j=i+1;j<marks.length;j++){
   const a=marks[i].placement,b=marks[j].placement,ax=a.x,ay=a.y-metrics.descent-2,bx=b.x,by=b.y-metrics.descent-2
   if(ax<bx+b.width&&bx<ax+a.width&&ay<by+b.height&&by<ay+a.height)throw bad(`Header/footer positions overlap on page ${page}. Shorten text, reduce the font or change slots.`)
 }
 return {page,width:view.width,height:view.height,rotation,marks:marks.map(mark=>({...mark,placement:{...mark.placement,x:mark.placement.x+2}}))}
}
