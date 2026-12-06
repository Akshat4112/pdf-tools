import { describe, expect, it } from 'vitest'
import { cropDisplaySize, makeCropPlan, NO_MARGINS, type Box, type CropPage } from '../tools/cropPlan'

const margins = { top: 4, right: 6, bottom: 8, left: 10 }
const source: CropPage = { box: [10, -20, 110, 180], rotation: 0, userUnit: 2 }

describe('Crop PDF geometry', () => {
  it.each([
    [0, [15, -16, 107, 178], 184, 388],
    [90, [12, -15, 106, 177], 384, 188],
    [180, [13, -18, 105, 176], 184, 388],
    [270, [14, -17, 108, 175], 384, 188],
  ] as [number, Box, number, number][])('insets visible edges of a rotated page at %s°', (rotation, box, width, height) => {
    const chosen = makeCropPlan([{ ...source, rotation }], margins).pages[0]
    expect(chosen.box).toEqual(box)
    expect(cropDisplaySize(chosen)).toEqual({ width, height })
    expect(chosen.rotation).toBe(rotation)
    expect(chosen.userUnit).toBe(2)
  })

  it('only transforms the selected page while preserving order and existing other crops', () => {
    const other: CropPage = { box: [17, 38, 67, 144], rotation: 270, userUnit: 1 }
    const plan = makeCropPlan([source, other, other], margins, '2, 2')
    expect([...plan.selected]).toEqual([2])
    expect(plan.pages[0]).toBe(source)
    expect(plan.pages[1]).not.toBe(other)
    expect(plan.pages[2]).toBe(other)
  })

  it('rejects no-op, negative and non-finite margins, invalid range, and oversize crop', () => {
    expect(() => makeCropPlan([source], NO_MARGINS)).toThrow('above zero')
    expect(() => makeCropPlan([source], { ...margins, right: -1 })).toThrow('non-negative')
    expect(() => makeCropPlan([source], { ...margins, left: NaN })).toThrow('non-negative')
    expect(() => makeCropPlan([source], margins, '2')).toThrow('not valid')
    const small: CropPage = { box: [0, 0, 16, 200], rotation: 0, userUnit: 1 }
    expect(() => makeCropPlan([source, small], margins)).toThrow('page 2')
  })
})
