import { describe, expect, it } from 'vitest'
import type { CropPage } from '../tools/cropPlan'
import { makeResizePlan, resizeTransform } from '../tools/resizePlan'

const rotated: CropPage = { box: [20, 30, 220, 130], rotation: 90, userUnit: 2 }
const plain: CropPage = { box: [0, 0, 120, 160], rotation: 0, userUnit: 1 }

describe('resize plan shared between preview and output', () => {
  it('handles selected pages, asymmetric margins, offset crop, rotation and UserUnit', () => {
    const plan = makeResizePlan([plain, rotated], { kind: 'margins', range: '2', margins: { top: 30, right: 40, bottom: 20, left: 10 } })
    expect(plan[0]).toEqual({ source: 1, geometry: plain })
    expect(plan[1].geometry).toEqual({ box: [0, 0, 250, 450], rotation: 0, userUnit: 1 })
    expect(plan[1].placement).toEqual({ left: 10, bottom: 20, width: 200, height: 400, factor: 1 })
    expect(resizeTransform(rotated, plan[1].placement!)).toEqual([0, -2, 2, 0, -50, 460])
  })

  it('centers content and scales without distorting only when requested', () => {
    const [scaled] = makeResizePlan([rotated], { kind: 'size', width: 80, height: 200, policy: 'fit' })
    expect(scaled.placement).toEqual({ left: 0, bottom: 20, width: 80, height: 160, factor: .4 })
    const [kept] = makeResizePlan([rotated], { kind: 'size', width: 220, height: 450, policy: 'keep' })
    expect(kept.placement).toEqual({ left: 10, bottom: 25, width: 200, height: 400, factor: 1 })
    expect(() => makeResizePlan([rotated], { kind: 'size', width: 80, height: 200, policy: 'keep' })).toThrow(/cannot fit/)
  })

  it('normalizes all four rotations consistently', () => {
    const placement = { left: 10, bottom: 20, width: 200, height: 400, factor: 1 }
    expect(resizeTransform({ ...rotated, rotation: 0 }, placement)).toEqual([2, 0, 0, 2, -30, -40])
    expect(resizeTransform({ ...rotated, rotation: 90 }, placement)).toEqual([0, -2, 2, 0, -50, 460])
    expect(resizeTransform({ ...rotated, rotation: 180 }, placement)).toEqual([-2, 0, 0, -2, 450, 280])
    expect(resizeTransform({ ...rotated, rotation: 270 }, placement)).toEqual([0, 2, -2, 0, 270, -20])
  })

  it('can insert before the first page, between pages or after the last page', () => {
    for (const after of [0, 1, 2]) {
      const plan = makeResizePlan([plain, rotated], { kind: 'blank', width: 300, height: 400, after })
      expect(plan.length).toBe(3)
      expect(plan[after]).toEqual({ geometry: { box: [0, 0, 300, 400], rotation: 0, userUnit: 1 } })
      expect(plan.filter(p => p.source).map(p => p.geometry)).toEqual([plain, rotated])
    }
  })

  it('rejects invalid non-finite sizes, no-op margins, invalid range, and limits', () => {
    expect(() => makeResizePlan([plain], { kind: 'size', width: Infinity, height: 200, policy: 'keep' })).toThrow(/dimension/)
    expect(() => makeResizePlan([plain], { kind: 'size', width: 200, height: 200, policy: 'fit', range: '2' })).toThrow(/not valid|outside/)
    expect(() => makeResizePlan([plain], { kind: 'margins', margins: { left: 0, right: 0, top: 0, bottom: 0 } })).toThrow(/at least one/)
    expect(() => makeResizePlan([plain], { kind: 'margins', margins: { left: 14_400, right: 0, top: 0, bottom: 0 } })).toThrow(/output size/)
    expect(() => makeResizePlan(Array.from({ length: 300 }, () => plain), { kind: 'blank', width: 300, height: 400, after: 1 })).toThrow(/300-page/)
  })
})
