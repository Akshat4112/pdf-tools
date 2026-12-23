import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { Worker } from 'node:worker_threads'
import { once } from 'node:events'
import { createWorkerJobOwner } from './worker-job.mjs'

const tick = () => new Promise(resolve => setImmediate(resolve))
function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { resolve, reject, promise }
}
test('cancel before allocation starts no worker', async () => {
  const job = createWorkerJobOwner(500)
  const p = job.run(() => assert.fail('allocated'), () => assert.fail('recognized'), () => assert.fail('published'))
  job.cancel()
  await assert.rejects(p, { name: 'AbortError' })
})
test('superseding an unresolved startup terminates once and publishes only the retry', async () => {
  const job = createWorkerJobOwner(500)
  const old = deferred(), outputs = []
  let terminated = 0, retryTerminated = 0
  const p = job.run(() => ({ ready: old.promise, terminate() { terminated++ } }), () => assert.fail('recognized old'), x => outputs.push(x))
  const fail = assert.rejects(p, { name: 'AbortError' })
  await tick()
  const retry = job.run(() => ({ ready: Promise.resolve('fresh'), terminate() { retryTerminated++ } }), x => x, x => outputs.push(x))
  old.resolve('old')
  await fail
  assert.equal(await retry, 'fresh')
  assert.deepEqual([terminated, retryTerminated, outputs], [1, 1, ['fresh']])
})
test('late recognition cannot publish after its job was cancelled', async () => {
  const job = createWorkerJobOwner(500)
  const recognition = deferred(), started = deferred()
  let terminated = 0
  const p = job.run(() => ({ ready: true, terminate() { terminated++ } }), () => { started.resolve(); return recognition.promise }, () => assert.fail('published'))
  await started.promise
  job.cancel()
  recognition.resolve('stale')
  await assert.rejects(p, { name: 'AbortError' })
  assert.equal(terminated, 1)
})
test('startup timeout settles a never-ready job; a retry can succeed', async () => {
  const job = createWorkerJobOwner(25)
  let terminated = 0
  await assert.rejects(job.run(() => ({ ready: new Promise(() => {}), terminate() { terminated++ } }), () => assert.fail('recognized'), () => assert.fail('published')), { name: 'TimeoutError' })
  assert.equal(await job.run(() => ({ ready: 'ok', terminate() { terminated++ } }), x => x, () => {}), 'ok')
  assert.equal(terminated, 2)
})
test('initialization errors terminate and preserve the error', async () => {
  const job = createWorkerJobOwner(500)
  const error = new Error('test failure')
  let terminated = 0
  await assert.rejects(job.run(() => ({ ready: Promise.reject(error), terminate() { terminated++ } }), () => assert.fail('recognized'), () => assert.fail('published')), e => e === error)
  assert.equal(terminated, 1)
})
test('reentrant cancellation during allocation disposes the returned handle', async () => {
  const job = createWorkerJobOwner(500)
  let terminated = 0
  await assert.rejects(job.run(() => {
    job.cancel()
    return { ready: Promise.reject(new Error('discard')), terminate() { terminated++ } }
  }, () => assert.fail('recognized'), () => assert.fail('published')), { name: 'AbortError' })
  assert.equal(terminated, 1)
})
test('actual worker and stalled loopback model: cancellation closes request, fresh worker reads', { timeout: 5000 }, async () => {
  const held = deferred(), closed = deferred(), outputs = []
  let count = 0, cleanups = 0
  const server = createServer((req, res) => {
    assert.equal(req.url, '/synthetic-model')
    if (++count === 1) {
      res.once('close', closed.resolve)
      held.resolve()
    } else res.end('fresh model')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const owner = createWorkerJobOwner(2000)
  function allocate() {
    const worker = new Worker(`
      const {workerData,parentPort}=require('node:worker_threads');
      require('node:http').get(workerData, r => {
        let data='';
        r.on('data', x => data+=x);
        r.on('end', () => parentPort.postMessage(data));
      });
    `, { eval: true, workerData: `http://127.0.0.1:${server.address().port}/synthetic-model` })
    return { ready: once(worker, 'message').then(([data]) => data), terminate() { cleanups++; void worker.terminate() } }
  }
  try {
    const first = owner.run(allocate, x => x, x => outputs.push(x))
    const fail = assert.rejects(first, { name: 'AbortError' })
    await held.promise
    owner.cancel()
    await Promise.all([fail, closed.promise])
    assert.equal(await owner.run(allocate, x => x, x => outputs.push(x)), 'fresh model')
    assert.deepEqual([count, cleanups, outputs], [2, 2, ['fresh model']])
  } finally {
    owner.cancel()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})
