import {toolError} from '../registry'

export const POSTER_STOCK={a4:[210*72/25.4,297*72/25.4],letter:[612,792]} as const
export const POSTER_LIMITS={tiles:64,pagePoints:14_400,bytes:50*1048576} as const
export type PosterPaper=keyof typeof POSTER_STOCK
export interface PosterGeometry {box:[number,number,number,number];rotation:number;width:number;height:number}
export interface PosterOptions {paper:PosterPaper;landscape:boolean;scalePercent:number;margin:number;overlap:number;marks:boolean}
export const posterDefaults=():PosterOptions=>({paper:'letter',landscape:false,scalePercent:100,margin:24,overlap:24,marks:true})
export type Mark={x1:number;y1:number;x2:number;y2:number;kind:'cut'|'registration'}
export interface PosterTile {index:number;row:number;column:number;x:number;y:number;width:number;height:number;marks:Mark[]}
export interface PosterPlan {paperWidth:number;paperHeight:number;width:number;height:number;capacityWidth:number;capacityHeight:number;rows:number;columns:number;scale:number;margin:number;overlap:number;tiles:PosterTile[]}
const bad=(message:string)=>toolError('E-CONFIG-01',message,'fix-field')
/** Physical displayed points, in upper-left orientation, independent of PDF rotation. */
export function posterGeometry(box:[number,number,number,number],rotation:number,userUnit:number):PosterGeometry{
  const [l,b,r,t]=box,w=r-l,h=t-b
  if(userUnit!==1||![0,90,180,270].includes(rotation)||![...box,w,h].every(Number.isFinite)||w<=0||h<=0||w>POSTER_LIMITS.pagePoints||h>POSTER_LIMITS.pagePoints)
    throw bad('Choose a page with ordinary physical units and valid rectangular bounds.')
  return {box:[...box],rotation,width:rotation%180?h:w,height:rotation%180?w:h}
}
export function posterUpright({box:[l,b,r,t],rotation}:PosterGeometry):[number,number,number,number,number,number]{
  switch(rotation){case 90:return [0,-1,1,0,-b,r];case 180:return [-1,0,0,-1,r,t];case 270:return [0,1,-1,0,t,-l];default:return [1,0,0,1,-l,-b]}
}
/** Guides in the surrounding blank margins; no guide covers source marks. Coordinates top-left on sheet. */
function tileMarks(w:number,h:number,m:number,o:number,row:number,col:number,rows:number,cols:number):Mark[]{
  const result:Mark[]=[]
  const v=(x:number,kind:Mark['kind'])=>{
    const length=kind==='cut'?10:6
    result.push({x1:x,y1:m-2-length,x2:x,y2:m-2,kind},{x1:x,y1:m+h+2,x2:x,y2:m+h+2+length,kind})
  }
  const hline=(y:number,kind:Mark['kind'])=>{
    const length=kind==='cut'?10:6
    result.push({x1:m-2-length,y1:y,x2:m-2,y2:y,kind},{x1:m+w+2,y1:y,x2:m+w+2+length,y2:y,kind})
  }
  v(m,'registration');v(m+w,'registration');hline(m,'registration');hline(m+h,'registration')
  if(o>0){if(col>0)v(m+o,'cut');if(col+1<cols)v(m+w-o,'registration');if(row>0)hline(m+o,'cut');if(row+1<rows)hline(m+h-o,'registration')}
  return result
}
export function planPoster(source:PosterGeometry,options:PosterOptions):PosterPlan{
  const stock=Object.hasOwn(POSTER_STOCK,options.paper)?POSTER_STOCK[options.paper]:undefined
  if(!stock||typeof options.landscape!=='boolean'||typeof options.marks!=='boolean'||!Number.isFinite(options.scalePercent)||options.scalePercent<25||options.scalePercent>400||!Number.isFinite(options.margin)||options.margin<18||options.margin>72||!Number.isFinite(options.overlap)||options.overlap<0||options.overlap>144)
    throw bad('Choose a supported paper size, 25–400% scale, 18–72 pt margin and 0–144 pt overlap.')
  const [paperWidth,paperHeight]=options.landscape?[stock[1],stock[0]]:stock
  const {margin,overlap}=options,scale=options.scalePercent/100,capacityWidth=paperWidth-2*margin,capacityHeight=paperHeight-2*margin
  if(overlap>=Math.min(capacityWidth,capacityHeight))throw bad('Overlap must be smaller than the printable tile area.')
  const width=source.width*scale,height=source.height*scale
  if(![width,height].every(x=>Number.isFinite(x)&&x>0))throw bad('Invalid scaled page size.')
  const strideX=capacityWidth-overlap,strideY=capacityHeight-overlap
  const count=(size:number,capacity:number,stride:number)=>1+Math.max(0,Math.ceil((size-capacity-1e-8)/stride))
  const columns=count(width,capacityWidth,strideX),rows=count(height,capacityHeight,strideY)
  if(rows*columns>POSTER_LIMITS.tiles)throw toolError('E-INPUT-04','The poster would require more than 64 sheets. Reduce scale or overlap.','show-limits')
  const tiles:PosterTile[]=[]
  for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
    const x=column*strideX,y=row*strideY,w=Math.min(capacityWidth,width-x),h=Math.min(capacityHeight,height-y)
    tiles.push({index:tiles.length+1,row,column,x,y,width:w,height:h,marks:options.marks?tileMarks(w,h,margin,overlap,row,column,rows,columns):[]})
  }
  return {paperWidth,paperHeight,width,height,capacityWidth,capacityHeight,rows,columns,scale,margin,overlap,tiles}
}
