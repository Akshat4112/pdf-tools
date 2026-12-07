import { existsSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import { TOOLS } from '../src/registry'
import { SITE_URL } from '../src/lib/pageMetadata'

const approvedGermanTools = ['merge', 'split', 'rotate', 'delete-pages', 'extract-pages', 'organize', 'images-to-pdf', 'pdf-to-jpg'] as const

test('PT-SEO-010: German catalog and eight approved tool routes appear in the sitemap', async ({ page, request }) => {
  const response = await request.get('de/')
  expect(response.status()).toBe(200)
  const html = await response.text()
  expect(html).toContain('<html lang="de">')
  expect(html).toContain(`<link rel="canonical" href="${SITE_URL}de/"`)
  expect(html).toContain(`hreflang="en" href="${SITE_URL}"`)
  expect(html).toContain(`hreflang="de" href="${SITE_URL}de/"`)
  expect(html).toContain('Verfügbare PDF-Werkzeuge')
  expect(html).toContain('<noscript>')

  const enHtml = await (await request.get('./')).text()
  expect(enHtml).toContain(`hreflang="de" href="${SITE_URL}de/"`)
  expect(enHtml).toContain(`<link rel="canonical" href="${SITE_URL}"`)
  const sitemap = await (await request.get('sitemap.xml')).text()
  const germanSitemapUrls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)]
    .map(match => match[1]).filter(url => url.startsWith(SITE_URL + 'de/'))
  expect(germanSitemapUrls.sort()).toEqual([SITE_URL + 'de/', ...approvedGermanTools.map(tool => SITE_URL + 'de/' + tool + '/')].sort())

  await page.goto('de/')
  await expect(page.getByRole('heading', { name: 'PDF-Tools direkt im Browser verwenden' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(page.locator('select[aria-label="Sprache"]')).toHaveValue('de')
  await expect(page.locator('.hub-tool-list a')).toHaveCount(TOOLS.filter(tool => tool.implemented).length)
  await page.locator('select[aria-label="Sprache"]').selectOption('en')
  await expect(page).toHaveURL('http://127.0.0.1:4178/pdf-tools/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
})

test('PT-SEO-010: all eight approved tool pairs have exact reciprocal metadata, with no untranslated German routes', async ({ request, page, baseURL }) => {
  for (const tool of approvedGermanTools) {
    expect(existsSync(`dist/de/${tool}/index.html`), tool).toBe(true)
    const enUrl = SITE_URL + tool + '/'
    const deUrl = SITE_URL + 'de/' + tool + '/'
    for (const [locale, url, route] of [['en', enUrl, tool + '/'], ['de', deUrl, 'de/' + tool + '/']] as const) {
      const response = await request.get(route)
      expect(response.status(), url).toBe(200)
      const html = await response.text()
      expect(html).toContain(`<html lang="${locale}">`)
      expect(html).toContain(`<link rel="canonical" href="${url}"`)
      expect(html).toContain(`hreflang="en" href="${enUrl}"`)
      expect(html).toContain(`hreflang="de" href="${deUrl}"`)
    }
  }
  // Vite may serve a successful SPA fallback, so verify actual build files.
  for (const route of ['pdf-to-png', 'reader', 'page-numbers', 'watermark', 'pdf-to-text', 'doc-info', 'privacy', 'help', 'limitations', 'trust']) {
    expect(existsSync(`dist/de/${route}/index.html`), route).toBe(false)
  }
  await page.goto('./')
  await page.locator('select[aria-label="Language"]').selectOption('de')
  await expect(page).toHaveURL(new URL('de/', baseURL).toString())
  await expect(page.getByRole('heading', { name: 'PDF-Tools direkt im Browser verwenden' })).toBeVisible()
})

test('PT-SEO-010: SPA navigation replaces catalog alternatives with the tool pair', async ({ page }) => {
  await page.goto('./')
  await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(4)
  await page.locator('.fl-quick-card').first().click()
  await expect(page).toHaveURL(/\/pdf-tools\/merge\/?$/)
  await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(4)
  await expect(page.locator('link[rel="alternate"][hreflang="de"]')).toHaveAttribute('href', `${SITE_URL}de/merge/`)
  await page.locator('.related-tools a[href="/pdf-tools/split/"]').click()
  await expect(page.locator('link[rel="alternate"][hreflang="de"]')).toHaveAttribute('href', `${SITE_URL}de/split/`)
  await page.locator('.related-tools a[href="/pdf-tools/rotate/"]').click()
  await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(3)
  await expect(page.locator('link[rel="alternate"][hreflang="de"]')).toHaveAttribute('href', `${SITE_URL}de/rotate/`)
})
