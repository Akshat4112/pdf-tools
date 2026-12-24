import { useLocale } from '../i18n'
import { SupportReportToolContext } from '../lib/supportReportContext'
import { SupportReportControl } from './SupportReportPreview'
import { lazy, Suspense, type ComponentType } from 'react'
import { ToolLoadBoundary, ToolLoading } from './ToolLoadBoundary'
import { breadcrumbHtml, hubForTool } from '../lib/categoryHubs'
/**
 * Generated tool entry page — PT-UX-004.
 *
 * Every registry tool gets a real URL (/pdf-tools/<route>) with accurate
 * static metadata (prerendered at build time). The page shows the tool's
 * entry content:
 *  - implemented tools: the mounted tool workspace (currently MergeTool;
 *    each PT-CORE ship task adds its mount here)
 *  - not-yet tools: an honest "in progress" entry with what the tool will
 *    do (PT-PD-001 §4: never a fake enabled entry)
 * A generated entry page per tool also makes every route deep-linkable and
 * refresh-safe (static HTML exists for each path).
 */

import type { ToolDefinition } from '../registry'
import { hasGermanPage, hasPublishedLocale, localizedPath } from '../lib/localizedRoutes'
const named = <M, P extends object>(load: () => Promise<M>, pick: (module: M) => ComponentType<P>) =>
  lazy(async () => ({ default: pick(await load()) }))
const PdfEditorTool = lazy(() => import('./PdfEditorTool'))
const FillFormsTool = lazy(() => import('./FillFormsTool'))
const ResizePagesTool = lazy(() => import('./ResizePagesTool'))
const ExtractImagesTool = lazy(() => import('./ExtractImagesTool'))
const CompressTool = lazy(() => import('./CompressTool'))
const CropTool = lazy(() => import('./CropTool'))
const MergeTool = named(() => import('./MergeTool'), module => module.MergeTool)
const GermanMergeGuide = lazy(() => import('./GermanMergeGuide'))
const GermanSplitGuide = lazy(() => import('./GermanSplitGuide'))
const GermanRotateGuide = lazy(() => import('./GermanRotateGuide'))
const GermanDeleteGuide = lazy(() => import('./GermanDeleteGuide'))
const GermanExtractGuide = lazy(() => import('./GermanExtractGuide'))
const GermanOrganizeGuide = lazy(() => import('./GermanOrganizeGuide'))
const GermanImagesToPdfGuide = lazy(() => import('./GermanImagesToPdfGuide'))
const GermanPdfToJpgGuide = lazy(() => import('./GermanPdfToJpgGuide'))
const SpanishToolGuide = lazy(() => import('./SpanishToolGuide'))
const EnglishToolGuide = lazy(() => import('./EnglishToolGuide'))
const SplitTool = named(() => import('./SplitTool'), module => module.SplitTool)
const PageSelectionTool = named(() => import('./PageSelectionTool'), module => module.PageSelectionTool)
const OrganizeTool = named(() => import('./OrganizeTool'), module => module.OrganizeTool)
const ImagesToPdfTool = named(() => import('./ImagesToPdfTool'), module => module.ImagesToPdfTool)
const PdfToImagesTool = named(() => import('./PdfToImagesTool'), module => module.PdfToImagesTool)
const PdfReaderTool = named(() => import('./PdfReaderTool'), module => module.PdfReaderTool)
const PdfToTextTool = named(() => import('./PdfToTextTool'), module => module.PdfToTextTool)
const DocumentInfoTool = named(() => import('./DocumentInfoTool'), module => module.DocumentInfoTool)
const OverlayTool = named(() => import('./OverlayTool'), module => module.OverlayTool)

const basicTools = {
  compress: CompressTool,
  'extract-images': ExtractImagesTool, 'edit-pdf': PdfEditorTool, 'fill-forms': FillFormsTool, crop: CropTool, 'resize-pages': ResizePagesTool, 'print-layout': lazy(() => import('./PrintTool')), 'doc-info': DocumentInfoTool, 'pdf-to-text': PdfToTextTool,
  'compare-pdfs': lazy(() => import('./ComparePdfTool')),
  reader: PdfReaderTool, merge: MergeTool, split: SplitTool, 'images-to-pdf': ImagesToPdfTool,
} as const

function ToolContent({ tool, onExit }: { tool: ToolDefinition; onExit: () => void }) {
  const { id } = tool
  if (tool.implemented) {
    if (id === 'sign-pdf') return <PdfEditorTool key={id} signOnly onExit={onExit} />
    const Workspace = basicTools[id as keyof typeof basicTools]
    if (Workspace) return <Workspace onExit={onExit} />
    if (id === 'page-numbers' || id === 'watermark') return <OverlayTool key={id} mode={id} onExit={onExit} />
    if (id === 'extract-pages' || id === 'delete-pages') return <PageSelectionTool key={id} mode={id} onExit={onExit} />
    if (id === 'pdf-to-jpg' || id === 'pdf-to-png') return <PdfToImagesTool key={id} mode={id} onExit={onExit} />
    if (id === 'organize' || id === 'rotate') return <OrganizeTool key={id} mode={id} onExit={onExit} />
  }
  return <p role="status">This tool is not available yet.</p>
}

const germanGuides = {
  merge: GermanMergeGuide, split: GermanSplitGuide, rotate: GermanRotateGuide, 'delete-pages': GermanDeleteGuide,
  'extract-pages': GermanExtractGuide, organize: GermanOrganizeGuide, 'images-to-pdf': GermanImagesToPdfGuide, 'pdf-to-jpg': GermanPdfToJpgGuide,
} as const

/** The same lightweight chrome wraps every shipped workspace without owning its state. */
export function ToolEntry({ tool, onExit }: { tool: ToolDefinition; onExit: () => void }) {
  const { t, locale } = useLocale()
  const germanTool = locale === 'de' && hasGermanPage(tool.route)
  const spanishTool = locale === 'es' && hasPublishedLocale(tool.route, 'es')
  const GermanGuide = germanTool ? germanGuides[tool.id as keyof typeof germanGuides] : undefined
  return <main tabIndex={-1} id="main-content" className="tool-workspace">
    <div className="workspace-context">
      {germanTool || spanishTool ? <nav className="workspace-breadcrumb" aria-label={germanTool ? 'Brotkrumennavigation' : t('Breadcrumbs')}><a href={localizedPath('/', locale)}>{germanTool ? 'Alle PDF-Werkzeuge' : t('All tools')}</a><span aria-hidden="true">/</span><span aria-current="page">{t(tool.title)}</span></nav>
        : <div dangerouslySetInnerHTML={{ __html: breadcrumbHtml(hubForTool(tool), tool) }} />}
      {tool.implemented ? <details className="workspace-help">
        <summary>{t("How to use this tool")}</summary>
        <p>{t(tool.description)}</p>
        <p>{t("Selected files are processed in this browser, not uploaded for conversion. Follow the file and page limits shown below.")}</p>
      </details> : null}
    </div>
    <SupportReportToolContext.Provider value={tool.implemented ? tool.id : null}>
    <ToolLoadBoundary key={tool.id} title={t(tool.title)} onExit={onExit}>
      <Suspense fallback={<ToolLoading title={t(tool.title)} onExit={onExit} />}>
        <ToolContent tool={tool} onExit={onExit} />
      </Suspense>
    </ToolLoadBoundary>
    {tool.implemented ? <SupportReportControl /> : null}
    </SupportReportToolContext.Provider>
    {tool.implemented ? <ToolLoadBoundary key={`${tool.id}:${locale}`} title={t('Usage guidance')} onExit={onExit} subject="guide" headingLevel={2}>
      <Suspense fallback={null}>{GermanGuide ? <GermanGuide /> : spanishTool ? <SpanishToolGuide path={tool.route} /> : <EnglishToolGuide tool={tool} />}</Suspense>
    </ToolLoadBoundary> : null}
  </main>
}
