import { SITE_URL } from './siteConfig.ts'
import type { PageMeta } from './pageMetadata.ts'
import { GERMAN_MERGE_COPY } from './germanToolSeo.ts'

/** The first translated tool workflow; other German tool URLs remain gated. */
export const GERMAN_MERGE_META: PageMeta = {
  title: GERMAN_MERGE_COPY.title,
  description: GERMAN_MERGE_COPY.description,
  canonical: SITE_URL + 'de/merge/',
  ogType: 'website',
}
