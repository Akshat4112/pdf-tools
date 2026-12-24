import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FILTER, PROJECTS, identities, proofOutputs, verifyCurrentSerialCommand, verifyExecution, verifyPartition } from './verify_r1_project_equivalence.mjs'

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

test('original gate/filter/client cannot drift silently', () => {
  const workflow = `      - name: R1 browser regression checks\n        run: npm run test:pages-ui -- --max-failures=1 --grep-invert '${FILTER}'`
  const pkg = { scripts: { 'test:pages-ui': 'tsc -p tsconfig.e2e.json --noEmit && playwright test' }, devDependencies: { '@playwright/test': '1.58.2' } }
  verifyCurrentSerialCommand(workflow, pkg)
  assert.throws(() => verifyCurrentSerialCommand(workflow.replace('max-failures=1','max-failures=2'), pkg))
  assert.throws(() => verifyCurrentSerialCommand(workflow + '\n' + workflow, pkg))
  assert.throws(() => verifyCurrentSerialCommand(workflow + ' --project=desktop-chromium', pkg), /full line/)
  assert.throws(() => verifyCurrentSerialCommand(workflow + '\n          --project=desktop-chromium', pkg), /continuation/)
  assert.throws(() => verifyCurrentSerialCommand(workflow, { ...pkg, scripts: {} }))
  assert.throws(() => verifyCurrentSerialCommand(workflow, { ...pkg, devDependencies: { '@playwright/test': '1.59.0' } }))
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
  const selectionDigest = 'a'.repeat(64)
  const combined = verifyExecution(identities(report()), executed(PROJECTS))
  const serial = proofOutputs('--serial-reference', combined, selectionDigest)
  const both = {}
  for (const project of PROJECTS) {
    const execution = verifyExecution(identities(report([project])), executed([project]))
    const outputs = proofOutputs(project, execution, selectionDigest)
    assert(Object.keys(outputs).every(key => !Object.hasOwn(both, key) && !Object.hasOwn(serial, key)))
    Object.assign(both, outputs)
  }
  assert.equal(serial.reference_desktop, both.project_desktop)
  assert.equal(serial.reference_mobile, both.project_mobile)
  assert.equal(serial.reference_selection, both.desktop_selection)
  assert.equal(serial.reference_selection, both.mobile_selection)
  const swapped = executed()
  Object.assign(swapped.suites[0].specs[0].tests[0], { status: 'skipped', expectedStatus: 'skipped', results: [{ status: 'skipped' }] })
  Object.assign(swapped.suites[0].specs[2].tests[0], { status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed' }] })
  const swappedReceipt = verifyExecution(identities(report([desktop])), swapped)
  assert.deepEqual([swappedReceipt.passed,swappedReceipt.skipped], [1,2])
  assert.notEqual(proofOutputs(desktop, swappedReceipt, selectionDigest).project_desktop, serial.reference_desktop)
  assert.throws(() => proofOutputs(desktop, combined, selectionDigest))
  assert.throws(() => proofOutputs('--serial-reference', swappedReceipt, selectionDigest))
})
