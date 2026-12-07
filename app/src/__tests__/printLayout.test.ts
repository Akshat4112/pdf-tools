import { describe, expect, it } from 'vitest'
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
