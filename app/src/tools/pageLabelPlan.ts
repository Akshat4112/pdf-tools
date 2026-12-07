import { QUOTAS, toolError } from '../registry'

export type PageLabelStyle = 'D' | 'R' | 'r' | 'A' | 'a' | 'prefix'
export interface PageLabelSection {
  /** One-based physical page position, not the existing label. */
  page: number
  style: PageLabelStyle
  start: number
  prefix: string
}

export const STARTING_LABEL_SECTION: PageLabelSection = { page: 1, style: 'D', start: 1, prefix: '' }
export const LABEL_STYLES: ReadonlyArray<readonly [PageLabelStyle, string]> = [
  ['D','Decimal (1, 2, 3)'], ['r','Lowercase Roman (i, ii, iii)'], ['R','Uppercase Roman (I, II, III)'],
  ['a','Lowercase letters (a, b, c)'], ['A','Uppercase letters (A, B, C)'], ['prefix','Prefix only'],
]
const invalid = (message: string): never => { throw toolError('E-CONFIG-01', message, 'fix-field') }
const limits: Record<PageLabelStyle, number> = { D: 999999, R: 3999, r: 3999, A: 676, a: 676, prefix: 1 }
const choices = new Set(LABEL_STYLES.map(([style]) => style))

export function normalizePageLabelSections(sections: readonly PageLabelSection[], pageCount: number): PageLabelSection[] {
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > QUOTAS.maxPages) return invalid('The page count is outside the supported range.')
  if (!Array.isArray(sections) || sections.length < 1 || sections.length > pageCount) return invalid('Add at least one section and no more than one per page.')
  if (sections[0]?.page !== 1) return invalid('The first section must start at source page 1.')
  return sections.map((section: PageLabelSection, index) => {
    const { page, start, style, prefix } = section
    if (!Number.isInteger(page) || page < 1 || page > pageCount || (index > 0 && page <= sections[index-1].page)) {
      return invalid('Section pages must be unique and in increasing order within the PDF.')
    }
    if (!choices.has(style)) return invalid('Choose a supported label style.')
    if (typeof prefix !== 'string' || prefix.length > 32 || /[\p{C}\p{Zl}\p{Zp}]/u.test(prefix) || (style === 'prefix' && !prefix.trim())) {
      return invalid('Use a prefix of up to 32 characters without controls; prefix-only labels need text.')
    }
    const last = start + (sections[index+1]?.page ?? pageCount + 1) - page - 1
    if (style !== 'prefix' && (!Number.isSafeInteger(start) || start < 1 || last > limits[style])) {
      return invalid(`Choose a starting value that keeps the whole section between 1 and ${limits[style]}.`)
    }
    return { page, start: style === 'prefix' ? 1 : start, style, prefix }
  })
}

function roman(value: number): string {
  let text = ''
  for (const [amount, token] of [[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],
    [50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']] as const) {
    while (value >= amount) { text += token; value -= amount }
  }
  return text
}

export function previewPageLabels(sections: readonly PageLabelSection[], pageCount: number): string[] {
  const valid = normalizePageLabelSections(sections, pageCount)
  let index = 0
  return Array.from({ length: pageCount }, (_, at) => {
    const page = at + 1
    if (valid[index+1]?.page === page) index++
    const { page: from, start, style, prefix } = valid[index]
    const value = start + page - from
    switch (style) {
      case 'D': return prefix + value
      case 'R': return prefix + roman(value)
      case 'r': return prefix + roman(value).toLowerCase()
      case 'a':
      case 'A': // PDF labels repeat the same letter; after Z comes AA, BB, etc.
        return prefix + String.fromCharCode(style.charCodeAt(0)+(value-1)%26).repeat(Math.ceil(value/26))
      case 'prefix': return prefix
    }
  })
}
