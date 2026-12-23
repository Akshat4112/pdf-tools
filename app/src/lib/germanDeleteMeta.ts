import { SITE_URL } from './siteConfig.ts'
import type { PageMeta } from './pageMetadata.ts'
import { GERMAN_DELETE_COPY } from './germanToolSeo.ts'

export const GERMAN_DELETE_META: PageMeta = {
  title: GERMAN_DELETE_COPY.title,
  description: GERMAN_DELETE_COPY.description,
  canonical: SITE_URL + 'de/delete-pages/',
  ogType: 'website',
}
