#!/usr/bin/env node
/** Verify the post-build sitemap, static documents and exact head alternates. */
import { readFileSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PUBLISHED_LOCALIZED_PATHS, publishedLocaleIndex } from '../app/src/lib/localizedRoutes.ts'
import { PUBLIC_PAGES, SITE_URL } from '../app/src/lib/pageMetadata.ts'

const decode = value => value.replace(/&amp;/g, '&')
const TAG_ATTRIBUTES = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g

function attributes(tag) {
  const values = new Map()
  for (const [, name, double, single, plain] of tag.matchAll(TAG_ATTRIBUTES)) {
    const key = name.toLowerCase()
    // Ambiguous duplicates are invalid, not a way to conceal a mismatched URL.
    values.set(key, values.has(key) ? null : decode(double ?? single ?? plain ?? ''))
  }
  return values
}

function headMetadata(html) {
  const markup = html.replace(/<!--[\s\S]*?-->|<(script|style|template|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
  const lang = attributes(markup.match(/<html\b([^>]*)>/i)?.[1] ?? '').get('lang')
  const head = markup.match(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i)?.[1] ?? ''
  const canonicals = []
  const alternatives = []
  for (const [, raw] of head.matchAll(/<link\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    const link = attributes(raw)
    const rel = link.get('rel')?.toLowerCase().split(/\s+/) ?? []
    if (rel.includes('canonical')) canonicals.push(link.get('href'))
    if (link.has('hreflang')) alternatives.push([rel.includes('alternate') ? link.get('hreflang') : null, link.get('href')])
  }
  return { lang, canonicals, alternatives }
}

export function verifyLocaleIndexing(dist, {
  englishUrls = PUBLIC_PAGES.map(page => page.canonical),
  localizedPaths = PUBLISHED_LOCALIZED_PATHS,
} = {}) {
  const { pages: expected, errors } = publishedLocaleIndex(englishUrls, localizedPaths)
  const read = path => {
    const file = join(dist, path)
    if (!existsSync(file)) { errors.push('Missing: ' + path); return '' }
    return readFileSync(file, 'utf8')
  }
  const sitemap = read('sitemap.xml')
  const urls = [...sitemap.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map(([, value]) => decode(value))
  const listed = new Set(urls)
  if (!urls.length) errors.push('No sitemap URLs')
  if (listed.size !== urls.length) errors.push('Duplicate sitemap URLs')

  for (const url of listed) {
    if (!expected.has(url)) errors.push('Unapproved sitemap URL: ' + url)
  }
  for (const [url, page] of expected) {
    if (!listed.has(url)) errors.push('Approved URL missing from sitemap: ' + url)
    const relative = url.slice(SITE_URL.length)
    const html = read(relative + 'index.html')
    if (!html) continue
    const { lang, canonicals, alternatives } = headMetadata(html)
    if (lang !== page.lang) errors.push('Wrong HTML lang (' + (lang ?? 'missing') + '): ' + url)
    if (canonicals.length !== 1 || canonicals[0] !== url) errors.push('Canonical mismatch: ' + url)
    const pending = new Map(page.alternatives)
    for (const [locale, href] of alternatives) {
      if (!listed.has(href)) errors.push('Unshipped hreflang destination: ' + (href ?? 'missing') + ' from ' + url)
      if (!pending.has(locale) || pending.get(locale) !== href) {
        errors.push('Unexpected or duplicate hreflang pair: ' + (locale ?? 'missing') + ' -> ' + (href ?? 'missing') + ' from ' + url)
      } else {
        pending.delete(locale)
      }
    }
    // Every approved variant must have the complete *same* set in its head.
    // That proves self-links and exact reciprocity across the group.
    for (const [locale, href] of pending) errors.push('Missing hreflang pair: ' + locale + ' -> ' + href + ' from ' + url)
  }
  return {
    pageCount: urls.length,
    germanPageCount: urls.filter(url => url.startsWith(SITE_URL + 'de/')).length,
    errors,
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const result = verifyLocaleIndexing(resolve(process.argv[2] ?? 'app/dist'))
  console.log(JSON.stringify(result, null, 2))
  if (result.errors.length) process.exitCode = 1
}
