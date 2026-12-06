import { spanishStaticHtml } from '../lib/spanishPilotContent'

export default function SpanishCatalogPage() {
  return <main id="main-content" tabIndex={-1} className="tool-workspace category-hub"
    dangerouslySetInnerHTML={{ __html: spanishStaticHtml('/', false) }} />
}
