import { guideByPath, isGuidePath } from '../lib/guideCatalog'
import { GUIDE_INDEX_META, guidePageMeta, infoPageMeta } from '../lib/pageMetadata'
import { hubByPath } from '../lib/categoryHubs'
import { hubPageMeta } from '../lib/pageMetadata'
/**
 * Path-based router — PT-UX-004 (replaces the PT-CORE-002 interim hash router).
 *
 * Serves real URLs under /pdf-tools/:
 *   /pdf-tools/          -> catalog
 *   /pdf-tools/merge     -> tool entry page (any registry route)
 *   anything else        -> NotFound (client 404)
 *
 * Because GitHub Pages project sites have no SPA rewrite, the build emits a
 * prerendered static HTML entry page per route (vite-plugin-prerender in
 * vite.config.ts) plus 404.html — deep links and refreshes hit real files.
 * Client-side navigation intercepts same-origin <a> clicks so moving between
 * pages doesn't reload the app; applyMeta keeps <title>/canonical in sync.
 */

import { useEffect, useState } from 'react'
import { toolByRoute } from '../registry'
import { hasGermanPage, hasPublishedLocale, localizedPath, parseLocalizedPath, type PageLocale } from '../lib/localizedRoutes'
import { GERMAN_CATALOG_META } from '../lib/germanCatalogMeta'
import { GERMAN_MERGE_META } from '../lib/germanMergeMeta'
import { GERMAN_SPLIT_META } from '../lib/germanSplitMeta'
import { GERMAN_ROTATE_META } from '../lib/germanRotateMeta'
import { GERMAN_DELETE_META } from '../lib/germanDeleteMeta'
import { GERMAN_EXTRACT_META } from '../lib/germanExtractMeta'
import { GERMAN_ORGANIZE_META } from '../lib/germanOrganizeMeta'
import { GERMAN_IMAGES_TO_PDF_META } from '../lib/germanImagesToPdfMeta'
import { GERMAN_PDF_TO_JPG_META } from '../lib/germanPdfToJpgMeta'
import { loadLocale, setLocale } from '../i18n'
import { spanishMeta } from '../lib/spanishPilot'
import { applyMeta, CATALOG_META, NOT_FOUND_META, SITE_BASE, toolPageMeta } from '../lib/seo'

export interface Route {
  /** 'catalog', a tool id, or 'not-found' */
  name: 'catalog' | 'not-found' | string
  /** the pathname this route was parsed from (for diagnostics/tests) */
  path: string
  /** Indexable German page only after a physical translated HTML entry exists. */
  locale?: PageLocale
}

/** Site base path with trailing slash stripped for matching: '/pdf-tools'. */
const BASE = SITE_BASE.replace(/\/$/, '')

/** Strip <base>/prefix and leading slash: '/pdf-tools/merge' -> '/merge'. */
export function routePathOf(pathname: string): string {
  let p = pathname
  // Only strip the actual project prefix; never absorb sibling paths such as /pdf-tools-extra.
  if (p === BASE) p = '/'
  else if (p.startsWith(`${BASE}/`)) p = p.slice(BASE.length)
  if (!p.startsWith('/')) p = `/${p}`
  // ignore trailing slashes except for the bare base
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1)
  return p
}

/** Parse a pathname into a Route (pure — unit tested). */
export function parsePath(pathname: string): Route {
  const localized = parseLocalizedPath(pathname)
  // Only the authored catalog, Merge and Split workflows are shipped. Other routes
  // must remain not-found until their translated HTML files are published.
  if (localized && localized.locale !== 'en') {
    if (localized.path === '/') return { name: 'catalog', path: '/', locale: localized.locale }
    const approved = hasPublishedLocale(localized.path, localized.locale) ? toolByRoute(localized.path) : null
    if (approved) return { name: approved.id, path: localized.path, locale: localized.locale }
    return { name: 'not-found', path: pathname }
  }
  const p = routePathOf(pathname)
  if (p === '/' || p === '') return { name: 'catalog', path: p }
  if (isGuidePath(p) || infoPageMeta(p)) return { name: 'guide', path: p }
  if (hubByPath(p)) return { name: 'category', path: p }
  const tool = toolByRoute(p)
  if (tool) return { name: tool.id, path: p }
  return { name: 'not-found', path: p }
}

/** Absolute href for a route path, e.g. '/merge' -> '/pdf-tools/merge'. */
export function href(path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`
  return `${BASE}${clean === '/' ? '/' : clean}`
}

/** Metadata for a route (pure — used by router + prerender plugin + tests). */
export function metaForRoute(route: Route): typeof CATALOG_META {
  if (route.locale === 'es') return spanishMeta(route.path) ?? NOT_FOUND_META
  if (route.name === 'catalog' && route.locale === 'de') return GERMAN_CATALOG_META
  if (route.name === 'merge' && route.locale === 'de') return GERMAN_MERGE_META
  if (route.name === 'split' && route.locale === 'de') return GERMAN_SPLIT_META
  if (route.name === 'rotate' && route.locale === 'de') return GERMAN_ROTATE_META
  if (route.name === 'delete-pages' && route.locale === 'de') return GERMAN_DELETE_META
  if (route.name === 'extract-pages' && route.locale === 'de') return GERMAN_EXTRACT_META
  if (route.name === 'organize' && route.locale === 'de') return GERMAN_ORGANIZE_META
  if (route.name === 'images-to-pdf' && route.locale === 'de') return GERMAN_IMAGES_TO_PDF_META
  if (route.name === 'pdf-to-jpg' && route.locale === 'de') return GERMAN_PDF_TO_JPG_META
  if (route.name === 'catalog') return CATALOG_META
  if (route.name === 'not-found') return NOT_FOUND_META
  const info = infoPageMeta(route.path)
  if (info) return info
  if (route.path === '/guides') return GUIDE_INDEX_META
  const guide = guideByPath(route.path)
  if (guide) return guidePageMeta(guide)
  const hub = hubByPath(route.path)
  if (hub) return hubPageMeta(hub)
  const tool = toolByRoute(route.path)
  return tool ? toolPageMeta(tool) : NOT_FOUND_META
}

/**
 * Router hook: path-based, history API. Intercepts same-origin link clicks
 * so in-app navigation doesn't trigger a full page load; popstate handles
 * back/forward and initial deep links load via prerendered pages.
 */
export function usePathRoute(): [Route, (path: string) => void] {
  const [route, setRoute] = useState<Route>(() =>
    typeof window === 'undefined' ? { name: 'catalog', path: '/' } : parsePath(window.location.pathname),
  )

  useEffect(() => {
    const sync = () => {
      const next = parsePath(window.location.pathname)
      const pathname = window.location.pathname
      const locale = next.locale ?? 'en'
      const apply = () => {
        if (window.location.pathname !== pathname) return
        setLocale(locale)
        setRoute(next)
      }
      const pending = loadLocale(locale)
      if (pending) void pending.then(apply, () => window.location.pathname === pathname && window.location.reload())
      else apply()
    }
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])

  // keep document metadata in sync with the active route (PT-UX-004)
  useEffect(() => {
    applyMeta(metaForRoute(route))
  }, [route])

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return
      const anchor = (e.target as HTMLElement | null)?.closest?.('a')
      if (!anchor) return
      const url = new URL(anchor.href, window.location.href)
      if (url.origin !== window.location.origin) return
      // Native fragment navigation must scroll to homepage sections.
      if (url.hash) return
      const localized = parseLocalizedPath(url.pathname)
      if (!localized || !hasPublishedLocale(localized.path, localized.locale)) return
      const path = localized.path
      // only intercept registry routes + the catalog; let real files
      // (assets, sitemap.xml, robots.txt) and unknown paths behave normally
      const isCatalog = path === '/' || path === ''
      const isTool = Boolean(toolByRoute(path))
      if (!isCatalog && !isTool && !hubByPath(path) && !isGuidePath(path) && !infoPageMeta(path)) return
      e.preventDefault()
      const next = localized.locale !== 'en' ? localizedPath(path, localized.locale) : `${SITE_BASE}${path === '/' ? '' : path.replace(/^\//, '')}`
      if (next !== window.location.pathname) window.history.pushState({}, '', next)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [])

  const navigate = (path: string) => {
    const next = href(path)
    window.history.pushState({}, '', next)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }

  return [route, navigate]
}

/** Switch approved URL pairs without remounting the active tool workspace. */
let switchGeneration = 0
export function switchPageLocale(locale: PageLocale): boolean {
  const generation = ++switchGeneration
  const pathname = window.location.pathname
  const current = parseLocalizedPath(pathname)
  if (!current || !hasGermanPage(current.path) || !hasPublishedLocale(current.path, locale)) return false
  const next = localizedPath(current.path, locale)
  const apply = () => {
    if (generation !== switchGeneration || window.location.pathname !== pathname) return
    if (pathname !== next) window.history.pushState({}, '', next)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }
  const pending = loadLocale(locale)
  if (pending) void pending.then(apply, () => { if (generation === switchGeneration) window.dispatchEvent(new Event('locale-load-error')) })
  else apply()
  return true
}
