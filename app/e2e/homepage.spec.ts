import { test, expect, type Locator, type Page } from '@playwright/test'

const quickTools = [
  { title: 'Merge PDF', route: 'merge' },
  { title: 'Split PDF', route: 'split' },
  { title: 'Images to PDF', heading: 'JPG/PNG to PDF', route: 'images-to-pdf' },
  { title: 'Fill PDF Forms', route: 'fill-forms' },
]

async function expectWholeControlOnFirstScreen(page: Page, locator: Locator, label: string) {
  await expect(locator, label).toBeVisible()
  await expect(locator, label).toBeInViewport({ ratio: 1 })
  const box = await locator.boundingBox()
  expect(box, label).not.toBeNull()
  expect(box!.x, label).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width, label).toBeLessThanOrEqual(390)
  expect(box!.y, label).toBeGreaterThanOrEqual(0)
  expect(box!.y + box!.height, label).toBeLessThanOrEqual(844)
  expect(await page.evaluate(() => [innerWidth, innerHeight, scrollX, scrollY]), label).toEqual([390, 844, 0, 0])
}

test('homepage retains desktop messaging, trust and catalog navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'PDF tools that work in your browser.' })).toBeVisible()
  await expect(page.locator('.fl-hero-actions').getByRole('link', { name: /View source code/ })).toHaveCount(0)
  await expect(page.getByText('Free forever for local tools')).toBeVisible()
  await expect(page.getByText(/Loading the site and its assets still connects to GitHub Pages/)).toBeVisible()
  await expect(page.locator('.fl-quick-card')).toHaveCount(4)
  await page.getByRole('link', { name: /Explore all PDF tools/ }).click()
  await expect(page.locator('#tool-catalog')).toBeInViewport()
  await expect(page.getByRole('link', { name: 'Open Organize PDF', exact: true })).toBeVisible()
})

test('mobile homepage shows the entire search control and all four quick actions before any interaction', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./')
  const search = page.getByRole('searchbox', { name: 'Search tools' })
  const quick = page.locator('.fl-quick-card')
  await expect(search).toHaveCount(1)
  await expect(quick).toHaveCount(4)
  await expectWholeControlOnFirstScreen(page, page.locator('.catalog .search-box'), 'search control')
  await expectWholeControlOnFirstScreen(page, search, 'search input')
  await expect(page.getByText('Files processed in your browser', { exact: true })).toBeInViewport({ ratio: 1 })
  for (const { title, route } of quickTools) {
    const link = quick.filter({ hasText: title })
    await expect(link).toHaveAttribute('href', `/pdf-tools/${route}`)
    await expectWholeControlOnFirstScreen(page, link, title)
  }
  await expect(page.locator('.fl-fine-print')).not.toBeInViewport()

  await quick.first().focus()
  for (const link of await quick.all()) {
    await expect(link).toBeFocused()
    await expect(link).toHaveCSS('outline-style', 'solid')
    await page.keyboard.press('Tab')
  }
  await expect(search).toBeFocused()
  await expect(page.locator('.catalog .search-box')).toHaveCSS('outline-style', 'solid')
  await page.getByRole('heading', { name: 'PDF tools that work in your browser.' }).click()
  await page.keyboard.press('/')
  await expect(search).toBeFocused()
  await search.fill('organize')
  await expect(page.getByRole('link', { name: 'Open Organize PDF', exact: true })).toBeVisible()
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await search.fill('organize')
  const result = page.locator('#catalog-results').getByRole('link', { name: 'Open Organize PDF', exact: true })
  await expect(result).toHaveAttribute('href', '/pdf-tools/organize')
  await result.click()
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'Organize PDF' })).toBeVisible()
})

for (const { title, route, heading } of quickTools) {
  test(`mobile homepage opens ${title} directly without initial scrolling`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('./')
    const link = page.locator('.fl-quick-card').filter({ hasText: title })
    await expectWholeControlOnFirstScreen(page, link, title)
    await link.click()
    await expect(page).toHaveURL(new RegExp(`/pdf-tools/${route}/?$`))
    await expect(page.getByRole('main').getByRole('heading', { name: heading ?? title, level: 1, exact: true })).toBeVisible()
  })
}

test('homepage reflows without horizontal overflow or inaccessible featured links', async ({ page }) => {
  await page.goto('./')
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await expect(page.getByRole('heading', { name: 'Popular PDF tasks' })).toBeVisible()
      for (const anchor of await page.locator('.fl-quick-card').all()) {
        const size = await anchor.boundingBox()
        expect(size).not.toBeNull()
        expect(size!.width).toBeGreaterThanOrEqual(44)
        expect(size!.height).toBeGreaterThanOrEqual(44)
        expect(size!.x).toBeGreaterThanOrEqual(0)
        expect(size!.x + size!.width).toBeLessThanOrEqual(width + 1)
      }
    }
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('.fl-hero')).toBeVisible()
})
