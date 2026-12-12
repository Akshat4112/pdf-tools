import { describe, expect, it } from 'vitest'
import { TOOLS, toolError } from '../registry'
import { createSupportReport, PUBLIC_REPORT_WARNING } from '../lib/supportReport'

describe('opt-in public support report scaffold', () => {
  it('only emits public release, implemented tool ID and enumerated error code', () => {
    expect(createSupportReport({ toolId: 'extract-images', publicVersion: 'v1.0.0', errorCode: 'E-OUT-01' }))
      .toBe(['Tool: extract-images', 'Public version: v1.0.0', 'Error code: E-OUT-01', '',
        'Reproduction steps (add your own synthetic example):', '1. ', '', PUBLIC_REPORT_WARNING].join('\n'))
  })

  it('accepts all implemented registry IDs, and makes no live-version claim when omitted', () => {
    for (const { id } of TOOLS.filter(tool => tool.implemented)) {
      expect(createSupportReport({ toolId: id }).split('\n').slice(0, 3))
        .toEqual([`Tool: ${id}`, 'Public version: Not available', 'Error code: Not available'])
    }
  })

  it('does not read extra diagnostics, private inputs or job objects', () => {
    const fields = Object.defineProperties({ toolId: 'merge', errorCode: 'E-INPUT-03' }, {
      filename: { enumerable: true, get: () => { throw new Error('filename was read') } },
      documentBytes: { enumerable: true, get: () => { throw new Error('document bytes were read') } },
      screenshot: { enumerable: true, get: () => { throw new Error('screenshot was read') } },
      reproduction: { enumerable: true, get: () => { throw new Error('reproduction was read') } },
    })
    const report = createSupportReport(fields)
    expect(report).toContain('Error code: E-INPUT-03')
    expect(report).not.toContain('was read')
  })

  it.each([
    { toolId: 'private-sample.pdf', publicVersion: 'v1.0.0\nprivate', errorCode: 'E-OUT-01 private' },
    { toolId: 'ocr', publicVersion: 'a'.repeat(40), errorCode: 'toString' },
    { toolId: new Uint8Array([37, 80, 68, 70]), publicVersion: 'v01.0.0', errorCode: toolError('E-OUT-01', 'private-sample.pdf', 'retry-job') },
  ])('replaces values outside the public allowlists', fields => {
    expect(createSupportReport(fields).split('\n').slice(0, 3))
      .toEqual(['Tool: Not available', 'Public version: Not available', 'Error code: Not available'])
  })
})

describe('localized, allowlisted support report text', () => {
  it.each([
    ['de', 'Werkzeug: merge', 'Öffentliche GitHub-Berichte', 'Nicht verfügbar', 'Schritte zum Nachstellen'],
    ['es', 'Herramienta: merge', 'Los informes públicos de GitHub', 'No disponible', 'Pasos para reproducir el problema'],
  ] as const)('uses the %s report locale without localizing tool IDs or error codes', (locale, title, warning, unavailable, steps) => {
    const report = createSupportReport({ toolId: 'merge', errorCode: 'E-OUT-01', publicVersion: 'personal.pdf' }, locale)
    expect(report.split('\n')[0]).toBe(title)
    expect(report).toContain(warning)
    expect(report).toContain(unavailable)
    expect(report).toContain('E-OUT-01')
    expect(report).toContain(steps)
    expect(report).toContain('\n1. \n')
    expect(report).not.toContain('personal.pdf')
  })
})
