#!/usr/bin/env node
/** Fail closed if a dedicated-domain build still points at the old project. */
import { readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { SITE_URL, CUSTOM_DOMAIN } from '../app/src/lib/siteConfig.ts'
import { verifyLocaleIndexing } from './verify-locale-indexing.mjs'

const dist = resolve(process.argv[2] ?? 'app/dist')
if (!CUSTOM_DOMAIN || SITE_URL !== 'https://mypdfplace.de/') throw new Error('Custom-domain target is required')
const errors = [...verifyLocaleIndexing(dist).errors]
const read = file => readFileSync(join(dist, file), 'utf8')
const urls = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url)
const entries = [...urls.map(url => url.slice(SITE_URL.length) + 'index.html'), '404.html']
for (const entry of entries) {
  const html = read(entry)
  if (html.includes('https://akshat4112.github.io/pdf-tools/')) errors.push('Old canonical/source URL: ' + entry)
  if (/\b(?:href|src)="\/pdf-tools\//.test(html)) errors.push('Old path: ' + entry)
  for (const [, path] of html.matchAll(/\b(?:href|src)="(\/(?!\/)[^"?#]*)(?:[?#][^"]*)?"/g)) {
    const relative = path.slice(1)
    if (!existsSync(join(dist, relative)) && !existsSync(join(dist, relative, 'index.html'))) {
      errors.push('Missing internal destination: ' + entry + ' -> ' + path)
    }
  }
}
if (!read('robots.txt').includes('Sitemap: https://mypdfplace.de/sitemap.xml')) errors.push('Wrong robots sitemap')
for (const asset of ['assets/pdf.worker.min.mjs', 'assets/wasm/openjpeg.wasm', 'assets/cmaps/78-EUC-H.bcmap', 'assets/iccs/CGATS001Compat-v2-micro.icc']) {
  if (!existsSync(join(dist, asset))) errors.push('Missing worker asset: ' + asset)
}
console.log(JSON.stringify({ pages: urls.length, errors }, null, 2))
if (errors.length) process.exitCode = 1
