import {describe,it,expect,vi} from 'vitest'
import {PDFDocument,PDFName,PDFNumber} from 'pdf-lib'
import {planPoster,posterGeometry,posterDefaults,posterUpright} from '../tools/posterTilePlan'
import {startPoster,inspectPosterSource} from '../tools/posterTileFlow'
import * as pageCopyGuard from '../engines/pageCopyGuard'
import {toolError} from '../registry'
import {makePosterFixture} from './posterFixtures'
import {explicitSignatureFixture,indirectStreamLengthFixture} from './rewriteSafetyFixtures'

const geometry=posterGeometry([20,30,720,1000],90,1)
describe('bounded poster tiling',()=>{
  it('uses physical cropped upright geometry and fixed overlap across row-major partial edge tiles',()=>{
    expect(geometry.width).toBe(970);expect(geometry.height).toBe(700);expect(posterUpright(geometry)).toEqual([0,-1,1,0,-30,720])
    const plan=planPoster(geometry,{...posterDefaults(),scalePercent:125})
    expect([plan.width,plan.height,plan.rows,plan.columns,plan.paperWidth,plan.paperHeight]).toEqual([1212.5,875,2,3,612,792])
    expect(plan.tiles.map(t=>[t.x,t.y,t.width,t.height])).toEqual([[0,0,564,744],[540,0,564,744],[1080,0,132.5,744],[0,720,564,155],[540,720,564,155],[1080,720,132.5,155]])
    for(const tile of plan.tiles){
      expect(tile.marks.length).toBe(8+2*(Number(tile.row>0)+Number(tile.row+1<plan.rows)+Number(tile.column>0)+Number(tile.column+1<plan.columns)))
      for(const mark of tile.marks){
        for(const [x,y] of [[mark.x1,mark.y1],[mark.x2,mark.y2]]){
          expect(x).toBeGreaterThanOrEqual(0);expect(y).toBeGreaterThanOrEqual(0);expect(x).toBeLessThanOrEqual(plan.paperWidth);expect(y).toBeLessThanOrEqual(plan.paperHeight)
          expect(x<plan.margin||x>plan.margin+tile.width||y<plan.margin||y>plan.margin+tile.height).toBe(true)
        }
      }
    }
    expect(plan.tiles[1].marks.some(mark=>mark.kind==='cut'&&mark.x1===48&&mark.x2===48)).toBe(true)
    const landscape=planPoster(geometry,{...posterDefaults(),paper:'a4',landscape:true,overlap:0,marks:false})
    expect([landscape.rows,landscape.columns]).toEqual([2,2]);expect(landscape.tiles.every(t=>!t.marks.length)).toBe(true)
    expect(()=>planPoster(posterGeometry([0,0,14000,14000],0,1),{...posterDefaults(),scalePercent:400})).toThrow()
    expect(()=>posterGeometry([0,0,900,900],0,2)).toThrow()
  })
  it('tiles the selected visible page as six upright Letter sheets; original bytes unchanged',async()=>{
    const bytes=await makePosterFixture(),original=bytes.slice(),file={displayName:'oversized.pdf',bytes}
    const pages=await inspectPosterSource(file,new AbortController().signal);expect(pages).toHaveLength(2);expect(pages[1]).toEqual(geometry)
    const job=startPoster({file,page:2,options:{...posterDefaults(),scalePercent:125}});await job.completion
    expect(job.error).toBeUndefined();expect(job.result?.output.name).toBe('oversized-poster.pdf')
    const result=await PDFDocument.load(job.result!.output.bytes)
    expect(result.getPages().map(p=>[p.getWidth(),p.getHeight(),p.getRotation().angle])).toEqual(Array.from({length:6},()=>[612,792,0]))
    expect(bytes).toEqual(original)
  })
  it('runs the shared copy graph guard for the selected page before embedding and offers no result on refusal',async()=>{
    const bytes=await makePosterFixture(),before=bytes.slice()
    const guard=vi.spyOn(pageCopyGuard,'assertPageCopyGraph').mockImplementationOnce(()=>{throw toolError('E-INPUT-03',pageCopyGuard.PAGE_COPY_GUARD_MESSAGE,'retry-file')})
    try{
      const job=startPoster({file:{displayName:'source.pdf',bytes},page:2,options:posterDefaults()});await job.completion
      expect(guard).toHaveBeenCalledTimes(1);expect(guard.mock.calls[0][1]).toEqual([1])
      expect(job.state).toBe('failed');expect(job.error?.message).toBe(pageCopyGuard.PAGE_COPY_GUARD_MESSAGE);expect(job.result).toBeUndefined();expect(bytes).toEqual(before)
    }finally{guard.mockRestore()}
  })
  it('refuses signatures, ambiguous streams, nonstandard units, invalid page selection and excessive sheets; cancellation exposes no output',async()=>{
    const invalid=await PDFDocument.create(),p=invalid.addPage([1000,1000]);p.node.set(PDFName.of('UserUnit'),PDFNumber.of(2))
    for(const bytes of [await explicitSignatureFixture(undefined,true),indirectStreamLengthFixture(),await invalid.save()]){
      const job=startPoster({file:{displayName:'guard.pdf',bytes},page:1,options:posterDefaults()});await job.completion;expect(job.state).toBe('failed');expect(job.result).toBeUndefined()
    }
    const bytes=await makePosterFixture()
    const invalidPage=startPoster({file:{displayName:'source.pdf',bytes},page:3,options:posterDefaults()});await invalidPage.completion;expect(invalidPage.state).toBe('failed');expect(invalidPage.result).toBeUndefined()
    const cancelled=startPoster({file:{displayName:'source.pdf',bytes},page:2,options:posterDefaults()});cancelled.cancel();await cancelled.completion;expect(cancelled.state).toBe('cancelled');expect(cancelled.result).toBeUndefined()
  })
})
