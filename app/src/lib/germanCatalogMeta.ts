import { SITE_URL } from './siteConfig.ts'
import type { PageMeta } from './pageMetadata.ts'

/** Reviewed, self-canonical German catalog; no unapproved DE tool URLs. */
export const GERMAN_CATALOG_META: PageMeta = {
  title: 'PDF-Tools kostenlos im Browser nutzen — PDF Tools',
  description: 'Kostenlose Open-Source-PDF-Tools: PDFs zusammenfügen, teilen, bearbeiten und lesen. Dateien werden im Browser verarbeitet, ohne Benutzerkonto.',
  canonical: SITE_URL + 'de/',
  ogType: 'website',
}
