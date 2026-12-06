import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeReleaseCanaryManifest } from './write-release-canary-manifest.mjs'

const sha = 'a'.repeat(40)
const start = 'https://akshat4112.github.io/pdf-tools/'
const digest = value => createHash('sha256').update(value).digest('hex')

function fixture(t) {
  const dist = mkdtempSync(join(tmpdir(), 'pdf-canary-manifest-'))
  t.after(() => rmSync(dist, { recursive: true, force: true }))
  const sitemap = urls => writeFileSync(join(dist, 'sitemap.xml'), `<urlset>${urls.map(url => `<url><loc>${url}</loc></url>`).join('')}</urlset>`)
  mkdirSync(join(dist, 'de'))
  writeFileSync(join(dist, 'index.html'), 'root HTML')
  writeFileSync(join(dist, 'de', 'index.html'), 'german HTML')
  sitemap([start, start + 'de/'])
  return { dist, sitemap }
}

test('receipt binds canonical HTML and the sitemap to the full commit hash', t => {
  const { dist } = fixture(t)
  const receipt = writeReleaseCanaryManifest(dist, sha)
  const bytes = readFileSync(join(dist, 'release-canary.json'))
  assert.equal(receipt, digest(bytes))
  assert.deepEqual(JSON.parse(bytes), {
    schema: 1, commit: sha, sitemap: digest(readFileSync(join(dist, 'sitemap.xml'))),
    pages: { '': digest('root HTML'), 'de/': digest('german HTML') },
  })
  assert.equal(writeReleaseCanaryManifest(dist, sha), receipt)
  writeFileSync(join(dist, 'de', 'index.html'), 'different')
  assert.notEqual(writeReleaseCanaryManifest(dist, sha), receipt)
})

test('incomplete commits and foreign, duplicate, traversal or missing route files fail closed', t => {
  const { dist, sitemap } = fixture(t)
  assert.throws(() => writeReleaseCanaryManifest(dist, 'main'), /exact/)
  sitemap([start, 'https://other.invalid/tool/'])
  assert.throws(() => writeReleaseCanaryManifest(dist, sha), /Out-of-project/)
  sitemap([start, start])
  assert.throws(() => writeReleaseCanaryManifest(dist, sha), /unique/)
  sitemap([start, start + '../'])
  assert.throws(() => writeReleaseCanaryManifest(dist, sha), /Invalid release route/)
  sitemap([start, start + 'absent/'])
  assert.throws(() => writeReleaseCanaryManifest(dist, sha), /ENOENT/)
})
