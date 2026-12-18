import { describe, expect, it } from 'vitest'
import { encryptionArgs, validateProtectionSettings } from '../engines/qpdf/protectProtocol'

const settings = { openPassword: 'a', ownerPassword: 'b', permissions: { print: 'none', modify: 'none', extract: false } } as const
describe('local password protection settings', () => {
  it('refuses passwords that would be truncated, invalid or shared', () => {
    for (const openPassword of ['', 'b', 'ｂ', '\u0000bad', '\ud800', 'á'.repeat(64)]) {
      expect(() => validateProtectionSettings({ ...settings, openPassword })).toThrow()
    }
    expect(() => validateProtectionSettings({ ...settings, openPassword: 'á'.repeat(63) + 'x' })).not.toThrow()
  })

  it('keeps literal values in fixed qpdf arguments and uses AES-256 only', () => {
    const args = encryptionArgs({ ...settings, openPassword: '--', ownerPassword: '@/source.pdf' })
    expect(args).toContain('--bits=256')
    expect(args).toContain('--user-password=--')
    expect(args).toContain('--owner-password=@/source.pdf')
    expect(args).not.toContain('@/source.pdf')
    expect(args).toContain('--print=none')
    expect(args).toContain('--modify=none')
    expect(args).toContain('--extract=n')
  })
})
