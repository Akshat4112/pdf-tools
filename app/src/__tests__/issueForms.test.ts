import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { TOOLS } from '../registry'

const root = resolve(process.cwd(), '../.github/ISSUE_TEMPLATE')
const read = (file: string) => readFileSync(resolve(root, file), 'utf8')
const bug = read('bug_report.yml')
const feature = read('feature_request.yml')
const config = read('config.yml')

describe('PT-OPS-002 issue reporting safety contract', () => {
  it('publishes two public forms with distinct field ids and required checkboxes', () => {
    for (const file of [bug, feature]) {
      expect(file).toContain('body:\\n'.replace('\\n', '\n'))
      expect(file).toContain('type: markdown')
      expect(file).toContain('type: checkboxes')
      expect(file).toContain('required: true')
      expect(file.toLowerCase()).toContain('public')
      const ids = [...file.matchAll(/^    id: ([a-z-]+)$/gm)].map(match => match[1])
      expect(ids.length).toBeGreaterThanOrEqual(6)
      expect(new Set(ids).size).toBe(ids.length)
      expect(file).toContain('https://github.com/Akshat4112/pdf-tools/security')
      expect(file).toContain('synthetic')
      expect(file).not.toContain('upload your PDF')
    }
  })
  it('records enough sanitized reproduction details without requiring actual PDFs', () => {
    for (const key of ['affected-tool','browser','platform','reproduce','expected','actual','synthetic-input','privacy-check']) expect(bug).toContain('id: '+key)
    expect(bug).toContain('Synthetic PDF')
    expect(bug).toContain('Cannot reproduce without private data')
    for (const key of ['problem','solution','area','alternatives','privacy','public-confirmation']) expect(feature).toContain('id: '+key)
    expect(feature).toContain('not a promise of availability')
  })
  it('uses only real public guides and does not advertise a confidential inbox', () => {
    expect(config).toContain('blank_issues_enabled: false')
    expect(config).toContain('https://mypdfplace.de/help/')
    expect(config).toContain('https://mypdfplace.de/trust/')
    expect(bug).toContain('https://mypdfplace.de/help/')
    expect(bug).toContain('https://mypdfplace.de/limitations/')
    expect(feature).toContain('[working tool catalog](https://mypdfplace.de/)')
    expect(feature).toContain('https://mypdfplace.de/limitations/')
    for (const file of [bug, feature, config]) expect(file).not.toContain('https://akshat4112.github.io/pdf-tools/')
    expect(config).toContain('https://github.com/Akshat4112/pdf-tools/security')
    expect(config).toContain('may not be enabled')
    expect(config).not.toMatch(/[\\w.+-]+@[\\w.-]+\\.[a-z]{2,}/i)
  })
})

/** The committed templates use two-space-indented body items. Keep this
 * source-contract parser scoped to those known templates; use the signed-in
 * GitHub renderer for the platform acceptance check, not a local imitation.
 */
function fieldBlocks(file: string): Map<string, string> {
  const blocks = file.split(/^  - type: /m).slice(1)
  const fields = new Map<string, string>()
  for (const block of blocks) {
    const id = /^    id: ([a-z-]+)$/m.exec(block)?.[1]
    if (id) {
      expect(fields.has(id)).toBe(false)
      fields.set(id, block)
    }
  }
  return fields
}

function assertRequiredField(fields: Map<string, string>, id: string, type: string, required: boolean) {
  const block = fields.get(id)
  expect(block, id).toBeDefined()
  expect(block?.split('\n')[0]).toBe(type)
  expect(block).toMatch(new RegExp('^    validations:\\n      required: ' + required + '$', 'm'))
}

describe('PT-OPS-002 exact source field and tool contract', () => {
  it('requires every intended bug field and only lists implemented registry titles', () => {
    const fields = fieldBlocks(bug)
    expect([...fields.keys()]).toEqual(['affected-tool', 'browser', 'platform', 'reproduce', 'expected', 'actual', 'synthetic-input', 'privacy-check'])
    for (const [id, type] of [
      ['affected-tool', 'dropdown'], ['browser', 'input'], ['platform', 'input'],
      ['reproduce', 'textarea'], ['expected', 'textarea'], ['actual', 'textarea'],
      ['synthetic-input', 'dropdown'],
    ]) assertRequiredField(fields, id, type, true)
    const options = [...fields.get('affected-tool')!.matchAll(/^        - ("[^"\n]*")$/gm)].map(match => JSON.parse(match[1]) as string)
    expect(options).toEqual([
      ...TOOLS.filter(tool => tool.implemented).map(tool => tool.title),
      'Homepage or navigation', 'Help, Privacy, Trust or Guides', 'Other tool or workflow', 'Not sure',
    ])
    expect(new Set(options).size).toBe(options.length)
  })

  it('requires only generic feature details; optional fields stay optional', () => {
    const fields = fieldBlocks(feature)
    expect([...fields.keys()]).toEqual(['problem', 'solution', 'area', 'alternatives', 'privacy', 'public-confirmation'])
    for (const [id, type, required] of [
      ['problem', 'textarea', true], ['solution', 'textarea', true], ['area', 'dropdown', true],
      ['alternatives', 'textarea', false], ['privacy', 'textarea', false],
    ] as const) assertRequiredField(fields, id, type, required)
  })

  it('requires every privacy acknowledgement individually and prohibits document-derived identifiers', () => {
    for (const [file, id] of [[bug, 'privacy-check'], [feature, 'public-confirmation']] as const) {
      const field = fieldBlocks(file).get(id)!
      expect(field.split('\n')[0]).toBe('checkboxes')
      const options = [...field.matchAll(/^        - label: .*$/gm)]
      const required = [...field.matchAll(/^        - label: .*\n          required: true$/gm)]
      expect(options).toHaveLength(2)
      expect(required).toHaveLength(options.length)
      expect(file).toContain('document hashes, job identifiers')
      expect(file).toContain('Never share private or work PDFs')
      expect(file).toContain('do NOT post exploit details publicly')
      expect(file).not.toContain('type: upload')
    }
    expect(bug).toContain('paste only the reviewed text here')
    expect(bug).toContain('Complete browser, device, expected and actual behavior separately')
  })
})
