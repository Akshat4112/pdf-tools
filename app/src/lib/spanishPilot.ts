import { escapeHtml, type PageMeta } from './pageMetadata.ts'
import { localizedPath, PUBLIC_ORIGIN } from './localizedRoutes.ts'

const copy = {
  '/': ['Herramientas PDF gratuitas en el navegador', 'Une o divide archivos PDF y convierte imágenes JPG o PNG a PDF. Herramientas gratuitas y de código abierto; los archivos se procesan en tu dispositivo.'],
  '/merge': ['Unir archivos PDF', 'Combina archivos PDF en un solo documento, en el orden que elijas. El procesamiento se realiza en tu navegador.'],
  '/split': ['Dividir un archivo PDF', 'Divide un PDF por rangos, en grupos del mismo tamaño o en un archivo por página. Descarga los archivos en un ZIP.'],
  '/images-to-pdf': ['Convertir imágenes a PDF', 'Convierte imágenes JPG o PNG en un PDF. Elige el tamaño de página, la orientación, el ajuste y los márgenes.'],
} as const
export type SpanishPath = keyof typeof copy

export function spanishMeta(path: string): PageMeta | undefined {
  const entry = copy[path as SpanishPath]
  if (!Object.hasOwn(copy, path)) return
  return { title: entry[0] + ' — PDF Tools', description: entry[1], canonical: PUBLIC_ORIGIN + localizedPath(path, 'es'), ogType: 'website' }
}

// Keep guide content separate from lightweight route metadata.
export function spanishHeading(path: SpanishPath) { return escapeHtml(copy[path][0]) }
