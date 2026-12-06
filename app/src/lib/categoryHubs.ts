import { TOOLS, type ToolCategory, type ToolDefinition } from '../registry.ts'

/** Public navigation only; filter/search state and document data never create URLs. */
export const HUBS = [
  { id: 'organize', title: 'Organize PDF pages', description: 'Choose the right tool to combine, separate, reorder or rotate PDF pages.', categories: ['organize'], guidance: 'Merge combines files; Split divides them. Extract keeps selected pages; Delete removes them. Organize reorders pages, and Rotate turns them in quarter turns.', caution: 'Deleting pages is not redaction. Keep the original: rewriting can invalidate signatures or remove interactive features.' },
  { id: 'convert', title: 'Convert PDFs and images', description: 'Turn JPG and PNG images into a PDF, or export PDF pages and existing text.', categories: ['convert-to-pdf','convert-from-pdf'], guidance: 'Images to PDF places one image per page. PDF to JPG or PNG renders pages. PDF to text exports existing text as UTF-8 TXT. Check each tool’s limits.', caution: 'Rendering does not extract embedded images. Text export is not OCR or Word conversion.' },
  { id: 'read', title: 'Read and inspect PDFs', description: 'Read, search and print a PDF, or inspect its metadata and page dimensions.', categories: ['view'], guidance: 'Read, zoom, search and print in PDF Reader. Document information checks page count, crop size, rotation, metadata and indicators without a rewrite.', caution: 'Scans need OCR for search. Metadata may be incomplete; signature indicators do not verify authenticity.' },
  { id: 'markup', title: 'Edit and mark up PDFs', description: 'Fill form fields or add visible page numbers and text watermarks.', categories: ['markup'], guidance: 'Fill PDF Forms saves an editable copy. Preview page numbers or a stamp like DRAFT with placement controls before applying changes.', caution: 'A watermark is not redaction or access control. Visible numbers do not change PDF page labels. Keep signed originals.' },
] as const satisfies readonly { id: string; title: string; description: string; categories: readonly ToolCategory[]; guidance: string; caution: string }[]
export type CategoryHub = typeof HUBS[number]
export const hubPath = (hub: CategoryHub) => `/tools/${hub.id}`
export const hubByPath = (path: string) => HUBS.find(h => hubPath(h) === path)
export const hubForTool = (tool: ToolDefinition) => HUBS.find(h => (h.categories as readonly string[]).includes(tool.category))!
export const hubTools = (hub: CategoryHub) => TOOLS.filter(t => t.implemented && (hub.categories as readonly string[]).includes(t.category))
export const publicHref = (path: string) => `/pdf-tools${path === '/' ? '/' : `${path}/`}`
const esc = (value: string) => value.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))
export function breadcrumbHtml(hub: CategoryHub, tool?: ToolDefinition) {
  return `<nav class="workspace-breadcrumb" aria-label="Breadcrumb"><a href="/pdf-tools/">All PDF tools</a><span aria-hidden="true">/</span>${tool ? `<a href="${publicHref(hubPath(hub))}">${esc(hub.title)}</a><span aria-hidden="true">/</span><span aria-current="page">${esc(tool.title)}</span>` : `<span aria-current="page">${esc(hub.title)}</span>`}</nav>`
}
export function hubDirectoryHtml() {
  return `<nav class="hub-directory" aria-label="PDF task categories">${HUBS.map(h => `<a href="${publicHref(hubPath(h))}">${esc(h.title)}</a>`).join('')}</nav>`
}
export function categoryHubHtml(hub: CategoryHub) {
  return `${breadcrumbHtml(hub)}<header class="tool-header"><h1 class="tool-heading">${esc(hub.title)}</h1><p class="tool-subtitle">${esc(hub.description)}</p></header><section aria-label="Choose a tool"><h2>Which tool fits your task?</h2><p>${esc(hub.guidance)}</p><ul class="hub-tool-list">${hubTools(hub).map(t => `<li><a href="${publicHref(t.route)}">${esc(t.title)}</a><p>${esc(t.description)}</p></li>`).join('')}</ul><p>${esc(hub.caution)}</p></section><section class="hub-evidence" aria-label="Help and source"><h2>Help, privacy and source</h2><p>Each tool has usage steps, supported formats, limits and a practical example below its utility. Document processing stays in this browser; loading the site still connects to its host.</p><a href="https://github.com/Akshat4112/pdf-tools/blob/main/docs/security/PT-SEC-002-local-processing-audit.md">Local-processing evidence on GitHub</a><a href="https://github.com/Akshat4112/pdf-tools/blob/main/docs/product/PT-PD-003-data-lifecycle.md">Privacy and data lifecycle on GitHub</a><a href="https://github.com/Akshat4112/pdf-tools/blob/main/LICENSE">MIT license on GitHub</a></section>${hubDirectoryHtml()}`
}
export function relatedToolsHtml(tool: ToolDefinition) {
  const hub = hubForTool(tool)
  const related = hubTools(hub).filter(t => t.id !== tool.id)
  return `<nav class="related-tools" aria-label="Related PDF tools"><h2>Related tools</h2><a href="${publicHref(hubPath(hub))}">Explore ${esc(hub.title)}</a><ul>${related.map(t => `<li><a href="${publicHref(t.route)}">${esc(t.title)}</a> — ${esc(t.description)}</li>`).join('')}</ul></nav>`
}
