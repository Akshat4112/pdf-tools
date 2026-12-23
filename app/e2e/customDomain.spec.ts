import { test, expect } from '@playwright/test'
import { CUSTOM_DOMAIN, SITE_URL } from '../src/lib/siteConfig'

test('dedicated domain navigation uses the root, including approved localized links', async ({ page }) => {
  test.skip(!CUSTOM_DOMAIN, 'Run on dedicated-domain build')
  await page.goto('')
  await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute('href', SITE_URL)
  await page.goto('merge/')
  await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute('href', SITE_URL + 'merge/')
  await page.goto('de/merge/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute('href', SITE_URL + 'de/merge/')
  await page.goto('es/split/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute('href', SITE_URL + 'es/split/')
  await expect(page.locator('a[href^="/pdf-tools/"]')).toHaveCount(0)
})
