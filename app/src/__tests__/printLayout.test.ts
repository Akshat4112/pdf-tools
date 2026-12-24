import { describe, expect, it, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import * as pageCopyGuard from '../engines/pageCopyGuard'
import { startPrintLayout, inspectPrintSource } from '../tools/printLayoutFlow'
import { explicitSignatureFixture,indirectStreamLengthFixture } from './rewriteSafetyFixtures'
import { openDocument } from '../engines/pdfjs'
import { planPrintSheets, uprightMatrix, type PrintOptions, type PrintPage } from '../tools/printLayoutPlan'

const options: PrintOptions = {paper:'letter', perSheet:4, landscape:true, margin:30}
const page = (rotation = 0): PrintPage => ({box:[-20, 10, 180, 310], rotation})

describe('print sheet imposition geometry', () => {
  it('fills sheets in row-major order and leaves the remaining slots on the last sheet empty', () => {
    const plan = planPrintSheets([page(),page(90),page(180),page(270),page()], options)
    expect([plan.width, plan.height]).toEqual([792,612])
    const [first, last] = plan.sheets
    expect(first.map(item => item.page)).toEqual([1,2,3,4])
    expect(last).toEqual([{...first[0],page:5}])
    for (const [i, slot] of first.entries()) {
      expect(slot.x >= (i % 2 ? 402 : 30)).toBe(true)
      expect(slot.x + slot.width <= (i % 2 ? 762 : 390)).toBe(true)
      expect(slot.y >= (i < 2 ? 312 : 30)).toBe(true)
      expect(slot.y + slot.height <= (i < 2 ? 582 : 300)).toBe(true)
      expect(slot.width / slot.height).toBeCloseTo(i % 2 ? 1.5 : 2 / 3)
    }
  })
  it('maps all rotated offset crop boxes to the exact origin-aligned corners', () => {
    for (const rotation of [0,90,180,270]) {
      const corners = [[-20,10],[-20,310],[180,10],[180,310]]
      const [a,b,c,d,e,f] = uprightMatrix(page(rotation))
      const transform = corners.map(([x,y]) => [a*x+c*y+e,b*x+d*y+f])
      expect(Math.min(...transform.map(([x]) => x))).toBe(0)
      expect(Math.min(...transform.map(([,y]) => y))).toBe(0)
      expect(Math.max(...transform.map(([x]) => x))).toBe(rotation % 180 ? 300 : 200)
      expect(Math.max(...transform.map(([,y]) => y))).toBe(rotation % 180 ? 200 : 300)
    }
  })
  it('uses vertical slots for portrait 2-up and horizontal slots for landscape', () => {
    const [a,b] = planPrintSheets([page(),page()], {...options,perSheet:2,landscape:false}).sheets[0]
    expect(a.x).toBe(b.x)
    expect(a.y).toBeGreaterThan(b.y)
    const [c,d] = planPrintSheets([page(),page()], {...options,perSheet:2}).sheets[0]
    expect(c.y).toBe(d.y)
    expect(c.x).toBeLessThan(d.x)
  })
  it('rejects invalid paper margins and invalid source geometry', () => {
    for (const margin of [-1,145,NaN,Infinity]) expect(() => planPrintSheets([page()], {...options,margin})).toThrow('margin')
    expect(() => planPrintSheets([page(45)], options)).toThrow('geometry')
  })
})

describe('duplex booklet imposition', () => {
  const book = { ...options, perSheet: 2 as const, landscape: false, booklet: { binding:'left' as const, flip:'short' as const } }
  const pages = (n: number) => Array.from({length:n}, (_,i) => page((i%4)*90))
  it('imposes 4, 5 and 8 source pages outer-to-inner with explicit blank padding', () => {
    for (const [n, expected] of [
      [4,[[4,1],[2,3]]],
      [5,[[null,1],[2,null],[null,3],[4,5]]],
      [8,[[8,1],[2,7],[6,3],[4,5]]],
      [1,[[null,1],[null,null]]],
    ] as const) {
      const plan=planPrintSheets(pages(n),book)
      expect([plan.width,plan.height]).toEqual([792,612])
      expect(plan.booklet?.paddedPages).toBe(Math.ceil(n/4)*4)
      expect(plan.booklet?.physicalSheets).toBe(Math.ceil(n/4))
      expect(plan.sheets.map(side=>side.map(slot=>slot.page))).toEqual(expected)
      expect(plan.sheets.flat().filter(slot=>slot.page!==null).map(slot=>slot.page).sort((a,b)=>a!-b!)).toEqual(Array.from({length:n},(_,i)=>i+1))
      for (const side of plan.sheets) {
        expect(side[0].x+side[0].width).toBeLessThan(side[1].x)
        for (const slot of side) {
          expect(slot.x).toBeGreaterThanOrEqual(30-1e-8);expect(slot.y).toBeGreaterThanOrEqual(30-1e-8)
          expect(slot.x+slot.width).toBeLessThanOrEqual(762+1e-8);expect(slot.y+slot.height).toBeLessThanOrEqual(582+1e-8)
        }
      }
    }
  })
  it('mirrors page pairs for right binding and rotates the whole back for long-edge printing',()=>{
    const right=planPrintSheets(pages(8),{...book,booklet:{binding:'right',flip:'short'}})
    expect(right.sheets.map(side=>side.map(slot=>slot.page))).toEqual([[1,8],[7,2],[3,6],[5,4]])
    const rotated=planPrintSheets(pages(8),{...book,booklet:{binding:'right',flip:'long'}})
    expect(rotated.sheets.map(side=>side.map(slot=>slot.page))).toEqual([[1,8],[2,7],[3,6],[4,5]])
    for(const [i,side] of rotated.sheets.entries()) {
      if (i%2===0) expect(side).toEqual(right.sheets[i])
      else for(const [j,slot] of side.entries()) {
        const original=right.sheets[i][1-j]
        expect(slot.rotation).toBe(180)
        expect(slot.x).toBeCloseTo(rotated.width-original.x-original.width)
        expect(slot.y).toBeCloseTo(rotated.height-original.y-original.height)
        expect(slot.page).toBe(original.page)
      }
    }
  })
  it('rejects invalid booklet settings rather than treating them as ordinary N-up',()=>{
    expect(()=>planPrintSheets(pages(4),{...book,perSheet:4})).toThrow('booklet')
    expect(()=>planPrintSheets(pages(4),{...book,booklet:{binding:'invalid' as 'left',flip:'short'}})).toThrow('booklet')
    expect(()=>planPrintSheets([],book)).toThrow('no readable pages')
  })
})


describe('print source rewrite safety',()=>{
  it('refuses explicit signature indicators, even orphan signature dictionaries, and the valid indirect Length truncation fixture in both modes',async()=>{
    const source=indirectStreamLengthFixture(),reader=await openDocument(source,{strict:true,quiet:true});try{const p=await reader.getPage(1),text=(await p.getTextContent()).items.map(item=>item.str).join(' ');expect(text).toContain('First');expect(text).toContain('Second');p.cleanup()}finally{await reader.destroy()}
    for(const mode of [{...options,perSheet:2 as const},{...options,perSheet:2 as const,booklet:{binding:'left' as const,flip:'short' as const}}]){
      for(const [bytes,expected] of [[source,'cannot be safely rewritten'],[await explicitSignatureFixture(undefined,true),'digital signature indicator']] as const){const job=startPrintLayout({file:{displayName:'fixture.pdf',bytes},options:mode});await job.completion;expect(job.result).toBeUndefined();expect(job.error?.message).toContain(expected)}
    }
  })
})

describe('print source page-copy admission',()=>{
  it('uses the established graph guard for ordinary source inspection and both export modes',async()=>{
    const source=await PDFDocument.create()
    source.addPage([180,240]).drawText('FIRST',{x:30,y:100,size:12})
    source.addPage([240,180]).drawText('SECOND',{x:30,y:100,size:12})
    const bytes=await source.save(),original=bytes.slice(),file={displayName:'ordinary.pdf',bytes}
    const guard=vi.spyOn(pageCopyGuard,'assertPageCopyGraph')
    try{
      expect(await inspectPrintSource(file,new AbortController().signal)).toHaveLength(2)
      expect(guard).toHaveBeenCalledTimes(1);expect(guard.mock.calls[0][1]).toEqual([0,1])
      for(const mode of [{...options,perSheet:2 as const},{...options,perSheet:2 as const,booklet:{binding:'left' as const,flip:'short' as const}}]){
        const job=startPrintLayout({file,options:mode});await job.completion
        expect(job.error).toBeUndefined();expect(job.result?.verified).toBe(true)
      }
      expect(guard).toHaveBeenCalledTimes(3)
      expect(guard.mock.calls.every(([,indices])=>indices.length===2&&indices[0]===0&&indices[1]===1)).toBe(true)
      expect(bytes).toEqual(original)
    }finally{guard.mockRestore()}
  })
})
