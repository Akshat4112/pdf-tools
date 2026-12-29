import { afterEach, describe, expect, it, vi } from 'vitest'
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
      documentHash: { enumerable: true, get: () => { throw new Error('document hash was read') } },
      job: { enumerable: true, get: () => { throw new Error('job was read') } },
      thumbnail: { enumerable: true, get: () => { throw new Error('thumbnail was read') } },
      rawError: { enumerable: true, get: () => { throw new Error('raw error was read') } },
      browser: { enumerable: true, get: () => { throw new Error('browser was read') } },
    })
    const report = createSupportReport(fields)
    expect(report).toContain('Error code: E-INPUT-03')
    expect(report).not.toContain('was read')
    expect(report).toContain('document hashes, job identifiers')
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


describe('optional build-supplied support revision', () => {
  const fullRevision = '0770e30d33284afdce47bdcc2832853c1d98a5a3'
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['en', 'Public build revision'],
    ['de', 'Öffentlicher Build-Stand'],
    ['es', 'Revisión de la compilación pública'],
  ] as const)('reports only an explicit build revision in %s', (locale, label) => {
    vi.stubGlobal('__PDF_TOOLS_PUBLIC_BUILD_REVISION__', fullRevision)
    const fields = { publicVersion: 'v1.2.3', filename: 'private-report.pdf', publicBuildRevision: 'a'.repeat(40) }
    const report = createSupportReport(fields, locale)
    expect(report).toContain(label + ': ' + fullRevision)
    expect(report).toContain('v1.2.3')
    expect(report).not.toContain('private-report.pdf')
    expect(report).not.toContain('a'.repeat(40))
  })

  it.each([undefined, null, '', 'abcdef0', 'A'.repeat(40), 'invalid'])('omits absent or malformed build revision %s', (value) => {
    vi.stubGlobal('__PDF_TOOLS_PUBLIC_BUILD_REVISION__', value)
    const fields = { publicVersion: undefined, publicBuildRevision: fullRevision }
    expect(createSupportReport(fields)).not.toContain('Public build revision:')
  })
})
