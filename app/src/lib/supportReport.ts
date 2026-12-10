import { TOOLS, type ErrorCode } from '../registry'

const errorCodes = {
  'E-INPUT-01': true, 'E-INPUT-02': true, 'E-INPUT-03': true, 'E-INPUT-04': true, 'E-INPUT-05': true,
  'E-CONFIG-01': true, 'E-PROC-01': true, 'E-PROC-02': true, 'E-OUT-01': true, 'E-OUT-02': true, 'E-SYS-01': true,
} satisfies Record<ErrorCode, true>

export interface SupportReportFields {
  toolId?: unknown
  /** Pass only an injected public release value, never a document-derived identifier. */
  publicVersion?: unknown
  errorCode?: unknown
}

export const PUBLIC_REPORT_WARNING = 'Public GitHub reports are visible to anyone. Use only synthetic examples; do not include private files, filenames, document text, passwords, screenshots or unredacted logs.'

/**
 * Format explicitly selected, narrowly typed diagnostics. No clipboard access,
 * networking, environment collection or prefilled reproduction text.
 */
export function createSupportReport({ toolId, publicVersion, errorCode }: SupportReportFields): string {
  const tool = TOOLS.find(item => item.implemented && item.id === toolId)?.id ?? 'Not available'
  const version = typeof publicVersion === 'string' && publicVersion === publicVersion.trim() &&
    /^v?(?:0|[1-9][0-9]{0,4})\.(?:0|[1-9][0-9]{0,4})\.(?:0|[1-9][0-9]{0,4})$/.test(publicVersion)
    ? publicVersion : 'Not available'
  const code = typeof errorCode === 'string' && Object.hasOwn(errorCodes, errorCode) ? errorCode : 'Not available'
  return ['Tool: ' + tool, 'Public version: ' + version, 'Error code: ' + code,
    '', 'Reproduction steps (add your own synthetic example):', '1. ', '', PUBLIC_REPORT_WARNING].join('\n')
}
