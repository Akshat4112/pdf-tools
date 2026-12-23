import { CUSTOM_DOMAIN, SITE_BASE } from './src/lib/siteConfig.ts'
import { spanishStaticHtml } from './src/lib/spanishPilotContent.ts'
import { spanishMeta, type SpanishPath } from './src/lib/spanishPilot.ts'
import { publicInfoHtml } from './src/lib/publicInfo.ts'
import { germanCatalogHtml, GERMAN_CATALOG_META } from './src/lib/germanCatalog.ts'
import { GERMAN_MERGE_META } from './src/lib/germanMergeMeta.ts'
import { germanMergeStaticHtml } from './src/lib/germanMergeContent.ts'
import { GERMAN_SPLIT_META } from './src/lib/germanSplitMeta.ts'
import { germanSplitStaticHtml } from './src/lib/germanSplitContent.ts'
import { GERMAN_ROTATE_META } from './src/lib/germanRotateMeta.ts'
import { germanRotateStaticHtml } from './src/lib/germanRotateContent.ts'
import { GERMAN_DELETE_META } from './src/lib/germanDeleteMeta.ts'
import { germanDeleteStaticHtml } from './src/lib/germanDeleteContent.ts'
import { GERMAN_EXTRACT_META } from './src/lib/germanExtractMeta.ts'
import { germanExtractStaticHtml } from './src/lib/germanExtractContent.ts'
import { GERMAN_ORGANIZE_META } from './src/lib/germanOrganizeMeta.ts'
import { germanOrganizeStaticHtml } from './src/lib/germanOrganizeContent.ts'
import { GERMAN_IMAGES_TO_PDF_META } from './src/lib/germanImagesToPdfMeta.ts'
import { germanImagesToPdfStaticHtml } from './src/lib/germanImagesToPdfContent.ts'
import { GERMAN_PDF_TO_JPG_META } from './src/lib/germanPdfToJpgMeta.ts'
import { germanPdfToJpgStaticHtml } from './src/lib/germanPdfToJpgContent.ts'
import { structuredDataScript } from './src/lib/structuredData.ts'
import { guideHtml } from './src/lib/guideContent.ts'
import { guideDirectoryHtml, relatedGuidesHtml } from './src/lib/guideCatalog.ts'
import { createGuideExamples } from './src/lib/guideExamples.ts'
import { hubByPath, categoryHubHtml, hubDirectoryHtml, breadcrumbHtml, hubForTool, relatedToolsHtml } from './src/lib/categoryHubs.ts'
import { hasGermanPage, hasPublishedLocale, localizedPath, PUBLISHED_LOCALIZED_PATHS, publishedLocalizedUrl } from './src/lib/localizedRoutes.ts'
import { TOOLS } from './src/registry.ts'
import { toolArticleHtml } from './src/lib/toolContent.ts'
import { CATALOG_META, NOT_FOUND_META, PUBLIC_PAGES, SITE_URL, withPageMetadata, type PageMeta } from './src/lib/pageMetadata.ts'
import react from '@vitejs/plugin-react'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

/**
 * PT-PD-004 §5: project-site path is /pdf-tools/ — all assets and routes
 * must resolve under it (enforced again in PT-FND-009/PT-UX-004).
 * PT-SP-001 §2.1: pdf.js worker + standard fonts are self-hosted under
 * /pdf-tools/assets/ — copied into dist at build time so local preview
 * matches production (deploy workflow's copy step remains as safety net).
 */
function copyPdfjsAssets(): Plugin {
  return {
    name: 'copy-pdfjs-assets',
    closeBundle() {
      const dist = resolve(process.cwd(), 'dist/assets')
      if (!existsSync(dist)) mkdirSync(dist, { recursive: true })
      cpSync(
        resolve(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'),
        resolve(dist, 'pdf.worker.min.mjs'),
      )
      // Preserve the full upstream license alongside the shipped PDF.js worker.
      cpSync(resolve(process.cwd(), 'node_modules/pdfjs-dist/LICENSE'), resolve(dist, 'LICENSE_PDFJS'))
      cpSync(
        resolve(process.cwd(), 'node_modules/pdfjs-dist/standard_fonts'),
        resolve(dist, 'standard_fonts'),
        { recursive: true },
      )
      for (const directory of ['cmaps', 'wasm', 'iccs']) {
        cpSync(resolve(process.cwd(), `node_modules/pdfjs-dist/${directory}`), resolve(dist, directory), { recursive: true })
      }
      cpSync(resolve(process.cwd(), 'node_modules/pdfjs-dist/web/images'), resolve(dist, 'pdfjs-images'), { recursive: true })
      console.log('copied PDF.js worker, fonts, cmaps, wasm and ICC assets -> dist/assets/')
    },
  }
}

/**
 * PT-UX-004: prerendered static entry pages + sitemap + robots + 404.
 *
 * GitHub Pages project sites have no SPA rewrite, so every route must be a
 * real file. This plugin clones the built index.html once per route, patches
 * the <title>/description/canonical/OG tags for that route, and writes it to
 * dist/<route>/index.html. Unknown paths fall back to 404.html (Pages serves
 * it automatically with HTTP 404). Metadata is static registry-derived copy —
 * no user/document data can ever appear (PT-PD-003).
 */
function prerenderRoutes(): Plugin {
  return {
    name: 'prerender-routes',
    transformIndexHtml: html => withPageMetadata(html, CATALOG_META).replace('</head>', `${structuredDataScript(CATALOG_META.canonical)}\n</head>`),
    async closeBundle() {
      const dist = resolve(process.cwd(), 'dist')
      const indexPath = resolve(dist, 'index.html')
      if (!existsSync(indexPath)) throw new Error('prerender: dist/index.html missing')
      const indexHtml = readFileSync(indexPath, 'utf-8')

      const ROUTES = PUBLIC_PAGES
      const ORIGIN = SITE_URL
      const metaFor = (dir: string, title: string, description: string, ogType: PageMeta['ogType'] = 'website'): string => {
        const canonical = dir === '.' ? ORIGIN : dir === '404' ? NOT_FOUND_META.canonical : `${ORIGIN}${dir}/`
        let html = withPageMetadata(indexHtml, { title, description, canonical, ogType })
        html = html.replace(/<script\b[^>]*id=["']public-structured-data["'][^>]*>[\s\S]*?<\/script>/gi, '')
          .replace('</head>', `${structuredDataScript(canonical)}\n</head>`)
        // GitHub Pages serves this fallback with HTTP 404; explicit noindex
        // also protects copies of 404.html accidentally served with HTTP 200.
        if (dir === '404') html = html.replace('</head>', '  <meta name="robots" content="noindex,nofollow" />\n</head>')
        // Crawlable, truthful no-JS navigation and description. Interactive
        // processing still requires JavaScript, and no document inputs leak
        // into the static source. This remains present without hydration.
        const routeLinks = ROUTES.filter(r => r.dir !== '.' && !r.dir.startsWith('guides')).map(r =>
          `<li><a href="${ORIGIN}${r.dir}/">${r.title.split(' — ')[0]}</a></li>`
        ).join('')
        const hub = hubByPath(`/${dir}`)
        const guide = guideHtml(`/${dir}`)
        const info = publicInfoHtml(`/${dir}`)
        const noJs = info ?? guide ?? (hub ? categoryHubHtml(hub) : dir === '404'
          ? `<h1>Page not found</h1><p>This page does not exist. <a href="${ORIGIN}">Browse PDF tools</a>.</p>`
          : dir === '.'
            ? `<h1>Free PDF tools in your browser</h1><p>PDF Tools provides free, open-source PDF utilities processed on your device. JavaScript is required to use the tools.</p><nav aria-label="Available PDF tools"><ul>${routeLinks}</ul></nav>${hubDirectoryHtml()}${guideDirectoryHtml()}`
            : `<h1>${title.split(' — ')[0]}</h1><p>${description}</p><p>JavaScript is required to process files locally. <a href="${ORIGIN}">Browse all PDF tools</a>.</p>`)
        const tool = TOOLS.find(tool => tool.implemented && tool.route.slice(1) === dir)
        const article = tool ? breadcrumbHtml(hubForTool(tool), tool) + toolArticleHtml(tool.id, tool.title) + relatedToolsHtml(tool) + relatedGuidesHtml(tool.id) : ''
        const englishPath = dir === '.' ? '/' : `/${dir}`
        const germanLink = hasGermanPage(englishPath)
          ? `<p><a href="${localizedPath(englishPath, 'de')}" lang="de" hreflang="de">Deutsche Version</a></p>`
          : ''
        const spanishLink = hasPublishedLocale(englishPath, 'es')
          ? `<p><a href="${localizedPath(englishPath, 'es')}" lang="es" hreflang="es">Versión en español</a></p>`
          : ''
        // Offer the locale switch before the catalogue or guide links. In the
        // no-script home page, the catalogue alone has dozens of tab stops.
        const staticContent = spanishLink
          ? noJs.replace('</h1>', `</h1>${germanLink}${spanishLink}`)
          : noJs + germanLink
        html = html.replace('<div id="root"></div>', `<div id="root"></div><noscript><main id="main-content" tabindex="-1"${guide || info ? ' class="tool-workspace guide-page"' : ''}>${staticContent}${article}</main></noscript>`)
        return html
      }

      for (const route of ROUTES) {
        const html = metaFor(route.dir, route.title, route.description, route.ogType)
        if (route.dir === '.') {
          writeFileSync(indexPath, html)
        } else {
          const dir = resolve(dist, route.dir)
          if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
          writeFileSync(resolve(dir, 'index.html'), html)
        }
      }

      // PT-SEO-010: only catalog, Merge and Split have reviewed German route content.
      // Each has physical no-JS HTML; other /de/* routes remain absent.
      const germanDir = resolve(dist, 'de')
      mkdirSync(germanDir, { recursive: true })
      const germanEntry = (meta: PageMeta, article: string): string => withPageMetadata(indexHtml, meta)
          .replace('<html lang="en">', '<html lang="de">')
          .replaceAll(`href="${SITE_BASE}"`, `href="${SITE_BASE}de/"`)
          .replaceAll(`href="${SITE_BASE}merge/"`, `href="${SITE_BASE}de/merge/"`)
          .replaceAll(`href="${SITE_BASE}split/"`, `href="${SITE_BASE}de/split/"`)
          .replaceAll(`href="${SITE_BASE}rotate/"`, `href="${SITE_BASE}de/rotate/"`)
          .replaceAll(`href="${SITE_BASE}delete-pages/"`, `href="${SITE_BASE}de/delete-pages/"`)
          .replaceAll(`href="${SITE_BASE}extract-pages/"`, `href="${SITE_BASE}de/extract-pages/"`)
          .replaceAll(`href="${SITE_BASE}organize/"`, `href="${SITE_BASE}de/organize/"`)
          .replaceAll(`href="${SITE_BASE}images-to-pdf/"`, `href="${SITE_BASE}de/images-to-pdf/"`)
          .replaceAll(`href="${SITE_BASE}pdf-to-jpg/"`, `href="${SITE_BASE}de/pdf-to-jpg/"`)
          .replace(new RegExp(`<a\\b[^>]*href="${SITE_BASE}de/(?:(?:merge|split|rotate|delete-pages|extract-pages|organize|images-to-pdf|pdf-to-jpg)/)?"[^>]*>`, 'g'), tag => tag.replace(/\s+hreflang="[^"]*"/g, '').replace('>', ' hreflang="de">'))
          .replace('aria-label="PDF Tools links"', 'aria-label="Links zu PDF Tools"')
          .replace('<div id="root"></div>', `<div id="root"></div><noscript><main id="main-content" class="tool-workspace category-hub" tabindex="-1">${article}</main></noscript>`)
      writeFileSync(resolve(germanDir, 'index.html'), germanEntry(GERMAN_CATALOG_META, germanCatalogHtml()))
      const germanMergeDir = resolve(germanDir, 'merge')
      mkdirSync(germanMergeDir, { recursive: true })
      writeFileSync(resolve(germanMergeDir, 'index.html'), germanEntry(GERMAN_MERGE_META, germanMergeStaticHtml()))
      const germanSplitDir = resolve(germanDir, 'split')
      mkdirSync(germanSplitDir, { recursive: true })
      writeFileSync(resolve(germanSplitDir, 'index.html'), germanEntry(GERMAN_SPLIT_META, germanSplitStaticHtml()))
      const germanRotateDir = resolve(germanDir, 'rotate')
      mkdirSync(germanRotateDir, { recursive: true })
      writeFileSync(resolve(germanRotateDir, 'index.html'), germanEntry(GERMAN_ROTATE_META, germanRotateStaticHtml()))
      const germanDeleteDir = resolve(germanDir, 'delete-pages')
      mkdirSync(germanDeleteDir, { recursive: true })
      writeFileSync(resolve(germanDeleteDir, 'index.html'), germanEntry(GERMAN_DELETE_META, germanDeleteStaticHtml()))
      const germanExtractDir = resolve(germanDir, 'extract-pages')
      mkdirSync(germanExtractDir, { recursive: true })
      writeFileSync(resolve(germanExtractDir, 'index.html'), germanEntry(GERMAN_EXTRACT_META, germanExtractStaticHtml()))
      const germanOrganizeDir = resolve(germanDir, 'organize')
      mkdirSync(germanOrganizeDir, { recursive: true })
      writeFileSync(resolve(germanOrganizeDir, 'index.html'), germanEntry(GERMAN_ORGANIZE_META, germanOrganizeStaticHtml()))
      const germanImagesToPdfDir = resolve(germanDir, 'images-to-pdf')
      mkdirSync(germanImagesToPdfDir, { recursive: true })
      writeFileSync(resolve(germanImagesToPdfDir, 'index.html'), germanEntry(GERMAN_IMAGES_TO_PDF_META, germanImagesToPdfStaticHtml()))
      const germanPdfToJpgDir = resolve(germanDir, 'pdf-to-jpg')
      mkdirSync(germanPdfToJpgDir, { recursive: true })
      writeFileSync(resolve(germanPdfToJpgDir, 'index.html'), germanEntry(GERMAN_PDF_TO_JPG_META, germanPdfToJpgStaticHtml()))

      for (const route of PUBLISHED_LOCALIZED_PATHS.es) {
        const path = route as SpanishPath
        const out = resolve(dist, 'es' + (path === '/' ? '' : path))
        mkdirSync(out, { recursive: true })
        const html = withPageMetadata(indexHtml, spanishMeta(path)!)
          .replace('<html lang="en">', '<html lang="es">')
          .replace('aria-label="PDF Tools links"', 'aria-label="Enlaces de PDF Tools"')
          .replace(new RegExp(`<a\\b[^>]*href="${SITE_BASE}(?:(?:merge|split)/)?"[^>]*>`, 'g'), tag =>
            tag.replace(`href="${SITE_BASE}`, `href="${SITE_BASE}es/`).replace(/\s+hreflang="[^"]*"/g, '').replace('>', ' hreflang="es">'))
          .replace('<div id="root"></div>', `<div id="root"></div><noscript><main id="main-content" tabindex="-1">${spanishStaticHtml(path)}</main></noscript>`)
        writeFileSync(resolve(out, 'index.html'), html)
      }

      // Invented public inputs only, generated at build time; no user documents.
      const examplesDir = resolve(dist, 'examples')
      mkdirSync(examplesDir, { recursive: true })
      for (const [name, bytes] of Object.entries(await createGuideExamples())) writeFileSync(resolve(examplesDir, name), bytes)

      // 404.html: static not-found (GH Pages serves this for unknown paths).
      const nfHtml = metaFor(
        '404',
        NOT_FOUND_META.title,
        NOT_FOUND_META.description,
      )
      writeFileSync(resolve(dist, '404.html'), nfHtml)

      // sitemap.xml + robots.txt (registry-driven, same URLs as meta tags).
      // Do not invent modification dates on every build. Add <lastmod> only
      // when a route-specific content modification date is sourced and verified.
      const urls = [
        ...ROUTES.map(r => r.dir === '.' ? ORIGIN : `${ORIGIN}${r.dir}/`),
        ...Object.entries(PUBLISHED_LOCALIZED_PATHS).flatMap(([locale, paths]) =>
          paths.map(path => publishedLocalizedUrl(locale, path))),
      ]
      const sitemap =
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        urls
          .map(
            (u) =>
              `  <url>\n    <loc>${u}</loc>\n  </url>`,
          )
          .join('\n') +
        `\n</urlset>\n`
      writeFileSync(resolve(dist, 'sitemap.xml'), sitemap)
      // Project-folder robots.txt is NOT the shared origin's /robots.txt.
      // On the shared origin robots is owned by the portfolio. On the dedicated
      // domain this project owns the root and can publish its sitemap location.
      if (CUSTOM_DOMAIN) writeFileSync(resolve(dist, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}sitemap.xml\n`)


      const pages = readdirSync(dist).filter((f) => f === '404.html' || f.endsWith('.html') || f.endsWith('.xml') || f.endsWith('.txt'))
      console.log(`prerendered routes: ${ROUTES.length} pages + 404.html + sitemap.xml + robots.txt (${pages.length} top-level entries)`)
    },
  }
}

// Only a CI source revision or an explicitly supplied public build revision is reported.
const buildRevision = process.env.PDF_TOOLS_PUBLIC_BUILD_REVISION ??
  (process.env.GITHUB_ACTIONS === 'true' ? process.env.GITHUB_SHA : undefined)
const publicBuildRevision = buildRevision && /^[a-f0-9]{40}$/.test(buildRevision) ? buildRevision : null

export default defineConfig({
  base: SITE_BASE,
  define: { __PDF_TOOLS_CUSTOM_DOMAIN__: JSON.stringify(CUSTOM_DOMAIN), __PDF_TOOLS_PUBLIC_BUILD_REVISION__: JSON.stringify(publicBuildRevision) },
  plugins: [react(), copyPdfjsAssets(), prerenderRoutes()],
  build: {
    manifest: true,
    modulePreload: {
      // The Print workspace is opt-in. Let its dependency imports load on
      // demand rather than embedding their preload list in the shell. Keep CSS
      // preloads so a future stylesheet does not flash unstyled.
      resolveDependencies: (url, deps, { hostType }) => {
        if (hostType !== 'js') return deps
        if (/(?:^|\/)PrintTool-[^/]+\.js$/.test(url)) return deps.filter(dep => dep.endsWith('.css'))
        // The single HTML entry has already executed before these lazy imports.
        // Do not request it again as a preload from one of its descendants.
        return deps.filter(dep => !/^assets\/index-[^/]+\.js$/.test(dep))
      },
    },
    sourcemap: false,
  },
})
