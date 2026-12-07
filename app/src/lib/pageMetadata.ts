import { GUIDES, guidePath, type Guide } from './guideCatalog.ts'
import { HUBS, hubPath, type CategoryHub } from './categoryHubs.ts'
/** Shared, document-free metadata for static HTML and client navigation (PT-SEO-005). */
import { TOOLS, getTool, type ToolId, type ToolDefinition } from '../registry.ts'
import { approvedLanguageAlternates } from './localizedRoutes.ts'

/** Production origin + base path (PT-PD-004 §5). */
export const SITE_ORIGIN = 'https://akshat4112.github.io'
export const SITE_BASE = '/pdf-tools/'
export const SITE_URL = `${SITE_ORIGIN}${SITE_BASE}`

/** Static catalog-page copy (index). */
export const SITE_TITLE = 'PDF Tools — Free PDF tools on your device'
export const SITE_DESCRIPTION =
  'Free, open-source PDF tools to merge, split, organize, read and convert files in your browser. No account required; documents are processed on your device.'
export const SITE_NAME = 'PDF Tools'

export interface PageMeta {
  /** <title> content */
  title: string
  /** meta description (<= 160 chars) */
  description: string
  /** absolute canonical URL including /pdf-tools/ base */
  canonical: string
  /** Open Graph type; 'website' for catalog, 'article' feels wrong for tools */
  ogType: 'website' | 'article'
}

/** Catalog page metadata. */
export const CATALOG_META: PageMeta = {
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  canonical: SITE_URL,
  ogType: 'website',
}

/** Curated public descriptions describe shipped behavior, never selected documents. */
const TOOL_DESCRIPTIONS: Partial<Record<ToolId, string>> = {
  'fill-forms': 'Fill existing PDF form fields in your browser and save an interactive copy.',
  'resize-pages': 'Resize pages, add margins or insert blanks in your browser.',
  crop: 'Trim visible PDF margins in your browser. Cropping does not remove hidden content.',
  merge: 'Merge PDFs in your chosen order in your browser.',
  split: 'Split PDFs by page ranges or counts and download a ZIP in your browser.',
  rotate: 'Rotate selected PDF pages 90 degrees at a time in your browser.',
  'delete-pages': 'Preview and remove PDF pages in your browser. Save a new copy.',
  'extract-pages': 'Preview and extract PDF pages in your chosen order in your browser.',
  organize: 'Reorder, rotate, duplicate or delete PDF pages with undo in your browser.',
  'images-to-pdf': 'Turn JPG or PNG into a PDF in your browser. Choose page size, fit and margins.',
  'pdf-to-jpg': 'Render PDF pages to JPG in your browser. Set resolution and quality; save images or ZIP.',
  'pdf-to-png': 'Render PDF pages to PNG in your browser with white or transparent backgrounds.',
  reader: 'Read, zoom, search, copy and print PDF pages in your browser.',
  'page-numbers': 'Preview and add page numbers to a PDF copy in your browser.',
  watermark: 'Preview and add a text watermark to selected PDF pages in your browser.',
  'pdf-to-text': 'Export an existing PDF text layer as UTF-8 TXT, free in your browser. Scanned pages need OCR; this tool does not recognize text in images.',
  'doc-info': 'Inspect PDF metadata, page count, dimensions and document indicators in your browser. Signature indicators do not validate authenticity.',
}

export function toolPageMeta(tool: ToolDefinition): PageMeta {
  return {
    title: `${tool.title} — PDF Tools`,
    description: TOOL_DESCRIPTIONS[tool.id] ?? tool.description,
    canonical: `${SITE_URL}${tool.route.replace(/^\//, '')}/`,
    ogType: 'website',
  }
}

export function toolMetaById(id: ToolId): PageMeta {
  return toolPageMeta(getTool(id))
}

export function hubPageMeta(hub: CategoryHub): PageMeta {
  return { title: `${hub.title} — PDF Tools`, description: `${hub.description} Free tools in your browser.`, canonical: `${SITE_URL}${hubPath(hub).slice(1)}/`, ogType: 'website' }
}

/** 404 page metadata (also used by 404.html). */
export const NOT_FOUND_META: PageMeta = {
  title: 'Page not found — PDF Tools',
  description: 'This page does not exist. Browse the PDF Tools catalog instead.',
  canonical: `${SITE_URL}404.html`,
  ogType: 'website',
}


export const GUIDE_INDEX_META: PageMeta = { title: 'Practical PDF guides — PDF Tools', description: 'Work through everyday PDF tasks with small synthetic examples, step-by-step checks and clear limits.', canonical: `${SITE_URL}guides/`, ogType: 'website' }
export const guidePageMeta = (guide: Guide): PageMeta => ({ title: `${guide.title} — PDF Tools`, description: guide.description, canonical: `${SITE_URL}${guidePath(guide).slice(1)}/`, ogType: 'article' })

/** Only shipped tools, hubs and published guides are indexable. */
/** PT-REL-001 — English-language public help, privacy and limitations routes. */
export const INFO_PAGE_META = [
  { dir: 'help', title: 'Help and frequently asked questions', description: 'Learn PDF tasks, common questions and safe issue reporting.' },
  { dir: 'privacy', title: 'Privacy and local processing', description: 'Understand local processing, hosting requests, downloads and data limits.' },
  { dir: 'limitations', title: 'Supported features and limitations', description: 'See PDF formats, limits, signature warnings and unsupported features.' },
  { dir: 'trust', title: 'Trust and transparency', description: 'Source, MIT license, local-processing tests, limits, and safe reporting.' },
] as const
export const infoPageMeta = (path: string): PageMeta | undefined => {
  const page = INFO_PAGE_META.find(p => `/${p.dir}` === path)
  return page && { title: `${page.title} — PDF Tools`, description: page.description, canonical: `${SITE_URL}${page.dir}/`, ogType: 'website' }
}

export const PUBLIC_PAGES = [
  { dir: '.', ...CATALOG_META },
  ...INFO_PAGE_META.map(page => ({ dir: page.dir, ...infoPageMeta(`/${page.dir}`)! })),
  { dir: 'guides', ...GUIDE_INDEX_META },
  ...GUIDES.map(guide => ({ dir: guidePath(guide).slice(1), ...guidePageMeta(guide) })),
  ...HUBS.map(hub => ({ dir: hubPath(hub).slice(1), ...hubPageMeta(hub) })),
  ...TOOLS.filter(tool => tool.implemented).map(tool => ({ dir: tool.route.slice(1), ...toolPageMeta(tool) })),
]

export const SHARE_IMAGE = {
  url: `${SITE_URL}brand/social-card.png`,
  width: 1200,
  height: 630,
  type: 'image/png',
  alt: 'PDF Tools. Free PDF tools. On your device. Free forever and open source.',
} as const

export function pageMetaTags(meta: PageMeta) {
  const alt = meta.canonical.startsWith(`${SITE_URL}de/`)
    ? 'PDF Tools. Kostenlose Open-Source-PDF-Werkzeuge für deinen Browser.'
    : meta.canonical.startsWith(`${SITE_URL}es/`)
      ? 'PDF Tools. Herramientas PDF gratuitas y de código abierto para tu navegador.' : SHARE_IMAGE.alt
  const tag = (attribute: 'name' | 'property', key: string, content: string) => ({ attribute, key, content })
  const property = (key: string, content: string) => tag('property', 'og:' + key, content)
  const social = (key: string, content: string) => tag('name', 'twitter:' + key, content)
  return [
    tag('name', 'description', meta.description),
    property('title', meta.title),
    property('description', meta.description),
    property('url', meta.canonical),
    property('site_name', SITE_NAME),
    property('type', meta.ogType),
    property('image', SHARE_IMAGE.url),
    property('image:secure_url', SHARE_IMAGE.url),
    property('image:type', SHARE_IMAGE.type),
    property('image:width', String(SHARE_IMAGE.width)),
    property('image:height', String(SHARE_IMAGE.height)),
    property('image:alt', alt),
    social('card', 'summary_large_image'),
    social('title', meta.title),
    social('description', meta.description),
    social('image', SHARE_IMAGE.url),
    social('image:alt', alt),
  ]
}

export function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

/** Safe static metadata; values are public copy, never file names, PDF text or query state. */
export function withPageMetadata(html: string, meta: PageMeta): string {
  const clean = html
    .replace(/<title>[^<]*<\/title>/i, `<title>${escapeHtml(meta.title)}</title>`)
    .replace(/\s*<meta\b[^>]*(?:name|property)=["'](?:description|og:[\w:]+|twitter:[\w:]+)["'][^>]*>/gi, '')
    .replace(/<script\b[^>]*id=["']public-structured-data["'][^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\s*<link\b[^>]*rel=["']canonical["'][^>]*>/gi, '')
    .replace(/\s*<link\b[^>]*rel=["']alternate["'][^>]*hreflang=["'][^"']+["'][^>]*>/gi, '')
  const tags = pageMetaTags(meta).map(tag => `  <meta ${tag.attribute}="${tag.key}" content="${escapeHtml(tag.content)}" />`).join('\n')
  const alternatives = approvedLanguageAlternates(meta.canonical)
    .map(({ hreflang, href }) => `  <link rel="alternate" hreflang="${hreflang}" href="${escapeHtml(href)}" />\n`).join('')
  return clean.replace('</head>', `${tags}\n  <link rel="canonical" href="${escapeHtml(meta.canonical)}" />\n${alternatives}</head>`)
}

