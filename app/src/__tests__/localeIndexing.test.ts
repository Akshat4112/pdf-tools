import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { verifyLocaleIndexing } from '../../../scripts/verify-locale-indexing.mjs'
import { SITE_URL } from '../lib/pageMetadata.ts'

const english = SITE_URL + 'merge/'
const german = SITE_URL + 'de/merge/'
const spanish = SITE_URL + 'es/merge/'
const localizedPaths = { de: ['/merge'], es: ['/merge'] }
const page = (lang: string, canonical: string, pairs: [string, string][], body = '') => `<!doctype html>
<html lang="${lang}"><head><link href="${canonical}" rel=canonical>
${pairs.map(([locale, url]) => `<link href='${url}' hreflang='${locale}' rel='alternate'>`).join('\n')}
</head><body>${body}</body></html>`

function fixture(options: { omitSpanishLink?: boolean; omitSpanishPage?: boolean; wrongEnglishAlternate?: boolean; onlyBodyEnglishLink?: boolean; wrongLang?: boolean; duplicateEnglish?: boolean; unapprovedSpanishRoute?: boolean } = {}) {
  const dist = mkdtempSync(join(tmpdir(), 'locale-indexing-fixture-'))
  const variants: [string, string][] = [['en', english], ['de', german], ['es', spanish], ['x-default', english]]
  const write = (route: string, html: string) => {
    mkdirSync(join(dist, route), { recursive: true })
    writeFileSync(join(dist, route, 'index.html'), html)
  }
  try {
    let germanLinks = variants.map(([locale, url]): [string, string] =>
      [locale, locale === 'en' && options.wrongEnglishAlternate ? SITE_URL + 'split/' : url])
    if (options.onlyBodyEnglishLink) germanLinks = germanLinks.filter(([locale]) => locale !== 'en')
    if (options.duplicateEnglish) germanLinks.push(['en', english])
    write('merge', page('en', english, variants))
    write('de/merge', page('de', german, germanLinks, `<a href="${english}">English</a><link rel="alternate" hreflang="en" href="${english}">`))
    if (!options.omitSpanishPage) write('es/merge', page(options.wrongLang ? 'en' : 'es', spanish, variants))
    const urls = options.omitSpanishLink ? [english, german] : [english, german, spanish]
    if (options.unapprovedSpanishRoute) urls.push(SITE_URL + 'es/split/')
    writeFileSync(join(dist, 'sitemap.xml'), `<urlset>${urls.map(url => `<url><loc>${url}</loc></url>`).join('')}</urlset>`)
    return verifyLocaleIndexing(dist, { englishUrls: [english], localizedPaths })
  } finally { rmSync(dist, { recursive: true, force: true }) }
}

describe('published language indexing', () => {
  it('accepts a complete three-language group with the same exact head links', () => {
    expect(fixture()).toEqual({ pageCount: 3, germanPageCount: 1, errors: [] })
  })
  it('rejects advertised Spanish URLs missing from the sitemap or disk', () => {
    expect(fixture({ omitSpanishLink: true }).errors).toContain('Approved URL missing from sitemap: ' + spanish)
    expect(fixture({ omitSpanishPage: true }).errors).toContain('Missing: es/merge/index.html')
  })
  it('rejects a wrong reciprocal English link even when the expected URL appears in the body and x-default', () => {
    const { errors } = fixture({ wrongEnglishAlternate: true })
    expect(errors).toContain('Unexpected or duplicate hreflang pair: en -> ' + SITE_URL + 'split/ from ' + german)
    expect(errors).toContain('Missing hreflang pair: en -> ' + english + ' from ' + german)
  })
  it('does not count a real alternate element outside the head', () => {
    expect(fixture({ onlyBodyEnglishLink: true }).errors).toContain('Missing hreflang pair: en -> ' + english + ' from ' + german)
  })
  it('rejects duplicates, a wrong HTML language, and unapproved sitemap routes', () => {
    const { errors } = fixture({ duplicateEnglish: true, wrongLang: true, unapprovedSpanishRoute: true })
    expect(errors).toContain('Unexpected or duplicate hreflang pair: en -> ' + english + ' from ' + german)
    expect(errors).toContain('Wrong HTML lang (en): ' + spanish)
    expect(errors).toContain('Unapproved sitemap URL: ' + SITE_URL + 'es/split/')
  })
})
