import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { PUBLIC_PAGES, NOT_FOUND_META, SITE_URL } from '../src/lib/pageMetadata'
import { pageStructuredData, STRUCTURED_DATA_ID, type SchemaNode } from '../src/lib/structuredData'
import { TOOLS } from '../src/registry'

function expectPublicPageNode(graph: { '@graph': SchemaNode[] }, dir: string, canonical: string) {
  const pageNodes = graph['@graph'].filter(node => node['@type'] === 'WebPage' || node['@type'] === 'CollectionPage')
  if (dir === '.') {
    expect(pageNodes).toHaveLength(0)
    return
  }

  expect(pageNodes).toHaveLength(1)
  const [node] = pageNodes
  const isCollection = dir.startsWith('tools/') || dir === 'guides'
  const isTool = TOOLS.some(tool => tool.implemented && tool.route === `/${dir}`)
  expect(node).toMatchObject({
    '@type': isCollection ? 'CollectionPage' : 'WebPage',
    '@id': `${canonical}#webpage`,
    url: canonical,
    inLanguage: 'en',
    isPartOf: { '@id': `${SITE_URL}#website` },
    breadcrumb: { '@id': `${canonical}#breadcrumb` },
  })
  const breadcrumb = graph['@graph'].find(item => item['@id'] === `${canonical}#breadcrumb`)
  expect(breadcrumb?.['@type']).toBe('BreadcrumbList')
  const crumbs = breadcrumb?.itemListElement as Array<{ item: string }> | undefined
  expect(crumbs?.at(-1)?.item).toBe(canonical)
  if (isTool) {
    expect(node.mainEntity).toEqual({ '@id': `${canonical}#application` })
    expect(graph['@graph'].find(item => item['@id'] === `${canonical}#application`)).toMatchObject({
      '@type': 'WebApplication', url: canonical,
    })
  } else {
    expect(node).not.toHaveProperty('mainEntity')
  }
}

test('PT-SEO-006 schema: static and client graphs match all visible public routes', async ({ request, page }) => {
  test.setTimeout(120_000)
  for (const meta of [...PUBLIC_PAGES, { dir: '404.html', ...NOT_FOUND_META }]) {
    const path = meta.dir === '.' ? './' : meta.dir === '404.html' ? meta.dir : `${meta.dir}/`
    const html = await (await request.get(path)).text()
    const blocks = [...html.matchAll(/<script id="public-structured-data" type="application\/ld\+json">(.*?)<\/script>/g)]
    const expected = pageStructuredData(meta.canonical)
    expect(blocks).toHaveLength(expected ? 1 : 0)
    if (expected) {
      const built = JSON.parse(blocks[0][1])
      expectPublicPageNode(built, meta.dir, meta.canonical)
      expect(built).toEqual(expected)
    }
    await page.goto(path)
    const script = page.locator(`#${STRUCTURED_DATA_ID}`)
    await expect(script).toHaveCount(expected ? 1 : 0)
    if (!expected) continue
    const client = JSON.parse((await script.textContent())!)
    await expect(page.locator('head link[rel=canonical]')).toHaveAttribute('href', meta.canonical)
    expectPublicPageNode(client, meta.dir, meta.canonical)
    expect(client).toEqual(expected)
    const crumb = expected['@graph'].find(n => n['@type'] === 'BreadcrumbList')
    if (crumb) {
      const items = crumb.itemListElement as { name: string; item: string }[]
      const visible = page.getByRole('navigation', { name: 'Breadcrumb', exact: true })
      for (const item of items) await expect(visible).toContainText(item.name)
      await expect(visible.locator('[aria-current=page]')).toHaveText(items.at(-1)!.name)
    }
    for (const app of expected['@graph'].filter(n => n['@type'] === 'WebApplication')) {
      if (meta.dir !== '.') await expect(page.getByRole('heading', { level: 1, name: app.name as string, exact: true })).toBeVisible()
      await expect(page.locator('.folio-trust')).toContainText('Free forever')
    }
  }
})

test('PT-SEO-006 schema: SPA, history, selected files and unknown routes stay isolated', async ({ page }) => {
  await page.goto('./')
  const schema = page.locator(`#${STRUCTURED_DATA_ID}`)
  await page.locator('.fl-quick-card').filter({ hasText: 'Merge PDF' }).click()
  await expect.poll(() => schema.textContent()).toContain('Merge PDF')
  const before = await schema.textContent()
  await page.locator('input[type=file]').setInputFiles({ name: 'private-schema-canary.pdf', mimeType: 'application/pdf', buffer: await readFile('../fixtures/pdf/F-001-plain-text-3p.pdf') })
  await expect(page.locator('.file-row')).toHaveCount(1)
  expect(await schema.textContent()).toBe(before)
  await page.getByRole('navigation', { name: 'Breadcrumb', exact: true }).getByRole('link', { name: 'Organize PDF pages', exact: true }).click()
  await expect.poll(() => schema.textContent()).not.toBe(before)
  expect(await schema.textContent()).not.toContain('private-schema-canary')
  await page.goBack(); await expect.poll(() => schema.textContent()).toBe(before)
  await page.goBack(); await expect.poll(() => schema.textContent()).toContain('WebSite')
  await page.goto('missing-schema-route?file=private-schema-canary.pdf#private')
  await expect(schema).toHaveCount(0)
})
