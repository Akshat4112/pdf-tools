import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const root = 'prototypes/redaction-review'
async function mount(page: Page, mode: 'default' | 'held' | 'throw' | 'success-shaped' = 'default') {
  await page.setContent((await readFile(root + '/index.html', 'utf8')).replace(/<script[^>]*><\/script>/, ''))
  const source = 'data:text/javascript;base64,' + (await readFile(root + '/review.js')).toString('base64')
  await page.evaluate(async ({ source, mode }) => {
    const { mountReview } = await import(source)
    const w = window as Window & { release?: () => void; aborted?: boolean }
    if (mode === 'default') mountReview(document)
    else if (mode === 'throw') mountReview(document, async () => { throw Error('A synthetic failure') })
    else if (mode === 'success-shaped') mountReview(document, async () => ({ verified: true, output: 'untrusted synthetic adapter result' }))
    else mountReview(document, (signal: AbortSignal) => {
      signal.addEventListener('abort', () => { w.aborted = true })
      return new Promise<void>(resolve => { w.release = resolve })
    })
  }, { source, mode })
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const outputMissing = async (page: Page) => {
  await expect(page.locator('a[download], input[type=file], [data-output]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Download/ })).toHaveCount(0)
}
async function request(page: Page) {
  await button(page, 'Review and apply to a copy').press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(button(page, 'Back to review')).toBeFocused()
  await expect(button(page, 'Confirm request for a new copy')).toBeDisabled()
  await page.getByRole('checkbox').press('Space')
  await button(page, 'Confirm request for a new copy').press('Enter')
}

test('keyboard adds, reviews, removes and undoes pending marks without hiding source text', async ({page}) => {
  await mount(page)
  await expect(button(page, 'Review and apply to a copy')).toBeDisabled()
  await page.getByLabel('Left').focus()
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Top')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Width')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Height')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(button(page, 'Add pending mark')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Pending marks' })).toBeFocused()
  await expect(page.locator('#marks rect')).toHaveAttribute('fill', 'none')
  await expect(page.locator('#marks rect')).toHaveAttribute('stroke-dasharray', '7 4')
  await expect(page.getByText('Example name: Casey Test')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await button(page, 'Remove mark 1').press('Enter')
  await expect(page.locator('#marks rect')).toHaveCount(0)
  await button(page, 'Undo last change').press('Enter')
  await expect(page.getByText(/Mark 1, pending:/)).toBeVisible()
  await button(page, 'Undo last change').press('Enter')
  await expect(button(page, 'Undo last change')).toBeDisabled()
  await expect(page.getByRole('heading', { name: 'Pending marks' })).toBeFocused()
  await page.getByLabel('Left').fill('390')
  await button(page, 'Add pending mark').press('Enter')
  await expect(page.getByRole('status')).toContainText('outside the sample page')
  await expect(button(page, 'Review and apply to a copy')).toBeDisabled()
  await outputMissing(page)
})

test('dialog requires separate acknowledgement, Escape returns focus, refusal never offers a copy', async ({page}) => {
  await mount(page)
  await button(page, 'Add pending mark').press('Enter')
  await button(page, 'Review and apply to a copy').press('Enter')
  await expect(page.getByRole('dialog')).toContainText('The original would stay unchanged')
  await expect(page.getByRole('dialog')).toContainText('lose selectable text')
  await page.getByRole('checkbox').press('Space')
  await expect(button(page, 'Confirm request for a new copy')).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await expect(button(page, 'Review and apply to a copy')).toBeFocused()
  await button(page, 'Review and apply to a copy').press('Enter')
  await expect(page.getByRole('checkbox')).not.toBeChecked()
  await button(page, 'Back to review').press('Enter')
  await expect(button(page, 'Review and apply to a copy')).toBeFocused()
  await expect(page.locator('#marks rect')).toHaveCount(1)
  await request(page)
  await expect(page.getByRole('status')).toContainText('Request refused')
  await expect(page.getByRole('status')).toContainText('no copy was created')
  await outputMissing(page)
})

test('cancellation keeps pending marks and ignores a late completion', async ({page}) => {
  await mount(page, 'held')
  await button(page, 'Add pending mark').press('Enter')
  await request(page)
  await expect(button(page, 'Cancel request')).toBeFocused()
  await button(page, 'Cancel request').press('Enter')
  await page.evaluate(async () => { (window as Window & { release?: () => void }).release?.(); await Promise.resolve() })
  expect(await page.evaluate(() => (window as Window & { aborted?: boolean }).aborted)).toBe(true)
  await expect(page.getByRole('status')).toContainText('Request cancelled. Pending marks remain.')
  await expect(page.locator('#marks rect')).toHaveCount(1)
  await expect(button(page, 'Review and apply to a copy')).toBeFocused()
  await outputMissing(page)
})

test('adapter error fails closed without displaying its details', async ({page}, testInfo) => {
  await mount(page, 'throw')
  await button(page, 'Add pending mark').press('Enter')
  await request(page)
  await expect(page.getByRole('status')).toContainText('Request refused')
  await expect(page.getByRole('status')).not.toContainText('A synthetic failure')
  await outputMissing(page)
  await page.screenshot({path: testInfo.outputPath('pending-refused.png'), fullPage:true})
})


test('success-shaped adapter return is not output evidence or permission to download', async ({page}) => {
  await mount(page,'success-shaped')
  await button(page,'Add pending mark').press('Enter')
  await request(page)
  await expect(page.getByRole('status')).toContainText('Request refused')
  await expect(page.getByRole('status')).toContainText('Nothing was redacted')
  await expect(page.getByRole('status')).not.toContainText('untrusted synthetic adapter result')
  await expect(page.locator('#marks rect')).toHaveCount(1)
  await outputMissing(page)
})

test('old cancelled review result cannot change a newly pending request', async ({page}) => {
  await mount(page,'held')
  await button(page,'Add pending mark').press('Enter')
  await request(page)
  await page.evaluate(() => {
    const w=window as Window & {release?:()=>void;oldRelease?:()=>void}
    w.oldRelease=w.release
  })
  await button(page,'Cancel request').press('Enter')
  await request(page)
  await expect(button(page,'Cancel request')).toBeFocused()
  await page.evaluate(async () => { (window as Window & {oldRelease?:()=>void}).oldRelease?.(); await Promise.resolve() })
  await expect(page.getByRole('status')).toContainText('Checking the synthetic request')
  await expect(button(page,'Cancel request')).toBeVisible()
  await outputMissing(page)
  await button(page,'Cancel request').press('Enter')
  await expect(page.getByRole('status')).toContainText('Request cancelled')
  await outputMissing(page)
})
