import type { CropMargins } from './cropPlan'

export const LIMITS={files:4,bytes:8*1024*1024,pagesPerFile:4,pages:12,outputBytes:12*1024*1024,presetBytes:1024,points:1440} as const
export type Step={kind:'crop';margins:CropMargins}|{kind:'preserve-compress'}
export type Recipe={version:1;steps:Step[]}
export type Input={bytes:Uint8Array}
export type Phase='pending'|'processing'|'review'|'done'|'failed'|'rejected'|'cancelled'
export type Status={slot:number;phase:Phase;step?:number;reason?:'unsupported-or-unreadable'|'operation-refused'|'review-unavailable'|'size-or-page-limit'}
export type Review={slot:number;step:number;kind:Step['kind'];bytes:Uint8Array;inputBytes:number;outputBytes:number;previousKept:boolean;pages:number}
const bad=()=>new Error('Unsupported preset. Use only bounded crop margins and content-preserving compression.')
const exact=(x:unknown,keys:readonly string[]):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k))
export function parseRecipe(text:string):Recipe{
 if(new TextEncoder().encode(text).length>LIMITS.presetBytes)throw bad()
 let value:unknown;try{value=JSON.parse(text)}catch{throw bad()}
 if(!exact(value,['version','steps'])||value.version!==1||!Array.isArray(value.steps)||!value.steps.length||value.steps.length>2)throw bad()
 const steps:Step[]=[],seen=new Set<string>()
 for(const step of value.steps){
  if(exact(step,['kind'])&&step.kind==='preserve-compress'){if(seen.has(step.kind))throw bad();seen.add(step.kind);steps.push({kind:step.kind});continue}
  if(!exact(step,['kind','margins'])||step.kind!=='crop'||seen.has(step.kind)||!exact(step.margins,['top','right','bottom','left']))throw bad()
  const {top,right,bottom,left}=step.margins,values=[top,right,bottom,left]
  if(values.some(v=>typeof v!=='number'||!Number.isInteger(v)||v<0||v>72)||values.every(v=>v===0))throw bad()
  seen.add(step.kind);steps.push({kind:'crop',margins:{top:top as number,right:right as number,bottom:bottom as number,left:left as number}})
 }
 return {version:1,steps}
}
export const defaultRecipe=():Recipe=>({version:1,steps:[{kind:'crop',margins:{top:8,right:12,bottom:8,left:12}},{kind:'preserve-compress'}]})
export const presetText=(value:Recipe)=>JSON.stringify(parseRecipe(JSON.stringify(value)),null,2)+'\n'
