import { SITE_URL } from './siteConfig.ts'
import type { PageMeta } from './pageMetadata.ts'
import { GERMAN_ORGANIZE_COPY } from './germanToolSeo.ts'

export const GERMAN_ORGANIZE_META: PageMeta = {
  title: GERMAN_ORGANIZE_COPY.title,
  description: GERMAN_ORGANIZE_COPY.description,
  canonical: SITE_URL + 'de/organize/',
  ogType: 'website',
}
