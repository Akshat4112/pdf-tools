import {toolError} from '../registry'
export const TOC_LIMITS={pages:25,bytes:20*1048576,headings:20,title:60,order:128} as const
export interface TocOptions {order:string;headings:string}
export interface TocEntry {level:1|2;title:string;sourcePage:number;outputPage:number;rect:[number,number,number,number]}
export interface TocPlan {pageCount:number;order:number[];entries:TocEntry[]}
export const tocDefaults=():TocOptions=>({order:'',headings:''})
const invalid=(message:string)=>toolError('E-CONFIG-01',message,'fix-field')
/** User-specified physical source page permutation and explicit heading rows. No inferred headings or imported destinations. */
export function planToc(pageCount:number,options:TocOptions):TocPlan{
  if(!Number.isInteger(pageCount)||pageCount<1||pageCount>TOC_LIMITS.pages)throw invalid('Use one PDF with 1–25 pages.')
  if(typeof options.order!=='string'||options.order.length>TOC_LIMITS.order||typeof options.headings!=='string'||options.headings.length>1800)throw invalid('Review the bounded heading and page-order fields.')
  const order=options.order.trim()?options.order.split(',').map(p=>{const value=p.trim();return /^[1-9][0-9]?$/.test(value)?Number(value):NaN}):Array.from({length:pageCount},(_,i)=>i+1)
  if(order.length!==pageCount||new Set(order).size!==pageCount||order.some(page=>!Number.isInteger(page)||page<1||page>pageCount))throw invalid('Page order must list every original physical page exactly once, with no gaps or duplicate destinations.')
  const rows=options.headings.trim().split(/\r?\n/u)
  if(!options.headings.trim()||rows.length>TOC_LIMITS.headings)throw invalid('Enter 1–20 explicit heading rows: level | original page | heading.')
  const titles=new Set<string>(),targets=new Set<number>(),entries:TocEntry[]=[];let parent=false
  for(const [index,row] of rows.entries()){
    const fields=row.split('|').map(v=>v.trim());if(fields.length!==3||!['1','2'].includes(fields[0])||!/^[1-9][0-9]?$/.test(fields[1]))throw invalid('Each heading row must be level 1 or 2 | original page number | heading.')
    const level=Number(fields[0]) as 1|2,sourcePage=Number(fields[1]),title=fields[2]
    if(!title||title.length>TOC_LIMITS.title||/[^\x20-\x7e]/u.test(title))throw invalid('Use 1–60 printable ASCII characters per heading; no automatic heading recognition or Unicode substitution.')
    if(sourcePage>pageCount||targets.has(sourcePage)||titles.has(title.toLowerCase()))throw invalid('Use an existing original page and a unique title and destination for each heading.')
    if(level===2&&!parent)throw invalid('A level-2 heading needs a preceding level-1 heading. No other hierarchy or automatic reparenting is supported.')
    if(level===1)parent=true
    titles.add(title.toLowerCase());targets.add(sourcePage)
    const y=710-index*28,x=48+(level-1)*24
    entries.push({level,title,sourcePage,outputPage:order.indexOf(sourcePage)+2,rect:[x,y-5,564,y+14]})
  }
  return {pageCount,order,entries}
}
