import type { Page } from '@playwright/test'

declare global {
  interface Window { pdfDownloadClicks: Array<{ name: string; bytes: Promise<number[]> }> }
}

/** Observe the exact synthetic PDF sent to the clicked link, independently of native save policy. */
export async function capturePdfDownloadClick(page: Page) {
  await page.addInitScript(() => {
    window.pdfDownloadClicks = []
    const pdfs = new Map<string, Blob>()
    const create = URL.createObjectURL.bind(URL)
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = object => {
      const url = create(object)
      if (object instanceof Blob && object.type === 'application/pdf') pdfs.set(url, object)
      return url
    }
    URL.revokeObjectURL = url => { pdfs.delete(url); revoke(url) }
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      const blob = pdfs.get(this.href)
      if (blob && this.download) {
        window.pdfDownloadClicks.push({
          name: this.download,
          bytes: blob.arrayBuffer().then(buffer => Array.from(new Uint8Array(buffer))),
        })
      }
      click.call(this)
    }
  })
}

export async function lastPdfDownloadClick(page: Page) {
  return page.evaluate(async () => {
    const output = window.pdfDownloadClicks.at(-1)
    if (!output) throw new Error('No PDF was offered by the download control.')
    return { name: output.name, bytes: await output.bytes }
  })
}
