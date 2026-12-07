import { describe, expect, it } from 'vitest'
import { IMAGE_STAMP_DEFAULTS, STAMP_POSITIONS, normalizeImageStampOptions, planImageStamp } from '../tools/imageStampPlan'

const png = { kind: 'png' as const, width: 120, height: 80, orientation: 1 }
type Matrix = readonly number[]
const point = (m: Matrix, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
function displayCorners(a: Matrix, b: Matrix, c: Matrix) {
  return [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x,y]) => {
    const [ix,iy]=point(c,x,y),[px,py]=point(b,ix,iy)
    return point(a,px,py)
  })
}

describe('viewer-upright image stamps', () => {
  it('applies actual CropBox offsets, rotation, and physical UserUnit without mirroring', () => {
    // All four orientations of visible box [20,30 → 220,330] measured at UserUnit=2.
    const viewports = [
      { width: 400, height: 600, transform: [2,0,0,-2,-40,660] },
      { width: 600, height: 400, transform: [0,2,2,0,-60,-40] },
      { width: 400, height: 600, transform: [-2,0,0,2,440,-60] },
      { width: 600, height: 400, transform: [0,-2,-2,0,660,440] },
    ]
    for (const viewport of viewports) {
      const o = planImageStamp(viewport, png, { ...IMAGE_STAMP_DEFAULTS, position: 'top-right', sizePercent: 30 })
      const [[left,bottom],[right,bottom2],[left2,top],[right2,top2]] = displayCorners(viewport.transform, o.viewportMatrix, o.imageMatrix)
      expect(right).toBeCloseTo(viewport.width - 18)
      expect(top).toBeCloseTo(18)
      expect(left2).toBeCloseTo(left)
      expect(right2).toBeCloseTo(right)
      expect(top2).toBeCloseTo(top)
      expect(bottom2).toBeCloseTo(bottom)
      expect((right-left)/(bottom-top)).toBeCloseTo(1.5)
      expect(right-left).toBeCloseTo(Math.min((viewport.width-36)*0.3,(viewport.height-36)*0.3*1.5))
    }
  })
  it('honors all seven anchors and keeps fractional opacity explicit', () => {
    const view = { width: 300, height: 200, transform: [1,0,0,-1,0,200] }
    for (const position of STAMP_POSITIONS) {
      const o = planImageStamp(view, png, { ...IMAGE_STAMP_DEFAULTS, position, opacity: 0.37 })
      const [[left,bottom],[right], [,top]] = displayCorners(view.transform, o.viewportMatrix, o.imageMatrix)
      if (position.endsWith('left')) expect(left).toBeCloseTo(18)
      else if (position.endsWith('right')) expect(right).toBeCloseTo(282)
      else expect((right+left)/2).toBeCloseTo(150)
      if (position.startsWith('top')) expect(top).toBeCloseTo(18)
      else if (position.startsWith('bottom')) expect(bottom).toBeCloseTo(182)
      else expect((top+bottom)/2).toBeCloseTo(100)
    }
  })
  it('contains orientation-switched image aspect and handles a mirrored EXIF orientation', () => {
    const view = { width: 160, height: 200, transform: [1,0,0,-1,0,200] }
    const o = planImageStamp(view, { ...png, orientation: 6 }, IMAGE_STAMP_DEFAULTS)
    expect(o.width/o.height).toBeCloseTo(2/3)
    const mirror = planImageStamp(view, { ...png, orientation: 2 }, IMAGE_STAMP_DEFAULTS)
    const [ll,lr] = displayCorners(view.transform, mirror.viewportMatrix, mirror.imageMatrix)
    expect(ll[0]).toBeGreaterThan(lr[0])
    expect(ll[1]).toBeCloseTo(lr[1])
  })
  it('fails with the documented gate for margins, precision, opacity, and tiny placements', () => {
    for (const options of [{ sizePercent: 91 }, { sizePercent: 5.2 }, { opacity: 0 }, { margin: -1 }, { margin: NaN }]) {
      expect(() => normalizeImageStampOptions(options)).toThrow('Choose a position')
    }
    const view = { width: 30, height: 20, transform: [1,0,0,-1,0,20] }
    expect(() => planImageStamp(view, png, IMAGE_STAMP_DEFAULTS)).toThrow('does not fit')
    expect(() => planImageStamp({ ...view, width: 300, height: 300, transform: [0,0,0,0,0,0] }, png, IMAGE_STAMP_DEFAULTS)).toThrow('not invertible')
  })
})
