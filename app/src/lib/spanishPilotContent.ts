import { SITE_BASE } from './siteConfig.ts'
import { escapeHtml } from './pageMetadata.ts'
import { localizedPath } from './localizedRoutes.ts'
import { spanishHeading, spanishMeta, type SpanishPath } from './spanishPilot.ts'

const tools = ['/merge', '/split', '/images-to-pdf'] as const
const guide = {
  '/merge': ['Selecciona al menos dos archivos PDF. Usa las flechas para elegir el orden; el primer archivo aparecerá al principio del resultado.', 'Selecciona «Unir PDF» y descarga el documento verificado. Revisa las páginas antes de compartirlo.'],
  '/split': ['Selecciona un PDF. Indica rangos como 1-3, 5, grupos de N páginas o un archivo por página. Cada rango genera un PDF independiente.', 'Revisa la vista previa, selecciona «Dividir PDF» y abre el ZIP descargado para revisar sus archivos.'],
  '/images-to-pdf': ['Selecciona imágenes JPG o PNG estáticas. Reordénalas y elige el tamaño, la orientación, el ajuste de imagen y los márgenes. Se coloca una imagen por página.', 'Revisa la vista previa, corrige los campos marcados si es necesario, selecciona «Crear PDF» y revisa el resultado descargado.'],
} as const

const link = (path: SpanishPath) => `<a href="${localizedPath(path, 'es')}" hreflang="es">${spanishHeading(path)}</a>`
const limit = (path: Exclude<SpanishPath, '/'>) => path === '/images-to-pdf'
  ? 'Hasta 300 imágenes y 50 MiB en total; 16 millones de píxeles por imagen y 25,6 millones en conjunto.'
  : 'Hasta 50 MiB por archivo y 300 páginas dentro de los límites de la herramienta.'

function toolInstructions(path: Exclude<SpanishPath, '/'>): string {
  return `<ol>${guide[path].map(step => `<li>${step}</li>`).join('')}</ol><p>${limit(path)}</p><p>Los archivos seleccionados se procesan en tu dispositivo. Conserva los originales y revisa el resultado. Una copia modificada puede invalidar firmas digitales o no conservar algunos formularios, anotaciones o metadatos.</p>`
}

export function spanishStaticHtml(path: SpanishPath, staticMode = true) {
  const intro = `<h1>${spanishHeading(path)}</h1><p>${escapeHtml(spanishMeta(path)!.description)}</p>`
  const js = !staticMode ? '' : '<p>Activa JavaScript para procesar archivos en tu navegador. GitHub Pages sirve la página y sus recursos.</p>'
  const publicTools = `<nav aria-label="Herramientas disponibles en español"><ul>${tools.map(tool => `<li>${link(tool)}</li>`).join('')}</ul></nav>`
  const locales = `<p><a href="${localizedPath(path, 'en')}" hreflang="en">Versión en inglés</a> · <a href="${localizedPath(path, 'de')}" hreflang="de">Versión en alemán</a></p>`
  if (path === '/') return intro + js + publicTools + `<p><a href="${SITE_BASE}" hreflang="en">Ver el catálogo completo (en inglés)</a></p>` + locales
  return intro + js + '<h2>Cómo usar esta herramienta</h2>' + toolInstructions(path) + `<p>${link('/')}</p>` + locales
}

export function spanishToolGuide(path: Exclude<SpanishPath, '/'>): string {
  return `<section class="tool-article"><h2>Cómo usar esta herramienta</h2>${toolInstructions(path)}</section>`
}
