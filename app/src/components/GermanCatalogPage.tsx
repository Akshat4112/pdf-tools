import { germanCatalogHtml } from '../lib/germanCatalog'

/** Loaded only for the German catalog, not as part of English startup assets. */
export default function GermanCatalogPage() {
  return (
    <div
      dangerouslySetInnerHTML={{ __html: germanCatalogHtml() }} />
  )
}
