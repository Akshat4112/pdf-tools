/** Exact locked R1 project execution and static build identity receipts. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, lstatSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PROJECTS = ['desktop-chromium', 'mobile-chromium']
export const FILTER = 'PT-SEO-009 guides|PT-UI-004 discovery|PT-UI-006|PT-SEO-005 metadata|PT-UI-005 workspaces|PT-SEO-003 public guides|PT-SEO-004 hubs|PT-SEO-006 schema'
const baseArgs = ['--max-failures=1', '--grep-invert', FILTER]
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const app = join(root, 'app')
const digest = values => createHash('sha256').update(JSON.stringify([...values].sort())).digest('hex')

// Exact filter and test:pages-ui command retained from the previous serial R1.
// Require the unique, full matrix invocation, not a command substring.
export function isRehearsalWorkflow(workflow) {
  const lines = workflow.split(/\r?\n/)
  const selections = lines.filter(line => line.startsWith('        project:'))
  assert.equal(selections.length, 1, 'Expected one exact R1 project matrix')
  const production = '        project: [desktop-chromium, mobile-chromium]'
  const rehearsal = "        project: ['--serial-reference', desktop-chromium, mobile-chromium]"
  assert([production,rehearsal].includes(selections[0]), 'Unknown R1 project selection')
  const isRehearsal = selections[0] === rehearsal
  const index = lines.indexOf(selections[0])
  assert.deepEqual(lines.slice(index - 3,index), ['      fail-fast: false', `      max-parallel: ${isRehearsal ? 3 : 2}`, '      matrix:'])
  return isRehearsal
}

export function verifyCurrentMatrixCommand(workflow, packageJson) {
  const isRehearsal = isRehearsalWorkflow(workflow)
  const lines = workflow.split(/\r?\n/)
  const heading = '      - name: R1 browser regression checks (isolated project)'
  const positions = lines.flatMap((line, index) => line === heading ? [index] : [])
  assert.equal(positions.length, 1, 'The R1 matrix execution step must remain unique')
  assert.deepEqual(lines.slice(positions[0] + 1, positions[0] + 5), [
    '        id: result', '        env:', '          R1_PROJECT: ${{ matrix.project }}',
    '        run: node ../scripts/verify_r1_project_equivalence.mjs "$R1_PROJECT"',
  ], 'Exact project invocation changed')
  for (const following of lines.slice(positions[0] + 5)) {
    if (/^  [a-z-]+:$/.test(following) || /^      - /.test(following)) break
    assert(!following.trim() || /^ {2,6}#/.test(following), 'Unexpected continuation or extra setting after the exact project command')
  }
  assert.equal(packageJson.scripts?.['test:pages-ui'], 'tsc -p tsconfig.e2e.json --noEmit && playwright test')
  assert.equal(packageJson.devDependencies?.['@playwright/test'], '1.58.2', 'Review against any runner/client upgrade')
  return isRehearsal
}

const hashBytes = value => createHash('sha256').update(value).digest('hex')

// Document-free digest of the *whole actual static tree*, not only route or
// asset names. The original preflight validates the canary receipt separately.
export function staticBuildDigest(dist, lockFile, commit) {
  assert.match(commit ?? '', /^[a-f0-9]{40}$/, 'Exact build SHA required')
  assert(lstatSync(dist).isDirectory() && lstatSync(lockFile).isFile())
  const entries = []
  function scan(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) scan(path)
      else {
        assert(entry.isFile(), 'Unexpected non-file in static artifact')
        entries.push([relative(dist, path).split(sep).join('/'), hashBytes(readFileSync(path))])
      }
    }
  }
  scan(dist)
  const actual = new Map(entries)
  assert(actual.has('release-canary.json') && actual.has('sitemap.xml') && actual.has('index.html') && actual.has('.vite/manifest.json'), 'Missing static receipt or artifact')
  const receipt = JSON.parse(readFileSync(join(dist, 'release-canary.json'), 'utf8'))
  assert.equal(receipt.schema, 1)
  assert.equal(receipt.commit, commit)
  assert.equal(receipt.sitemap, actual.get('sitemap.xml'))
  assert(receipt.pages && Object.hasOwn(receipt.pages, '') && Object.keys(receipt.pages).length > 1, 'Missing route receipt')
  for (const [route, hash] of Object.entries(receipt.pages)) {
    assert(/^(?:[a-z0-9]+(?:-[a-z0-9]+)*\/)*$/.test(route), 'Invalid receipt route')
    assert.match(hash, /^[a-f0-9]{64}$/)
    assert.equal(hash, actual.get(`${route}index.html`), 'Missing or changed receipt page')
  }
  assert(entries.some(([name]) => name.startsWith('assets/')), 'Missing static assets')
  entries.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)
  return hashBytes(JSON.stringify([commit, hashBytes(readFileSync(lockFile)), entries]))
}

// The pinned JSON reporter serializes IDs per spec; include project and full
// location/title path so a duplicate/missing/reassigned case cannot cancel out.
export function identities(report) {
  assert.deepEqual(report.errors, [], 'Reporter must contain no collection errors')
  assert.equal(report.config.version, '1.58.2')
  assert.equal(report.config.maxFailures, 1)
  assert.equal(report.config.forbidOnly, true)
  assert.equal(report.config.shard, null)
  assert.deepEqual(report.config.webServer, { command: 'npm run preview -- --host 127.0.0.1 --port 4178 --strictPort', url: 'http://127.0.0.1:4178/pdf-tools/', reuseExistingServer: false })
  assert.equal(report.config.workers, 1, 'Keep worker count unchanged')
  assert.equal(report.config.fullyParallel, false, 'Do not change scheduling semantics')
  assert.deepEqual(report.config.projects.map(project => project.name).sort(), [...PROJECTS].sort())
  for (const project of report.config.projects) {
    assert.equal(project.id, project.name)
    assert.equal(project.repeatEach, 1)
    assert.equal(project.retries, 0)
    assert.deepEqual(project.testIgnore, ['**/images-engine/**'])
  }
  const entries = new Map()
  function walk(suite, parents) {
    assert.equal(typeof suite.title, 'string')
    const path = [...parents, suite.title]
    for (const spec of suite.specs ?? []) {
      assert.equal(typeof spec.id, 'string')
      assert(spec.id.length > 0)
      assert.equal(typeof spec.file, 'string')
      assert(Number.isSafeInteger(spec.line) && spec.line > 0 && Number.isSafeInteger(spec.column) && spec.column > 0)
      assert.equal(typeof spec.title, 'string')
      assert(Array.isArray(spec.tests) && spec.tests.length > 0)
      for (const test of spec.tests) {
        assert(PROJECTS.includes(test.projectName) && test.projectId === test.projectName)
        assert(['passed', 'skipped'].includes(test.expectedStatus), 'Review intentional expected-failure semantics separately')
        const key = JSON.stringify([test.projectName, spec.id, spec.file, spec.line, spec.column, path, spec.title])
        assert(!entries.has(key), 'Duplicate test identity')
        entries.set(key, { project: test.projectName, expectedStatus: test.expectedStatus, status: test.status, results: test.results })
      }
    }
    for (const child of suite.suites ?? []) walk(child, path)
  }
  for (const suite of report.suites) walk(suite, [])
  assert(entries.size > 0, 'No selected tests')
  return entries
}

export function verifyPartition(originalReport, selectedReports) {
  const original = identities(originalReport), union = new Map(), partitions = new Map()
  assert.deepEqual(Object.keys(selectedReports).sort(), [...PROJECTS].sort())
  for (const project of PROJECTS) {
    const selected = identities(selectedReports[project])
    for (const [key, entry] of selected) {
      assert.equal(entry.project, project, 'Incorrect project assignment')
      assert(!union.has(key), 'Overlapping project identity')
      union.set(key, entry)
    }
    partitions.set(project, selected)
  }
  assert.deepEqual([...union.keys()].sort(), [...original.keys()].sort(), 'Exact test ID union differs from serial selection')
  for (const [key, entry] of union) assert.equal(entry.expectedStatus, original.get(key).expectedStatus, 'Static skip expectation changed')
  return { original, partitions }
}

export function verifyExecution(expected, report) {
  const actual = identities(report)
  assert.deepEqual([...actual.keys()].sort(), [...expected.keys()].sort(), 'Executed test IDs differ from selected project')
  let passed = 0, skipped = 0
  const projectOutcomes = new Map(PROJECTS.map(name => [name, []]))
  for (const [key, entry] of actual) {
    assert(Array.isArray(entry.results))
    if (entry.status === 'expected' && entry.expectedStatus === 'passed') {
      assert.equal(expected.get(key).expectedStatus, 'passed', 'Statically skipped test was unexpectedly run')
      assert.equal(entry.results.length, 1)
      assert.equal(entry.results[0].status, 'passed')
      ++passed
      projectOutcomes.get(entry.project).push([key, 'passed'])
    } else {
      // A test.skip() in a test body changes expectedStatus at execution time.
      // An originally expected-passed case must have an executed skip result.
      assert.equal(entry.status, 'skipped')
      assert.equal(entry.expectedStatus, 'skipped')
      const originallySkipped = expected.get(key).expectedStatus === 'skipped'
      assert(originallySkipped ? entry.results.length <= 1 : entry.results.length === 1, 'Runtime skip must have an executed skip result')
      assert(entry.results.every(result => result.status === 'skipped'))
      ++skipped
      projectOutcomes.get(entry.project).push([key, 'skipped'])
    }
  }
  assert.equal(passed + skipped, expected.size)
  assert(passed > 0, 'No executed passing tests')
  assert.equal(report.stats.expected, passed)
  assert.equal(report.stats.skipped, skipped)
  assert.equal(report.stats.unexpected, 0)
  assert.equal(report.stats.flaky, 0)
  const projectReceipts = [...projectOutcomes].filter(([, outcomes]) => outcomes.length).map(([project, outcomes]) => ({
    project, total: outcomes.length, passed: outcomes.filter(([, outcome]) => outcome === 'passed').length,
    skipped: outcomes.filter(([, outcome]) => outcome === 'skipped').length,
    idDigest: digest(outcomes.map(([key]) => key)),
    outcomeDigest: digest(outcomes.map(entry => JSON.stringify(entry))),
  }))
  for (const receipt of projectReceipts) assert(receipt.passed > 0, 'No passing test in a selected project')
  return { passed, skipped, total: actual.size, idDigest: digest(actual.keys()), projectReceipts }
}

// Matrix outputs have unique, nonempty names per mode; no raw reports or IDs
// are shared between runners. The final gate compares the outcome digests.
export function proofOutputs(mode, execution, serialIdDigest, buildDigest) {
  const wanted = mode === '--serial-reference' ? PROJECTS : [mode]
  assert(wanted.every(name => PROJECTS.includes(name)))
  assert.deepEqual(execution.projectReceipts.map(entry => entry.project).sort(), [...wanted].sort())
  assert.match(serialIdDigest, /^[a-f0-9]{64}$/)
  assert.match(buildDigest, /^[a-f0-9]{64}$/)
  const output = {}
  for (const receipt of execution.projectReceipts) {
    const short = receipt.project === PROJECTS[0] ? 'desktop' : 'mobile'
    assert.match(receipt.outcomeDigest, /^[a-f0-9]{64}$/)
    output[`${mode === '--serial-reference' ? 'reference' : 'project'}_${short}`] = receipt.outcomeDigest
    output[`${mode === '--serial-reference' ? 'reference' : short}_selection`] = serialIdDigest
    output[`${mode === '--serial-reference' ? 'reference' : short}_build`] = buildDigest
  }
  return output
}

function runProof(project) {
  assert(process.env.CI, 'Use the same CI config (forbidOnly and reporter behavior)')
  for (const key of ['PDF_TOOLS_PRODUCTION_SMOKE', 'PDF_TOOLS_CUSTOM_DOMAIN', 'PDF_TOOLS_EXPECTED_SHA', 'PDF_TOOLS_EXPECTED_RECEIPT_SHA256', 'PDF_TOOLS_WEBP_CANDIDATE_DIR', 'PDF_TOOLS_FORMAT_PROBE_DIR', 'PDF_TOOLS_CHROMIUM_PATH', 'PDF_TOOLS_THUMBNAIL_BASELINE', 'PT_IMP009_EXTENDED', 'PDF_TOOLS_WEBKIT_IMAGE_STAMP_PREVIEW_PROBE', 'PDF_TOOLS_PUBLIC_BUILD_REVISION', 'PDF_TOOLS_VISUAL_DIR', 'PDF_TOOLS_WORKSPACE_VISUAL_DIR', 'PDF_TOOLS_CATALOG_VISUAL_DIR', 'PDF_TOOLS_GUIDE_VISUAL_DIR']) {
    assert(!process.env[key], `Unexpected R1 environment override: ${key}`)
  }
  const rehearsal = verifyCurrentMatrixCommand(readFileSync(join(root, '.github/workflows/checks.yml'), 'utf8'), JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')))
  assert(['--list-only','--build-identity','--serial-reference',...PROJECTS].includes(project), 'Choose one exact project or a named receipt/rehearsal mode')
  assert(project !== '--serial-reference' || rehearsal, 'Serial reference is admitted only by the explicit rehearsal matrix')
  const buildIdentity = () => staticBuildDigest(join(app, 'dist'), join(app, 'package-lock.json'), process.env.GITHUB_SHA)
  if (project === '--build-identity') {
    const value = buildIdentity()
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `build_digest=${value}\n`)
    console.log(JSON.stringify({ buildDigest: value, commit: process.env.GITHUB_SHA }))
    return
  }
  const temp = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'r1-equivalence-'))
  function report(name, command, args, quiet) {
    const output = join(temp, name + '.json')
    const result = spawnSync(command, args, { cwd: app, env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: output }, stdio: quiet ? ['ignore','pipe','pipe'] : 'inherit', maxBuffer: 8 * 1024 * 1024 })
    assert.equal(result.error, undefined, 'Playwright invocation failed to start')
    assert.equal(result.status, 0, `Playwright ${name} failed`)
    return JSON.parse(readFileSync(output, 'utf8'))
  }
  try {
    const cli = join(app, 'node_modules/playwright/cli.js')
    const list = (name, selected) => report(name, process.execPath, [cli,'test',...baseArgs,...(selected ? [`--project=${selected}`] : []),'--list','--reporter=json'], true)
    const { original, partitions } = verifyPartition(list('serial-list'), Object.fromEntries(PROJECTS.map(name => [name, list(`${name}-list`, name)])))
    const summary = {
      serialTotal: original.size, serialIdDigest: digest(original.keys()),
      selections: PROJECTS.map(name => ({ project: name, total: partitions.get(name).size, staticSkips: [...partitions.get(name).values()].filter(entry => entry.expectedStatus === 'skipped').length, idDigest: digest(partitions.get(name).keys()) })),
    }
    console.log(JSON.stringify(summary))
    if (project === '--list-only') return
    const buildDigest = buildIdentity()
    // Only the project selector and additional JSON reporter differ from the
    // original R1 command. Preserve its dot output and max-failures policy.
    const serial = project === '--serial-reference'
    const actual = report('actual', 'npm', ['run','test:pages-ui','--',...baseArgs,...(serial ? [] : [`--project=${project}`]),'--reporter=dot,json'], false)
    const execution = verifyExecution(serial ? original : partitions.get(project), actual)
    assert.equal(buildIdentity(), buildDigest, 'Static artifact changed during R1 execution')
    const receipt = { mode: project, ...execution, serialTotal: summary.serialTotal, serialIdDigest: summary.serialIdDigest, buildDigest, commit: process.env.GITHUB_SHA }
    const outputs = proofOutputs(project, execution, summary.serialIdDigest, buildDigest)
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(outputs).map(([name,value]) => `${name}=${value}\n`).join(''))
    console.log(JSON.stringify(receipt))
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\nR1 equivalence (counts and per-ID outcome digests only):\n\n\`${JSON.stringify(receipt)}\`\n`)
  } finally {
    // Raw Playwright JSON may contain synthetic test stdout and attachments.
    // Keep reports outside the repository and never publish/upload them.
    rmSync(temp, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runProof(process.argv[2])
