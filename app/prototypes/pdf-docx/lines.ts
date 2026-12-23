import { DOCX_LIMITS, ReconstructionError, policyText } from './policy'

export interface TextItem { str: string; dir: string; transform: number[]; width: number; height: number }
const layoutError = () => new ReconstructionError('This page is not supported single-column, left-aligned text. Columns, rotated or overlapping text and complex spacing are not reconstructed.')
const boundsError = () => new ReconstructionError('A text run is outside the visible page or has unsupported geometry.')
export function pageLines(items: TextItem[], width: number, height: number): string[] {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width<100 || height<100 || width>DOCX_LIMITS.pagePoints || height>DOCX_LIMITS.pagePoints) throw boundsError()
  if (items.length > DOCX_LIMITS.itemsPerPage) throw new ReconstructionError('This page has too many text runs.')
  const lines: { x:number;y:number;right:number;height:number;text:string }[] = []
  let current: typeof lines[number] | undefined
  let units = 0
  for (const item of items) {
    if (typeof item.str !== 'string') throw layoutError()
    if (item.str === '' || /^[ \u00a0]+$/u.test(item.str)) continue // reader may add spaces between positioned runs
    if (!item.str.trim()) throw layoutError()
    policyText(item.str)
    units += item.str.length
    if (units > DOCX_LIMITS.chars) throw new ReconstructionError('The extracted text exceeds the candidate limits.')
    if (item.dir!=='ltr' || !Array.isArray(item.transform) || item.transform.length!==6 || !item.transform.every(Number.isFinite) ||
        Math.abs(item.transform[1])>0.01 || Math.abs(item.transform[2])>0.01 || item.transform[0]<=0 || item.transform[3]<=0 ||
        !Number.isFinite(item.width)||item.width<=0 || !Number.isFinite(item.height)||item.height<4||item.height>72) throw layoutError()
    const left=item.transform[4],y=item.transform[5]
    if (left<0 || y<item.height*0.25 || left+item.width>width+0.5 || y+item.height*0.8>height+0.5) throw boundsError()
    if(current && Math.abs(y-current.y)<=0.75) {
      const gap=left-current.right
      if(gap>24 || gap<-1.5 || Math.abs(current.height-item.height)>2) throw layoutError()
      current.text+=(gap>1 && !/[ \u00a0]$/u.test(current.text) && !/^[ \u00a0]/u.test(item.str)?' ':'')+item.str
      current.right=left+item.width
    } else {
      if (current && (y>=current.y || current.y-y<0.7*Math.max(current.height,item.height))) throw layoutError()
      if (lines.length && Math.abs(left-lines[0].x)>2) throw layoutError()
      current={x:left,y,right:left+item.width,height:item.height,text:item.str}
      lines.push(current)
      if(lines.length>DOCX_LIMITS.paragraphs) throw new ReconstructionError('This page has too many lines.')
    }
  }
  if(!lines.length) throw new ReconstructionError('A page has no supported selectable text. OCR is not available in this candidate.')
  return lines.map(line=>{
    const value=line.text.trim()
    if (value.length > DOCX_LIMITS.paragraphChars) throw new ReconstructionError('This line exceeds the candidate text limit.')
    return value
  })
}
