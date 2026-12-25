import {toolError} from '../registry'
import {safeDownloadName} from '../security/fileNames'

export const TEXT_RULE_LIMITS={pages:300,parts:40,bytes:50*1048576,marker:64,matchesPerPage:100} as const
export interface TextRuleOptions {mode:'split'|'rename';marker:string;continuation:boolean;ordinalNames:boolean}
export const textRuleDefaults=():TextRuleOptions=>({mode:'split',marker:'Invoice:',continuation:false,ordinalNames:false})
export type MatchStatus='match'|'missing'|'ambiguous'|'invalid'|'ocr-needed'
export interface TextRulePage {page:number;status:MatchStatus;matches:string[];assignment?:string}
export interface TextRulePart {start:number;end:number;reference:string;name:string;collision:boolean}
export interface TextRulePlan {mode:TextRuleOptions['mode'];pages:TextRulePage[];parts:TextRulePart[];blocking:string[];ready:boolean}
const bad=(message:string)=>toolError('E-CONFIG-01',message,'fix-field')
export function validateTextRule(options:TextRuleOptions):string{
  if(!['split','rename'].includes(options.mode)||typeof options.continuation!=='boolean'||typeof options.ordinalNames!=='boolean'||typeof options.marker!=='string')throw bad('Choose a supported text rule.')
  const marker=options.marker.normalize('NFC')
  if(!marker.trim()||Array.from(marker).length>TEXT_RULE_LIMITS.marker||/[\p{C}\u2028\u2029]/u.test(marker))throw bad('Enter a nonempty one-line literal marker, up to 64 characters.')
  return marker
}
/** Fixed literal search and a bounded ASCII token; no user regex, arbitrary text capture, or cross-line matching. */
export function matchTextRulePage(page:number,lines:readonly string[],marker:string):TextRulePage{
  const literal=validateTextRule({...textRuleDefaults(),marker})
  if(!lines.some(line=>line.trim()))return {page,status:'ocr-needed',matches:[]}
  const values=new Set<string>();let found=0,invalid=false
  for(const raw of lines)for(const line of raw.normalize('NFC').split(/\r\n|[\r\n\u2028\u2029]/u)){
    let from=0
    for(;;){
      const offset=line.indexOf(literal,from);if(offset<0)break
      if(++found>TEXT_RULE_LIMITS.matchesPerPage)throw toolError('E-INPUT-04','A page exceeded the marker occurrence limit. Use a more specific literal marker.','fix-field')
      from=offset+literal.length
      const token=line.slice(from).trimStart().match(/^\S+/u)?.[0]
      if(!token||!/^[A-Za-z0-9._-]{1,48}$/.test(token)||!/[A-Za-z0-9]/.test(token)){invalid=true;continue}
      values.add(token)
    }
  }
  return {page,status:invalid?'invalid':values.size>1?'ambiguous':values.size===1?'match':'missing',matches:[...values]}
}
export function planTextRule(source:readonly TextRulePage[],options:TextRuleOptions):TextRulePlan{
  validateTextRule(options)
  if(!source.length||source.length>TEXT_RULE_LIMITS.pages||source.some((p,i)=>p.page!==i+1))throw bad('Use one PDF with 1–300 pages in source order.')
  const pages=source.map(p=>({page:p.page,status:p.status,matches:[...p.matches]} as TextRulePage)),blocking:string[]=[],parts:TextRulePart[]=[]
  const add=(start:number,end:number,reference:string)=>parts.push({start,end,reference,name:'',collision:false})
  if(pages.some(p=>p.status==='ocr-needed'))blocking.push('A page has no selectable text. OCR is not provided; use a reliably text-searchable PDF.')
  if(pages.some(p=>p.status==='ambiguous'))blocking.push('At least one page has multiple distinct identifiers after the marker. Choose a narrower rule or correct the source.')
  if(pages.some(p=>p.status==='invalid'))blocking.push('At least one marker occurrence is not followed on the same line by a supported identifier (1–48 letters, digits, dots, underscores or hyphens, including a letter or digit).')
  if(options.mode==='rename'){
    const values=[...new Set(pages.flatMap(p=>p.status==='match'?p.matches:[]))]
    if(values.length!==1)blocking.push('Rename requires exactly one distinct identifier across the whole PDF.')
    if(!blocking.length){const value=values[0];add(1,pages.length,value);parts[0].name=safeDownloadName(value+'-renamed.pdf','application/pdf')}
  }else if(!blocking.length){
    let current:string|undefined,start=1
    for(const page of pages){
      if(page.status==='missing'){
        if(!options.continuation||!current){
          blocking.push(page.page===1?'The first page has no marker match; a split cannot start without an identifier.':'An unmatched page blocks splitting unless you explicitly accept it as a continuation of the previous section.')
          continue
        }
        page.assignment=current;continue
      }
      const value=page.matches[0]
      if(current!==value){
        if(current!==undefined)add(start,page.page-1,current)
        current=value;start=page.page
      }
      page.assignment=value
    }
    if(current!==undefined)add(start,pages.length,current)
    if(blocking.length)parts.length=0
    else if(parts.length<2)blocking.push('The rule produces only one section. Use Rename mode for a single unchanged PDF copy.')
    else if(parts.length>TEXT_RULE_LIMITS.parts)blocking.push('The rule would create more than 40 PDFs. Reduce the input or choose a more specific rule.')
    if(parts.length>TEXT_RULE_LIMITS.parts)parts.length=0
    const bases=parts.map(p=>safeDownloadName(p.reference+'.pdf','application/pdf')),counts=new Map<string,number>()
    for(const base of bases){const key=base.normalize('NFC').toLowerCase();counts.set(key,(counts.get(key)??0)+1)}
    for(let i=0;i<parts.length;i++){
      const part=parts[i],base=bases[i];part.collision=(counts.get(base.normalize('NFC').toLowerCase())??0)>1
      part.name=options.ordinalNames?safeDownloadName(String(i+1).padStart(2,'0')+'-'+base,'application/pdf'):base
    }
    if(parts.some(p=>p.collision)&&!options.ordinalNames)blocking.push('The resulting sanitized names collide (case-insensitive). Explicitly choose ordinal filename prefixes and review the new names.')
    if(new Set(parts.map(p=>p.name.toLowerCase())).size!==parts.length&&options.ordinalNames)blocking.push('The resulting filenames still collide.')
  }
  return {mode:options.mode,pages,parts,blocking:[...new Set(blocking)],ready:blocking.length===0&&parts.length>0}
}
