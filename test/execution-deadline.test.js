import assert from 'node:assert/strict'
import test from 'node:test'
import { agentTimeoutMs } from '../src/logic.js'
import { createExecutionDeadline } from '../src/runtime/execution-deadline.js'

test('execution time limits are opt-in and preserve sixty minutes and longer values', () => {
  for (const value of [undefined, null, {}, 0, -1, NaN, Infinity, 'invalid']) assert.equal(agentTimeoutMs(value), 0)
  assert.equal(agentTimeoutMs(60000), 60000)
  assert.equal(agentTimeoutMs({ agentTimeoutMs: 3600000 }), 3600000)
  assert.equal(agentTimeoutMs(7200000), 7200000)
})

test('extending an active deadline preserves its signal and replaces the original expiry', context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 })
  const deadline = createExecutionDeadline(900000)
  context.mock.timers.tick(600000)
  deadline.update(3600000)
  context.mock.timers.tick(300000)
  assert.equal(deadline.signal.aborted, false)
  context.mock.timers.tick(2699999)
  assert.equal(deadline.signal.aborted, false)
  context.mock.timers.tick(1)
  assert.equal(deadline.signal.aborted, true)
  assert.equal(deadline.signal.reason.name, 'TimeoutError')
  assert.equal(deadline.signal.reason.code, 'agent-timeout')
  assert.match(deadline.signal.reason.message, /60 minutes \(3600000 ms\)/)
  deadline.dispose()
})

test('disabled deadlines do not abort and can be changed or disposed during execution', context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 })
  const deadline = createExecutionDeadline(900000)
  deadline.update(0)
  context.mock.timers.tick(86400000)
  assert.equal(deadline.signal.aborted, false)
  deadline.update(172800000)
  context.mock.timers.tick(1)
  assert.equal(deadline.signal.aborted, false)
  deadline.dispose()
  context.mock.timers.tick(172800000)
  assert.equal(deadline.signal.aborted, false)
  const unlimited = createExecutionDeadline(0)
  context.mock.timers.tick(864000000)
  assert.equal(unlimited.signal.aborted, false)
  unlimited.dispose()
})

test('long explicit limits do not overflow the platform timer and shorter limits use elapsed run time', context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 })
  const deadline = createExecutionDeadline(2147483647 + 60000)
  context.mock.timers.tick(2147483647)
  assert.equal(deadline.signal.aborted, false)
  context.mock.timers.tick(59999)
  assert.equal(deadline.signal.aborted, false)
  context.mock.timers.tick(1)
  assert.equal(deadline.signal.aborted, true)
  deadline.dispose()
  const shortened = createExecutionDeadline(3600000)
  context.mock.timers.tick(600001)
  shortened.update(600000)
  assert.equal(shortened.signal.aborted, true)
  shortened.dispose()
})
