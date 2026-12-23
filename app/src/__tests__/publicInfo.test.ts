import { describe, expect, it } from 'vitest'
import { INFO_PAGE_META, PUBLIC_PAGES, infoPageMeta } from '../lib/pageMetadata'
import { publicInfoHtml } from '../lib/publicInfo'
import { QUOTAS } from '../registry'
import { COMPARE_LIMITS } from '../tools/compareFlow'
import { RASTER_COMPRESS_LIMITS } from '../tools/compressFlow'
import { PDF_IMAGE_LIMITS } from '../tools/pdfImagePlan'

const asMiB = (bytes: number) => `${bytes / (1024 * 1024)} MiB`
const asMillions = (pixels: number) => `${pixels / 1_000_000} million pixels`
const groupDigits = (count: number) => new Intl.NumberFormat('en-US').format(count)

describe('PT-REL-001 authored public help, privacy and limitations pages', () => {
  it('generates unique canonical public information pages with document-independent text', () => {
    expect(INFO_PAGE_META).toHaveLength(4)
    expect(new Set(INFO_PAGE_META.map(p => `/${p.dir}`)).size).toBe(4)
    for (const p of INFO_PAGE_META) {
      const info = infoPageMeta(`/${p.dir}`)!
      expect(info.canonical).toBe(`https://akshat4112.github.io/pdf-tools/${p.dir}/`)
      expect(PUBLIC_PAGES.some(page => page.canonical === info.canonical)).toBe(true)
      const html = publicInfoHtml(`/${p.dir}`)!
      expect(html).toContain(`<h1>${p.title}</h1>`)
      expect(html).not.toContain('<form')
      expect(html).not.toContain('private-file-canary.pdf')
    }
  })
  it('uses a strict route map, not arbitrary path/query interpolation', () => {
    expect(infoPageMeta('/privacy?filename=private.pdf')).toBeUndefined()
    expect(publicInfoHtml('/privacy?filename=private.pdf')).toBeUndefined()
    expect(publicInfoHtml('<script>alert(1)</script>')).toBeUndefined()
  })
  it('warns about hosting IP metadata, memory erasure and public reports', () => {
    const notice = publicInfoHtml('/privacy')!
    expect(notice).toContain('IP address')
    expect(notice).toContain('secure erasure')
    expect(notice).toContain('GitHub Pages')
    expect(publicInfoHtml('/limitations')).toContain('not')
    expect(publicInfoHtml('/help')).toContain('Never post personal')
  })
  it('links the reviewed shipped tools and distinguishes ZIPs, images and metadata copies', () => {
    const help = publicInfoHtml('/help')!
    for (const route of ['merge', 'split', 'rotate', 'extract-pages', 'delete-pages', 'organize', 'images-to-pdf', 'pdf-to-jpg', 'pdf-to-png', 'reader', 'pdf-to-text', 'doc-info', 'page-numbers', 'watermark', 'fill-forms', 'compress', 'edit-pdf', 'sign-pdf', 'crop', 'resize-pages', 'print-layout', 'extract-images', 'compare-pdfs']) {
      expect(help).toContain(`href="/pdf-tools/${route}/"`)
    }
    expect(help).toContain('puts separate PDFs in a ZIP')
    expect(help).toContain('at least two custom ranges')
    expect(help).toContain('odd/even pages by position')
    expect(help).toContain('does not realign inserted or moved pages or detect metadata-only changes')
    expect(help).toContain('returns the original when the verified copy is not smaller')
    expect(help).toContain('Downloads in Files')
    expect(help).toContain('change title or author, remove selected standard PDF Info fields')
    expect(help).toContain('explicitly remove the document-level XMP packet in a new copy')
    expect(help).toContain('imported highlights')
    expect(help).toContain('limited report for a locked PDF but cannot unlock it')
  })
  it('keeps Help and published limits aligned with the runtime budgets', () => {
    const help = publicInfoHtml('/help')!
    const limitations = publicInfoHtml('/limitations')!
    const quota = asMiB(QUOTAS.maxInputBytes)
    const edge = groupDigits(PDF_IMAGE_LIMITS.maxDimensionPx)
    const pixels = asMillions(PDF_IMAGE_LIMITS.maxPixels)
    expect(help).toContain(`common limits are ${quota} per file and ${QUOTAS.maxPages} PDF pages`)
    expect(limitations).toContain(`<strong>${quota}</strong> (${groupDigits(QUOTAS.maxInputBytes)} bytes)`)
    expect(limitations).toContain(`<strong>${QUOTAS.maxPages} pages</strong>`)
    expect(limitations).toContain(`${edge} pixels per side and ${pixels} total`)
    expect(limitations).toContain(`combined encoded images to ${asMiB(PDF_IMAGE_LIMITS.maxEncodedBytes)}`)
    expect(limitations).toContain(`Compare PDFs accepts up to ${asMiB(COMPARE_LIMITS.maxBytes)} and ${COMPARE_LIMITS.maxPages} pages per input`)
    expect(limitations).toContain(`Compress PDF accepts up to ${quota}. Preserve mode supports up to ${QUOTAS.maxPages} pages; image-only mode is limited to ${RASTER_COMPRESS_LIMITS.pages} pages, ${edge} pixels per side, ${pixels} per page and ${asMillions(RASTER_COMPRESS_LIMITS.totalPixels)} total, and ${quota} of combined encoded page images before PDF packaging.`)
  })
  it('explains route-based language and states actual raster and metadata limitations', () => {
    const privacy = publicInfoHtml('/privacy')!
    expect(privacy).toContain('the page URL determines the initial language')
    expect(privacy).toContain('<code>/pdf-tools/de/</code> and <code>/pdf-tools/es/</code>')
    expect(privacy).toContain('other routes default to English')
    const limitations = publicInfoHtml('/limitations')!
    expect(limitations).toContain('Some form values and annotation appearances may not be visible')
    expect(limitations).toContain('password protection or unlocking, permanent redaction, certificate signing')
    expect(limitations).toContain('This is not full sanitization')
    expect(limitations).toContain('Page and embedded metadata, attachments, and hidden data can remain')
  })
})
