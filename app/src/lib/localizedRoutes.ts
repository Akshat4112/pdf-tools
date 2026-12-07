/** PT-SEO-010: canonical path mapping for the staged bilingual rollout.
 * Pure helpers only: creating a localized URL does NOT authorize indexing it.
 * Callers must gate alternate links on fully translated/prerendered pages.
 */
export type PageLocale = 'en' | 'de' | 'es'
export const LOCALE_BASE = '/pdf-tools/'
export const PUBLIC_ORIGIN = 'https://akshat4112.github.io'

/** Locale -> canonical English route keys for complete, prerendered translations.
 * Adding a locale here also requires physical pages and matching head metadata.
 * Merely translating UI strings does not add a page to this publication gate.
 */
export const PUBLISHED_LOCALIZED_PATHS = {
  de: ['/', '/merge', '/split', '/rotate', '/delete-pages', '/extract-pages', '/organize', '/images-to-pdf', '/pdf-to-jpg'],
  es: ['/', '/merge', '/split', '/images-to-pdf'],
} satisfies Record<string, readonly string[]>

export function hasPublishedLocale(path: string, locale: PageLocale): boolean {
  return locale === 'en' || PUBLISHED_LOCALIZED_PATHS[locale].includes(path)
}

export function hasGermanPage(path: string): boolean {
  return PUBLISHED_LOCALIZED_PATHS.de.includes(path)
}

/** Used at build time by both the sitemap and indexing validation. */
export function publishedLocalizedUrl(locale: string, englishPath: string): string {
  return PUBLIC_ORIGIN + LOCALE_BASE + locale.toLowerCase() + (englishPath === '/' ? '/' : englishPath + '/')
}

/** Complete index contract for the build validator and deployed canary.
 * Every variant of a route gets the same alternate set, including itself.
 */
export function publishedLocaleIndex(
  englishUrls: readonly string[],
  localizedPaths: Readonly<Record<string, readonly string[]>> = PUBLISHED_LOCALIZED_PATHS,
) {
  type IndexedPage = { lang: string; alternatives: ReadonlyMap<string, string> }
  const base = PUBLIC_ORIGIN + LOCALE_BASE
  const errors: string[] = []
  const groups = new Map<string, Map<string, string>>()
  const pages = new Map<string, IndexedPage>()
  for (const url of englishUrls) {
    if (!url.startsWith(base) || !/^(?:[a-z0-9-]+\/)*$/.test(url.slice(base.length))) {
      errors.push('Invalid configured English URL: ' + url)
    } else if (pages.has(url)) {
      errors.push('Duplicate configured URL: ' + url)
    } else {
      pages.set(url, { lang: 'en', alternatives: new Map() })
    }
  }
  for (const [locale, paths] of Object.entries(localizedPaths)) {
    if (!/^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(locale) || locale === 'en') {
      errors.push('Invalid configured locale: ' + locale)
      continue
    }
    for (const path of paths) {
      if (!/^(?:\/|\/[a-z0-9-]+(?:\/[a-z0-9-]+)*)$/.test(path)) {
        errors.push('Invalid configured route: ' + path)
        continue
      }
      const english = base + (path === '/' ? '' : path.slice(1) + '/')
      const url = publishedLocalizedUrl(locale, path)
      if (!pages.has(english)) errors.push('Localized route has no published English page: ' + english)
      if (pages.has(url)) {
        errors.push('Duplicate configured URL: ' + url)
        continue
      }
      const group = groups.get(english) ?? new Map([['en', english], ['x-default', english]])
      group.set(locale, url)
      groups.set(english, group)
      pages.set(url, { lang: locale, alternatives: group })
    }
  }
  for (const [url, group] of groups) {
    if (pages.has(url)) pages.set(url, { lang: 'en', alternatives: group })
  }
  return { pages, errors }
}

/** Document-free alternates for the approved language pairs. */
export function approvedLanguageAlternates(canonical: string): readonly { hreflang: string; href: string }[] {
  const url = new URL(canonical)
  const route = parseLocalizedPath(url.pathname)
  if (url.origin !== PUBLIC_ORIGIN || !route || !hasPublishedLocale(route.path, route.locale)) return []
  const en = PUBLIC_ORIGIN + localizedPath(route.path, 'en')
  const locales = (Object.keys(PUBLISHED_LOCALIZED_PATHS) as Exclude<PageLocale, 'en'>[]).filter(locale => hasPublishedLocale(route.path, locale))
  if (!locales.length) return []
  return [{ hreflang: 'en', href: en }, ...locales
    .map(hreflang => ({ hreflang, href: publishedLocalizedUrl(hreflang, route.path) })), { hreflang: 'x-default', href: en }]
}

/** Public default English URLs remain stable and unprefixed. */
export function localizedPath(path: string, locale: PageLocale): string {
  const raw = path.split(/[?#]/, 1)[0] || '/'
  const trimmed = raw.replace(/^\/pdf-tools\//, '/').replace(/^\/(de|es)\//, '/')
  const segments = trimmed.split('/').filter(Boolean)
  if (segments.some(segment => segment === '.' || segment === '..' || /%2f|%5c|%2e/i.test(segment))) {
    throw new Error('Unsafe localized route')
  }
  return (locale === 'en' ? LOCALE_BASE : LOCALE_BASE + locale + '/') + (segments.length ? segments.join('/') + '/' : '')
}

/** Get the path and language from a public route, without altering user files. */
export function parseLocalizedPath(pathname: string): { locale: PageLocale; path: string } | null {
  if (pathname !== '/pdf-tools' && !pathname.startsWith(LOCALE_BASE)) return null
  if (pathname === '/pdf-tools') return { locale: 'en', path: '/' }
  const prefix = /^\/pdf-tools\/(de|es)(?=\/|$)/.exec(pathname)
  const locale = (prefix?.[1] ?? 'en') as PageLocale
  const base = prefix?.[0] ?? '/pdf-tools'
  const path = pathname.slice(base.length).replace(/\/$/, '') || '/'
  return { locale, path }
}

/** Only use after both localized pages have passed complete-content review. */
export function alternatesForApprovedPair(englishPath: string): readonly { hreflang: PageLocale; href: string }[] {
  const en = localizedPath(englishPath, 'en')
  const de = localizedPath(englishPath, 'de')
  return [
    { hreflang: 'en', href: 'https://akshat4112.github.io' + en },
    { hreflang: 'de', href: 'https://akshat4112.github.io' + de },
  ] as const
}
