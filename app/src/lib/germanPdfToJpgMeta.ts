import { SITE_URL } from './siteConfig.ts'
import type { PageMeta } from './pageMetadata.ts'
import { GERMAN_PDF_TO_JPG_COPY } from './germanToolSeo.ts'

export const GERMAN_PDF_TO_JPG_META: PageMeta = {
  title: GERMAN_PDF_TO_JPG_COPY.title,
  description: GERMAN_PDF_TO_JPG_COPY.description,
  canonical: SITE_URL + 'de/pdf-to-jpg/',
  ogType: 'website',
}
