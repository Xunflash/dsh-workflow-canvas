import assert from 'node:assert/strict'
import test from 'node:test'
import { createSerialQueue } from '../src/runtime/serial-queue.js'

test('unrelated async operations serialize while nested calls remain reentrant', async () => {
  const enqueue = createSerialQueue()
  const trace = []
  const first = enqueue(async () => {
    trace.push('first')
    await new Promise((resolve) => setTimeout(resolve, 20))
    await enqueue(() => { trace.push('nested') })
    trace.push('end')
  })
  await new Promise((resolve) => setTimeout(resolve, 5))
  const second = enqueue(() => { trace.push('second') })
  await Promise.all([first, second])
  assert.deepEqual(trace, ['first', 'nested', 'end', 'second'])
})

test('a failed update does not poison the queue', async () => {
  const enqueue = createSerialQueue()
  await assert.rejects(enqueue(() => { throw new Error('expected') }))
  assert.equal(await enqueue(() => 42), 42)
})
