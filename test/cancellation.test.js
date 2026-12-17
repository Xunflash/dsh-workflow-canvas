import assert from 'node:assert/strict'
import test from 'node:test'
import { withAbort } from '../src/runtime/cancellation.js'

test('an uncooperative executor cannot hold the scheduler after cancellation', async () => {
  const controller = new AbortController()
  let called = false
  const result = withAbort(() => { called = true; return new Promise(() => {}) }, controller.signal)
  controller.abort(new Error('cancelled'))
  await assert.rejects(result, /cancelled/)
  assert.equal(called, false)
})

test('late rejection is observed after cancellation and cannot become a result', async () => {
  const controller = new AbortController()
  let rejectLate
  const result = withAbort(() => new Promise((_resolve, reject) => { rejectLate = reject }), controller.signal)
  await Promise.resolve()
  controller.abort(new Error('cancelled'))
  await assert.rejects(result, /cancelled/)
  rejectLate(new Error('late result'))
  await new Promise((resolve) => setTimeout(resolve, 10))
})
