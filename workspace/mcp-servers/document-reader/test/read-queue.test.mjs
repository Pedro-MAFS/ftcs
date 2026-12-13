import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { withReadSlot } from '../src/read-queue.ts'

test('only two reads run and each release starts the oldest waiting read', async () => {
  const { signal } = new AbortController()
  const started = []
  const gates = Array.from({ length: 5 }, () => Promise.withResolvers())
  const jobs = gates.map((gate, i) => withReadSlot(signal, () => {
    started.push(i)
    return gate.promise
  }))
  assert.deepEqual(started, [0, 1])
  for (const i of [1, 2, 0, 4, 3]) {
    gates[i].resolve(i)
    assert.equal(await jobs[i], i)
    if (i === 1) assert.deepEqual(started, [0, 1, 2])
    if (i === 2) assert.deepEqual(started, [0, 1, 2, 3])
  }
  assert.deepEqual(started, [0, 1, 2, 3, 4])
})

test('cancelled and expired waiters leave immediately, failed reads still release their slot', async () => {
  const { signal } = new AbortController()
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  const a = withReadSlot(signal, () => first.promise)
  const b = withReadSlot(signal, () => second.promise)
  const cancel = new AbortController()
  let skippedStarts = 0
  const skipped = async () => { skippedStarts++ }
  const cancelled = withReadSlot(cancel.signal, skipped)
  const expired = withReadSlot(AbortSignal.timeout(5), skipped)
  const next = withReadSlot(signal, async () => 'next')
  cancel.abort()
  await Promise.all([
    assert.rejects(cancelled, { name: 'AbortError' }),
    assert.rejects(expired, { name: 'TimeoutError' }),
    delay(10), // AbortSignal.timeout alone does not keep the Node event loop alive.
  ])
  first.reject(new Error('parse failed'))
  await assert.rejects(a, /parse failed/)
  assert.equal(await next, 'next')
  second.resolve()
  await b
  assert.equal(skippedStarts, 0)
})
