import { TOOLS, type ErrorCode } from '../registry'

import { getPublicBuildRevision } from './publicBuildRevision'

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

export const PUBLIC_REPORT_WARNING = 'Public GitHub reports are visible to anyone. Use only synthetic examples; do not include private files, filenames, document text, passwords, personal data, document hashes, job identifiers, screenshots or unredacted logs. Do not report security vulnerabilities in public.'

const reportCopy = {
  en: {
    tool: 'Tool', version: 'Public version', revision: 'Public build revision', error: 'Error code', missing: 'Not available',
    steps: 'Reproduction steps (add your own synthetic example):', warning: PUBLIC_REPORT_WARNING,
  },
  de: {
    tool: 'Werkzeug', version: 'Öffentliche Version', revision: 'Öffentlicher Build-Stand', error: 'Fehlercode', missing: 'Nicht verfügbar',
    steps: 'Schritte zum Nachstellen (füge ein künstliches Beispiel hinzu):',
    warning: 'Öffentliche GitHub-Berichte sind für alle sichtbar. Verwende nur künstliche Beispiele und teile keine privaten Dateien, Dateinamen, Inhalte, Passwörter, personenbezogene Daten, Dokument-Hashes, Vorgangskennungen, Bildschirmfotos oder unbearbeiteten Protokolle. Melde Sicherheitslücken nicht öffentlich.',
  },
  es: {
    tool: 'Herramienta', version: 'Versión pública', revision: 'Revisión de la compilación pública', error: 'Código de error', missing: 'No disponible',
    steps: 'Pasos para reproducir el problema (añade un ejemplo ficticio):',
    warning: 'Los informes públicos de GitHub son visibles para cualquiera. Usa solo ejemplos ficticios y no incluyas archivos privados, nombres de archivo, texto de documentos, contraseñas, datos personales, huellas digitales (hashes) de documentos, identificadores de tareas, capturas de pantalla ni registros sin revisar. No informes de vulnerabilidades de seguridad en público.',
  },
} as const

export type SupportReportLocale = keyof typeof reportCopy

export function publicReportWarning(locale: SupportReportLocale): string {
  return reportCopy[locale].warning
}


/**
 * Format explicitly selected, narrowly typed diagnostics. No clipboard access,
 * networking, environment collection or prefilled reproduction text.
 */
export function createSupportReport({ toolId, publicVersion, errorCode }: SupportReportFields, locale: SupportReportLocale = 'en'): string {
  const labels = reportCopy[locale]
  const tool = TOOLS.find(item => item.implemented && item.id === toolId)?.id ?? labels.missing
  const version = typeof publicVersion === 'string' && publicVersion === publicVersion.trim() &&
    /^v?(?:0|[1-9][0-9]{0,4})\.(?:0|[1-9][0-9]{0,4})\.(?:0|[1-9][0-9]{0,4})$/.test(publicVersion)
    ? publicVersion : labels.missing
  const code = typeof errorCode === 'string' && Object.hasOwn(errorCodes, errorCode) ? errorCode : labels.missing
  const revision = getPublicBuildRevision()
  const revisionLine = revision ? [labels.revision + ': ' + revision] : []
  return [labels.tool + ': ' + tool, labels.version + ': ' + version, ...revisionLine, labels.error + ': ' + code,
    '', labels.steps, '1. ', '', labels.warning].join('\n')
}
