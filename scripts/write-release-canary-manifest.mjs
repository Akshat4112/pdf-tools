#!/usr/bin/env node
/** Write a deterministic, document-free receipt for the exact Pages artifact. */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { SITE_URL as canonicalRoot } from '../app/src/lib/siteConfig.ts'
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

export function writeReleaseCanaryManifest(dist, commit) {
  if (!/^[a-f0-9]{40}$/.test(commit ?? '')) throw new Error('Canary manifest requires an exact 40-character commit SHA')
  const sitemap = readFileSync(join(dist, 'sitemap.xml'))
  const routes = [...sitemap.toString('utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, canonical]) => {
    if (!canonical.startsWith(canonicalRoot)) throw new Error(`Out-of-project sitemap destination: ${canonical}`)
    const route = canonical.slice(canonicalRoot.length)
    if (!/^(?:[a-z0-9]+(?:-[a-z0-9]+)*\/)*$/.test(route)) throw new Error(`Invalid release route: ${route}`)
    return route
  })
  if (!routes.includes('') || new Set(routes).size !== routes.length) throw new Error('Sitemap does not contain a unique catalog and routes')
  const pages = Object.fromEntries(routes.sort().map(route => [route, sha256(readFileSync(join(dist, route, 'index.html')))]))
  const manifest = JSON.stringify({ schema: 1, commit, sitemap: sha256(sitemap), pages }) + '\n'
  writeFileSync(join(dist, 'release-canary.json'), manifest)
  return sha256(manifest)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dist, commit] = process.argv.slice(2)
  if (!dist) throw new Error('Usage: write-release-canary-manifest.mjs DIST FULL_SHA')
  console.log(writeReleaseCanaryManifest(dist, commit))
}
