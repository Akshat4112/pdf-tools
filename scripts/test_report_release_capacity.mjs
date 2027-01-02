import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { initialManifestFiles, reportReleaseCapacity } from './report_release_capacity.mjs'

test('manifest closure counts shared static files once and excludes lazy engines', () => {
  const manifest = {
    'index.html': { file: 'a.js', imports: ['b', 'c'], dynamicImports: ['lazy'], css: ['common.css'] },
    b: { file: 'b.js', imports: ['c'], css: ['common.css'] },
    c: { file: 'c.js' },
    lazy: { file: 'engine.js', css: ['engine.css'] },
  }
  assert.deepEqual(initialManifestFiles(manifest), ['a.js', 'b.js', 'c.js', 'common.css'])
  assert.throws(() => initialManifestFiles({ 'index.html': { file: 'a.js', imports: ['absent'] } }), /Missing manifest import/)
})

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'capacity-report-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const app = join(root, 'app'), dist = join(app, 'dist'), installed = join(app, 'node_modules/pdfjs-dist')
  function file(base, path, text) {
    const target = join(base, path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, text)
  }
  file(app, 'package-lock.json', JSON.stringify({
    packages: {
      '': { dependencies: { 'pdfjs-dist': '1.2.3', 'test-runtime': '2.0.0' } },
      'node_modules/pdfjs-dist': { version: '1.2.3', license: 'Apache-2.0' },
      'node_modules/test-runtime': { version: '2.0.0', license: 'MIT' },
      'node_modules/optional-platform': { version: '3.0.0', license: 'MIT', optional: true, os: ['linux'], cpu: ['x64'] },
      'node_modules/dev-tool': { version: '4.0.0', license: 'MIT', dev: true },
      'node_modules/dev-platform': { version: '5.0.0', license: 'MIT', optional: true, dev: true },
    },
  }))
  file(installed, 'package.json', JSON.stringify({ version: '1.2.3', license: 'Apache-2.0' }))
  file(app, 'node_modules/test-runtime/package.json', JSON.stringify({ version: '2.0.0', license: 'MIT' }))
  for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    file(installed, `${dir}/LICENSE`, `notice ${dir}`)
    file(installed, `${dir}/asset`, `asset ${dir}`)
    file(dist, `assets/${dir}/LICENSE`, `notice ${dir}`)
    file(dist, `assets/${dir}/asset`, `asset ${dir}`)
  }
  file(installed, 'legacy/build/pdf.worker.min.mjs', 'worker')
  file(dist, 'assets/pdf.worker.min.mjs', 'worker')
  file(installed, 'LICENSE', 'worker copyright')
  file(dist, 'assets/LICENSE_PDFJS', 'worker copyright')
  file(dist, 'THIRD_PARTY_LICENSE_INVENTORY.txt', 'PDF.js: assets/LICENSE_PDFJS\npdfjs-dist@1.2.3 — Apache-2.0\ntest-runtime@2.0.0 — MIT\n')
  file(dist, 'a.js', 'main')
  file(dist, 'a.css', 'style')
  file(dist, 'lazy.js', 'engine')
  file(dist, '.vite/manifest.json', JSON.stringify({
    'index.html': { file: 'a.js', dynamicImports: ['lazy'], css: ['a.css'] },
    lazy: { file: 'lazy.js' },
  }))
  return { app, dist, installed, file, report: () => reportReleaseCapacity(dist, app) }
}

test('reports separate static-startup and complete footprints and exact copies', t => {
  const { report } = fixture(t)
  const result = report()
  assert.equal(result.initialJs.files, 1)
  assert.equal(result.initialJs.rawBytes, 4)
  assert.equal(result.initialCss.rawBytes, 5)
  assert(result.distribution.rawBytes > result.initialJs.rawBytes + result.initialCss.rawBytes)
  assert.equal(result.pdfjs.groups.cmaps.files, 2)
  assert(result.pdfjs.exactCopiesVerified)
  assert(result.directRuntimeManifestsVerified)
  assert.deepEqual(result.lockedGraph, { requiredNonDev: 2, optionalNonDev: 1, requiredDev: 1, optionalDev: 1 })
  assert.deepEqual(result.optionalNonDev, [{path:'node_modules/optional-platform',version:'3.0.0',license:'MIT',os:['linux'],cpu:['x64']}])
  assert.deepEqual(result.unclassifiedExecutableArtifacts, [])
  assert(result.notices.some(item => item.file === 'assets/LICENSE_PDFJS' && /^[a-f0-9]{64}$/.test(item.sha256)))
})

test('fails for missing, extra, or changed copied PDF.js assets', t => {
  const { dist, file, report } = fixture(t)
  unlinkSync(join(dist, 'assets/cmaps/asset'))
  assert.throws(report, /support inventory differs: cmaps/)
  file(dist, 'assets/cmaps/asset', 'wrong')
  assert.throws(report, /asset differs.*cmaps\/asset/)
  file(dist, 'assets/cmaps/asset', 'asset cmaps')
  file(dist, 'assets/iccs/extra', 'unexpected')
  assert.throws(report, /support inventory differs: iccs/)
})

test('fails if the worker license changes or the public pointer disappears', t => {
  const { dist, file, report } = fixture(t)
  file(dist, 'assets/LICENSE_PDFJS', 'wrong')
  assert.throws(report, /asset differs.*LICENSE_PDFJS/)
  file(dist, 'assets/LICENSE_PDFJS', 'worker copyright')
  file(dist, 'THIRD_PARTY_LICENSE_INVENTORY.txt', 'missing pointer')
  assert.throws(report, /Missing pointer/)
})

test('fails rather than reporting mismatched installed engine versions or escaping manifest paths', t => {
  const { dist, installed, file, report } = fixture(t)
  file(installed, 'package.json', JSON.stringify({ version: '9.0.0' }))
  assert.throws(report, /Installed PDF.js version differs/)
  file(installed, 'package.json', JSON.stringify({ version: '1.2.3', license: 'Apache-2.0' }))
  file(dist, '.vite/manifest.json', JSON.stringify({ 'index.html': { file: '../outside.js' } }))
  assert.throws(report, /Asset path outside dist/)
})


test('direct runtime package and public notice drift fail closed', t => {
  const { app, dist, file, report } = fixture(t)
  file(app, 'node_modules/test-runtime/package.json', JSON.stringify({ version:'9.0.0', license:'MIT' }))
  assert.throws(report, /Installed test-runtime version differs/)
  file(app, 'node_modules/test-runtime/package.json', JSON.stringify({ version:'2.0.0', license:'ISC' }))
  assert.throws(report, /Installed test-runtime declared license differs/)
  file(app, 'node_modules/test-runtime/package.json', JSON.stringify({ version:'2.0.0', license:'MIT' }))
  file(dist, 'THIRD_PARTY_LICENSE_INVENTORY.txt', 'PDF.js: assets/LICENSE_PDFJS\npdfjs-dist@1.2.3 — Apache-2.0\n')
  assert.throws(report, /Missing or changed direct runtime notice: test-runtime/)
})

test('separates exact-copied PDF.js WASM from additional executable artifacts', t => {
  const { installed, dist, file, report } = fixture(t)
  file(installed,'wasm/support.wasm','invented support');file(dist,'assets/wasm/support.wasm','invented support')
  file(dist,'assets/engine.wasm','unclassified');file(dist,'assets/platform.node','unclassified')
  const r=report()
  assert.deepEqual(r.executableArtifacts,['assets/engine.wasm','assets/platform.node','assets/wasm/support.wasm'])
  assert.deepEqual(r.unclassifiedExecutableArtifacts,['assets/engine.wasm','assets/platform.node'])
})
