import { describe, it, expect } from 'vitest'
import { PUBLIC_PAGES, SITE_URL, NOT_FOUND_META, withPageMetadata } from '../lib/pageMetadata'
import { pageStructuredData, serializeStructuredData, structuredDataScript } from '../lib/structuredData'

describe('public structured data', () => {
  it('allows exact public canonicals only, never file/query/fragment state', () => {
    for (const page of PUBLIC_PAGES) expect(pageStructuredData(page.canonical)).not.toBeNull()
    for (const url of [NOT_FOUND_META.canonical, `${SITE_URL}missing/`, `${SITE_URL}?file=private.pdf`, `${SITE_URL}merge/#private`, SITE_URL.slice(0, -1)]) expect(pageStructuredData(url)).toBeNull()
  })
  it('links each English entry to the breadcrumb and app that belong to its own canonical URL', () => {
    const examples = [
      { path: 'merge/', type: 'WebPage', application: true },
      { path: 'tools/organize/', type: 'CollectionPage', application: false },
      { path: 'guides/', type: 'CollectionPage', application: false },
      { path: 'help/', type: 'WebPage', application: false },
    ] as const
    for (const { path, type, application } of examples) {
      const canonical = `${SITE_URL}${path}`
      const graph = pageStructuredData(canonical)!['@graph']
      const node = graph.find(node => node['@id'] === `${canonical}#webpage`)
      expect(node).toMatchObject({
        '@type': type, url: canonical, inLanguage: 'en',
        isPartOf: { '@id': `${SITE_URL}#website` },
        breadcrumb: { '@id': `${canonical}#breadcrumb` },
      })
      const breadcrumb = graph.find(item => item['@id'] === `${canonical}#breadcrumb`)
      expect(breadcrumb?.['@type']).toBe('BreadcrumbList')
      if (application) {
        expect(node?.mainEntity).toEqual({ '@id': `${canonical}#application` })
        expect(graph.find(item => item['@id'] === `${canonical}#application`)).toMatchObject({
          '@type': 'WebApplication', url: canonical,
        })
      } else {
        expect(node).not.toHaveProperty('mainEntity')
      }
    }
  })
  it('uses real free/license data without unsupported ratings or certifications', () => {
    for (const page of PUBLIC_PAGES) {
      const data = pageStructuredData(page.canonical)!
      for (const app of data['@graph'].filter(n => n['@type'] === 'WebApplication')) {
        expect(app.isAccessibleForFree).toBe(true); expect(app.offers).toEqual({ '@type': 'Offer', price: 0 })
        expect(app.license).toBe('https://github.com/Akshat4112/pdf-tools/blob/main/LICENSE')
      }
      expect(JSON.stringify(data)).not.toMatch(/"(?:aggregateRating|review|certification|potentialAction)"\s*:/)
      const crumbs = data['@graph'].find(n => n['@type'] === 'BreadcrumbList')
      if (crumbs) {
        const items = crumbs.itemListElement as { position: number; item: string }[]
        expect(items.length).toBeGreaterThanOrEqual(2)
        expect(items.map(i => i.position)).toEqual(items.map((_, i) => i + 1))
        for (const item of items) expect(PUBLIC_PAGES.some(p => p.canonical === item.item)).toBe(true)
      }
    }
  })
  it('safely serializes script delimiters and preserves JSON meaning', () => {
    const input = { name: '</script><script>alert("x")</script>&\u2028\u2029' }
    const text = serializeStructuredData(input)
    expect(text).not.toMatch(/[<>&\u2028\u2029]/); expect(JSON.parse(text)).toEqual(input)
  })
  it('replaces stale schema and excludes caller-supplied titles from public JSON', () => {
    const meta = { ...PUBLIC_PAGES[0], title: 'private-canary.pdf' }
    const once = withPageMetadata('<head><title>Old</title></head>', meta).replace('</head>', `${structuredDataScript(meta.canonical)}\n</head>`)
    const twice = withPageMetadata(once, meta).replace('</head>', `${structuredDataScript(meta.canonical)}\n</head>`)
    expect(twice.match(/id="public-structured-data"/g)).toHaveLength(1)
    const json = twice.match(/type="application\/ld\+json">(.*?)<\/script>/)![1]
    expect(json).not.toContain('private-canary')
    expect(withPageMetadata(twice, NOT_FOUND_META).replace(/<script[^>]+id="public-structured-data"[^>]*>[\s\S]*?<\/script>/, '')).not.toContain('public-structured-data')
  })
})
