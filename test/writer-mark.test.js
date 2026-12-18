import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeNode } from '../src/logic.js'

const blankWriter = { source: '', sessionId: '' }

test('normalizeNode keeps a child writer when the session is present', () => {
  const node = normalizeNode({
    type: 'record',
    writer: { source: 'child', sessionId: 'child-session-1', extra: true },
  })
  assert.deepEqual(node.writer, { source: 'child', sessionId: 'child-session-1' })
})

test('normalizeNode keeps a model writer when the session is empty', () => {
  const node = normalizeNode({
    type: 'record',
    writer: { source: 'model', sessionId: '' },
  })
  assert.deepEqual(node.writer, { source: 'model', sessionId: '' })
})

test('normalizeNode clears a child writer that has no session', () => {
  const node = normalizeNode({
    type: 'record',
    writer: { source: 'child', sessionId: '' },
  })
  assert.deepEqual(node.writer, blankWriter)
})

test('normalizeNode clears a forged writer source', () => {
  const node = normalizeNode({
    type: 'record',
    writer: { source: 'lead', sessionId: 'child-session-1' },
  })
  assert.deepEqual(node.writer, blankWriter)
})

test('normalizeNode keeps an empty writer when the field is missing', () => {
  const node = normalizeNode({ type: 'record' })
  assert.equal(Object.hasOwn(node, 'writer'), true)
  assert.deepEqual(node.writer, blankWriter)
})
