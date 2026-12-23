import { SITE_URL } from './siteConfig.ts'
import type { PageMeta } from './pageMetadata.ts'
import { GERMAN_IMAGES_TO_PDF_COPY } from './germanToolSeo.ts'

export const GERMAN_IMAGES_TO_PDF_META: PageMeta = {
  title: GERMAN_IMAGES_TO_PDF_COPY.title,
  description: GERMAN_IMAGES_TO_PDF_COPY.description,
  canonical: SITE_URL + 'de/images-to-pdf/',
  ogType: 'website',
}
