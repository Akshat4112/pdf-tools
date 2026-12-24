import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { FILTER, PROJECTS, identities, isRehearsalWorkflow, proofOutputs, staticBuildDigest, verifyCurrentMatrixCommand, verifyExecution, verifyPartition } from './verify_r1_project_equivalence.mjs'

function report(projects = PROJECTS) {
  const specs = []
  for (const project of projects) for (const [index, title, expectedStatus] of [[1,'first','passed'],[2,'static skip','skipped'],[3,'dynamic skip','passed']]) specs.push({
    id: `${project}-${index}`, file: 'scope.spec.ts', line: index, column: 1, title,
    tests: [{ projectId: project, projectName: project, expectedStatus, status: 'skipped', results: [] }],
  })
  return { errors: [], config: {
    version: '1.58.2', maxFailures: 1, forbidOnly: true, shard: null, workers: 1, fullyParallel: false,
    webServer: { command: 'npm run preview -- --host 127.0.0.1 --port 4178 --strictPort', url: 'http://127.0.0.1:4178/pdf-tools/', reuseExistingServer: false },
    projects: PROJECTS.map(name => ({ name, id: name, repeatEach: 1, retries: 0, testIgnore: ['**/images-engine/**'] })),
  }, suites: [{ title: 'scope.spec.ts', specs }], stats: { expected: 0, skipped: specs.length, unexpected: 0, flaky: 0 } }
}
const parts = () => Object.fromEntries(PROJECTS.map(name => [name, report([name])]))
const desktop = PROJECTS[0]

function executed(projects = [desktop]) {
  const actual = report(projects)
  const tests = actual.suites[0].specs.map(spec => spec.tests[0])
  for (let i = 0; i < tests.length; i += 3) {
    const [first, skipped, dynamic] = tests.slice(i, i + 3)
    Object.assign(first, { status: 'expected', results: [{ status: 'passed' }] })
    Object.assign(skipped, { results: [{ status: 'skipped' }] })
    Object.assign(dynamic, { expectedStatus: 'skipped', results: [{ status: 'skipped' }] })
  }
  actual.stats = { expected: projects.length, skipped: projects.length * 2, unexpected: 0, flaky: 0 }
  return actual
}

test('exact former filter and matrix invocation/client cannot drift silently', () => {
  assert.equal(FILTER, 'PT-SEO-009 guides|PT-UI-004 discovery|PT-UI-006|PT-SEO-005 metadata|PT-UI-005 workspaces|PT-SEO-003 public guides|PT-SEO-004 hubs|PT-SEO-006 schema')
  const workflow = '      fail-fast: false\n      max-parallel: 2\n      matrix:\n        project: [desktop-chromium, mobile-chromium]\n      - name: R1 browser regression checks (isolated project)\n        id: result\n        env:\n          R1_PROJECT: ${{ matrix.project }}\n        run: node ../scripts/verify_r1_project_equivalence.mjs "$R1_PROJECT"'
  const pkg = { scripts: { 'test:pages-ui': 'tsc -p tsconfig.e2e.json --noEmit && playwright test' }, devDependencies: { '@playwright/test': '1.58.2' } }
  assert.equal(verifyCurrentMatrixCommand(workflow, pkg), false)
  const rehearsal = workflow.replace('max-parallel: 2','max-parallel: 3').replace('[desktop-chromium, mobile-chromium]', "['--serial-reference', desktop-chromium, mobile-chromium]")
  assert.equal(verifyCurrentMatrixCommand(rehearsal, pkg), true)
  assert.throws(() => isRehearsalWorkflow(rehearsal.replace('max-parallel: 3','max-parallel: 2')))
  assert.throws(() => isRehearsalWorkflow(workflow.replace('mobile-chromium','unexpected')))
  assert.throws(() => verifyCurrentMatrixCommand(workflow.replace('matrix.project','matrix.other'), pkg))
  assert.throws(() => verifyCurrentMatrixCommand(workflow + '\n' + workflow, pkg))
  assert.throws(() => verifyCurrentMatrixCommand(workflow + ' --list-only', pkg), /invocation changed/)
  assert.throws(() => verifyCurrentMatrixCommand(workflow + '\n          --project=desktop-chromium', pkg), /continuation/)
  assert.throws(() => verifyCurrentMatrixCommand(workflow, { ...pkg, scripts: {} }))
  assert.throws(() => verifyCurrentMatrixCommand(workflow, { ...pkg, devDependencies: { '@playwright/test': '1.59.0' } }))
})

test('both partitions exactly reproduce original unique identifiers and static skip expectations', () => {
  const { original, partitions } = verifyPartition(report(), parts())
  assert.equal(original.size, 6)
  assert.equal(partitions.get(desktop).size, 3)
  const missing = parts(); missing[desktop].suites[0].specs.pop()
  assert.throws(() => verifyPartition(report(), missing), /union differs/)
  const duplicate = parts(); duplicate[desktop].suites[0].specs.push(duplicate[desktop].suites[0].specs[0])
  assert.throws(() => verifyPartition(report(), duplicate), /Duplicate/)
  const changed = parts(); changed[desktop].suites[0].specs[0].id = 'different id'
  assert.throws(() => verifyPartition(report(), changed), /union differs/)
  const wrong = parts(); wrong[desktop] = report([PROJECTS[1]])
  assert.throws(() => verifyPartition(report(), wrong), /Incorrect project/)
  const skip = parts(); skip[desktop].suites[0].specs[1].tests[0].expectedStatus = 'passed'
  assert.throws(() => verifyPartition(report(), skip), /Static skip/)
})

test('worker, scheduling and runner context changes fail closed', () => {
  for (const [key, value] of [['workers',2],['fullyParallel',true],['forbidOnly',false],['maxFailures',0],['shard',{current:1,total:2}],['version','1.59.0'],['webServer',null]]) {
    const change = report(); change.config[key] = value
    assert.throws(() => identities(change))
  }
  const retries = report(); retries.config.projects[0].retries = 1
  assert.throws(() => identities(retries))
})

test('actual report requires every identity: preserves static and runtime skip, refuses missing, unexpected or flaky cases', () => {
  const expected = identities(report([desktop]))
  const good = verifyExecution(expected, executed())
  assert.equal(good.passed, 1); assert.equal(good.skipped, 2); assert.equal(good.total, 3)
  assert.equal(good.projectReceipts.length, 1)
  assert.match(good.idDigest, /^[a-f0-9]{64}$/)
  const missing = executed(); missing.suites[0].specs.pop()
  assert.throws(() => verifyExecution(expected, missing), /Executed test IDs/)
  const absent = executed(); absent.suites[0].specs[0].tests[0].results = []
  assert.throws(() => verifyExecution(expected, absent))
  const notRun = executed(); Object.assign(notRun.suites[0].specs[0].tests[0], { status: 'skipped', results: [] })
  assert.throws(() => verifyExecution(expected, notRun))
  const absentRuntimeSkip = executed(); Object.assign(absentRuntimeSkip.suites[0].specs[2].tests[0], { status: 'skipped', expectedStatus: 'skipped', results: [] })
  assert.throws(() => verifyExecution(expected, absentRuntimeSkip), /Runtime skip must have an executed skip result/)
  const staticNoExecution = executed(); staticNoExecution.suites[0].specs[1].tests[0].results = []
  assert.equal(verifyExecution(expected, staticNoExecution).skipped, 2)
  const failed = executed(); Object.assign(failed.suites[0].specs[0].tests[0], { status: 'unexpected', results: [{ status: 'failed' }] })
  assert.throws(() => verifyExecution(expected, failed))
  const flaky = executed(); flaky.stats.flaky = 1
  assert.throws(() => verifyExecution(expected, flaky))
  const newStatic = executed(); Object.assign(newStatic.suites[0].specs[1].tests[0], { status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed' }] })
  assert.throws(() => verifyExecution(expected, newStatic), /Statically skipped/)
})


test('serial and project digests match exact per-ID outcomes; equal counts with swapped outcomes do not', () => {
  const selectionDigest = 'a'.repeat(64), buildDigest = 'b'.repeat(64)
  const combined = verifyExecution(identities(report()), executed(PROJECTS))
  const serial = proofOutputs('--serial-reference', combined, selectionDigest, buildDigest)
  const both = {}
  for (const project of PROJECTS) {
    const execution = verifyExecution(identities(report([project])), executed([project]))
    const outputs = proofOutputs(project, execution, selectionDigest, buildDigest)
    assert(Object.keys(outputs).every(key => !Object.hasOwn(both, key) && !Object.hasOwn(serial, key)))
    Object.assign(both, outputs)
  }
  assert.equal(serial.reference_desktop, both.project_desktop)
  assert.equal(serial.reference_mobile, both.project_mobile)
  assert.equal(serial.reference_selection, both.desktop_selection)
  assert.equal(serial.reference_selection, both.mobile_selection)
  assert.equal(serial.reference_build, both.desktop_build)
  assert.equal(serial.reference_build, both.mobile_build)
  const swapped = executed()
  Object.assign(swapped.suites[0].specs[0].tests[0], { status: 'skipped', expectedStatus: 'skipped', results: [{ status: 'skipped' }] })
  Object.assign(swapped.suites[0].specs[2].tests[0], { status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed' }] })
  const swappedReceipt = verifyExecution(identities(report([desktop])), swapped)
  assert.deepEqual([swappedReceipt.passed,swappedReceipt.skipped], [1,2])
  assert.notEqual(proofOutputs(desktop, swappedReceipt, selectionDigest, buildDigest).project_desktop, serial.reference_desktop)
  assert.throws(() => proofOutputs(desktop, combined, selectionDigest, buildDigest))
  assert.throws(() => proofOutputs('--serial-reference', swappedReceipt, selectionDigest, buildDigest))
})


test('whole static build receipt detects any bytes, path, lock or commit change and refuses incomplete or linked artifacts', () => {
  const temp = mkdtempSync(join(tmpdir(), 'r1-build-receipt-')), dist = join(temp, 'dist'), lock = join(temp, 'lock.json')
  const sha = value => createHash('sha256').update(value).digest('hex'), commit = 'a'.repeat(40)
  try {
    mkdirSync(join(dist, 'assets'), { recursive: true }); mkdirSync(join(dist,'.vite')); mkdirSync(join(dist,'example'))
    writeFileSync(join(dist, 'index.html'), 'home'); writeFileSync(join(dist,'example','index.html'),'example'); writeFileSync(join(dist, 'sitemap.xml'), 'sitemap')
    writeFileSync(join(dist,'.vite','manifest.json'),'{}'); writeFileSync(join(dist,'assets','sample.js'),'sample')
    writeFileSync(lock,'lock')
    writeFileSync(join(dist,'release-canary.json'),JSON.stringify({ schema: 1, commit, sitemap: sha('sitemap'), pages: {'':sha('home'),'example/':sha('example')} }))
    const original = staticBuildDigest(dist, lock, commit)
    assert.match(original,/^[a-f0-9]{64}$/); assert.equal(original, staticBuildDigest(dist,lock,commit))
    writeFileSync(join(dist,'assets','sample.js'),'changed'); assert.notEqual(original, staticBuildDigest(dist,lock,commit))
    writeFileSync(join(dist,'assets','sample.js'),'sample'); writeFileSync(join(dist,'extra.txt'),'extra'); assert.notEqual(original,staticBuildDigest(dist,lock,commit))
    rmSync(join(dist,'extra.txt')); assert.equal(original,staticBuildDigest(dist,lock,commit))
    writeFileSync(lock,'changed lock'); assert.notEqual(original,staticBuildDigest(dist,lock,commit)); writeFileSync(lock,'lock')
    assert.throws(() => staticBuildDigest(dist,lock,'b'.repeat(40)))
    symlinkSync(join(dist,'assets','sample.js'),join(dist,'linked')); assert.throws(() => staticBuildDigest(dist,lock,commit), /Unexpected non-file/); rmSync(join(dist,'linked'))
    writeFileSync(join(dist,'index.html'),'stale home'); assert.throws(() => staticBuildDigest(dist,lock,commit)); writeFileSync(join(dist,'index.html'),'home')
    rmSync(join(dist,'example','index.html')); assert.throws(() => staticBuildDigest(dist,lock,commit), /Missing or changed receipt page/); writeFileSync(join(dist,'example','index.html'),'example')
    rmSync(join(dist,'.vite','manifest.json')); assert.throws(() => staticBuildDigest(dist,lock,commit))
  } finally { rmSync(temp,{recursive:true,force:true}) }
})


test('actual aggregate shell requires both successful dependencies and matching exact build/selection receipts', () => {
  const path = fileURLToPath(new URL('../.github/workflows/checks.yml', import.meta.url))
  const workflow = readFileSync(path,'utf8')
  const match = workflow.match(/      - name: Require all original non-R1 checks and both exact R1 project executions\n[\s\S]*?        run: \|\n([\s\S]*?)\n  corpus:/)
  assert(match, 'Missing aggregate shell')
  const shell = match[1].split('\n').map(line => line.replace(/^          /,'')).join('\n')
  const valid = { PREFLIGHT_RESULT:'success', R1_RESULT:'success', PREFLIGHT_BUILD:'a'.repeat(64), DESKTOP_BUILD:'a'.repeat(64), MOBILE_BUILD:'a'.repeat(64), DESKTOP_SELECTION:'b'.repeat(64), MOBILE_SELECTION:'b'.repeat(64), DESKTOP_OUTCOME:'c'.repeat(64), MOBILE_OUTCOME:'d'.repeat(64) }
  const cases = [{}, {PREFLIGHT_RESULT:'failure'}, {PREFLIGHT_RESULT:'skipped'}, {PREFLIGHT_RESULT:'cancelled'}, {R1_RESULT:'failure'}, {R1_RESULT:'skipped'}, {R1_RESULT:'cancelled'}, {MOBILE_OUTCOME:''}, {DESKTOP_BUILD:'bogus'}, {MOBILE_BUILD:'e'.repeat(64)}, {DESKTOP_SELECTION:'f'.repeat(64)}]
  if (isRehearsalWorkflow(workflow)) {
    Object.assign(valid, { REFERENCE_BUILD:valid.PREFLIGHT_BUILD, REFERENCE_SELECTION:valid.DESKTOP_SELECTION, REFERENCE_DESKTOP:valid.DESKTOP_OUTCOME, REFERENCE_MOBILE:valid.MOBILE_OUTCOME })
    cases.push({REFERENCE_BUILD:''},{REFERENCE_BUILD:'e'.repeat(64)},{REFERENCE_SELECTION:'e'.repeat(64)},{REFERENCE_DESKTOP:'e'.repeat(64)},{REFERENCE_MOBILE:'e'.repeat(64)})
  }
  for (const [index, overrides] of cases.entries()) {
    const result = spawnSync('bash',['-c',shell],{env:{...process.env,...valid,...overrides},encoding:'utf8'})
    assert.equal(result.error,undefined)
    assert.equal(result.status===0,index===0,JSON.stringify(overrides))
  }
})
