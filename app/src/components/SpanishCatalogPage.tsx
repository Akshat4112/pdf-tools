import { spanishStaticHtml } from '../lib/spanishPilotContent'

export default function SpanishCatalogPage() {
  return <div
    dangerouslySetInnerHTML={{ __html: spanishStaticHtml('/', false) }} />
}
