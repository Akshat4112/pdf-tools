import { describe, expect, it } from 'vitest'
import { alphaBounds, signatureDetails } from '../editor/visualSignature'

describe('visual signature', () => {
  it('uses only alpha and returns tightly clipped inclusive bounds', () => {
    const rgba = new Uint8ClampedArray(7 * 5 * 4)
    rgba[4 * (7 + 2) + 3] = 15
    rgba[4 * (3 * 7 + 5) + 3] = 255
    rgba[4 * (4 * 7 + 6)] = 255
    expect(alphaBounds(rgba, 7, 5)).toEqual({ x: 2, y: 1, width: 4, height: 3 })
    expect(alphaBounds(new Uint8ClampedArray(4), 1, 1)).toBeNull()
    expect(() => alphaBounds(rgba, 6, 5)).toThrow('dimensions')
  })

  it('normalizes initials without any implicit time or hidden formatting', () => {
    expect(signatureDetails(' A\u0308G ', '2028-02-29')).toBe('ÄG  ·  2028-02-29')
    expect(signatureDetails('', '')).toBe('')
    expect(signatureDetails('', '2026-02-28')).toBe('2026-02-28')
    for (const date of ['2026-02-29', '2026-04-31', '0000-01-01', '2026-01-01T04:54', '2026-2-2']) {
      expect(() => signatureDetails('AG', date)).toThrow('valid date')
    }
    expect(() => signatureDetails('A\u202eG', '')).toThrow('Initials')
    expect(() => signatureDetails('ABCDEFGHIJKLM', '')).toThrow('Initials')
  })
})
