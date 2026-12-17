import assert from 'node:assert/strict'
import test from 'node:test'
import { assistantText, turnFailure, conversationOf, sessionToolFailures } from '../src/runtime/session-events.js'

test('a reused session cannot mistake old errors or answers for the new run', () => {
  const events = [{ type: 'assistant/message', data: { message: { content: 'old answer' } } },
    { type: 'turn/end', data: { reason: { kind: 'error', error: 'old failure' } } }]
  const session = { snapshotEvents: () => events }
  const start = events.length
  assert.equal(turnFailure(session, start), '')
  assert.equal(assistantText(session, start), '')
  events.push({ type: 'assistant/message', data: { message: { content: 'new answer' } } })
  assert.equal(assistantText(session, start), 'new answer')
  assert.deepEqual(conversationOf(session, start), [{ role: 'assistant', text: 'new answer' }])
})

test('only a completed host turn is successful even if output was saved before its end', () => {
  for (const [reason, expected] of [
    [{ kind: 'completed' }, /^$/],
    [{ kind: 'aborted', reason: { kind: 'user' } }, /^aborted$/],
    [{ kind: 'aborted', reason: { kind: 'parent' } }, /^aborted$/],
    [{ kind: 'blocked' }, /等待审批/],
    [{ kind: 'error', error: { message: 'real host failure', code: 'UNKNOWN' } }, /real host failure/],
    [{ kind: 'max-tokens' }, /输出上限/],
    [{ kind: 'interrupted' }, /被中断/],
    [{ kind: 'forked' }, /被中断/],
    [{ kind: 'future-host-reason' }, /未正常结束/],
    [null, /未正常结束/],
  ]) {
    const session = { snapshotEvents: () => [
      { type: 'tool/call', data: { callId: 'save', name: 'edit_node' } },
      { type: 'tool/result', data: { message: { source: { callId: 'save' }, content: [{ text: '{"ok":true}' }] } } },
      { type: 'assistant/message', data: { message: { content: 'Saved result.' } } },
      { type: 'turn/end', data: { reason } },
    ] }
    assert.match(turnFailure(session), expected, reason?.kind || 'missing reason')
  }
})

test('new turn boundaries isolate historical cancellations and token limits', () => {
  const events = [
    { type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } },
    { type: 'turn/end', data: { reason: { kind: 'max-tokens' } } },
  ]
  const session = { snapshotEvents: () => events }
  const start = events.length
  assert.equal(turnFailure(session, start), '')
  events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
  assert.equal(turnFailure(session, start), '')
})

test('native tool errors and ok:false payloads are captured, not just wrapped local tools', () => {
  const session = { snapshotEvents: () => [
    { type: 'tool/call', data: { callId: 'one', name: 'glob' } },
    { type: 'tool/result', data: { message: { source: { callId: 'one' }, isError: true, content: [{ text: 'permission denied' }] } } },
    { type: 'tool/call', data: { callId: 'two', name: 'send_message' } },
    { type: 'tool/result', data: { message: { callId: 'two', content: [{ text: '{"ok":false,"error":"no-agent"}' }] } } },
    { type: 'tool/result', data: { message: { content: [{ text: '{"ok":true}' }] } } },
  ] }
  assert.deepEqual(sessionToolFailures(session).map((item) => item.name), ['glob', 'send_message'])
})

test('context feedback retains visible messages, not private reasoning blocks', () => {
  const session = { snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [
    { type: 'thinking', text: 'private reasoning' },
    { type: 'text', text: 'visible result' },
  ] } } }] }
  assert.equal(assistantText(session), 'visible result')
  assert.deepEqual(conversationOf(session), [{ role: 'assistant', text: 'visible result' }])
})

test('failing command output is retained so the next development round can diagnose it', () => {
  const session = { snapshotEvents: () => [
    { type: 'tool/call', data: { callId: 'check', name: 'run_check' } },
    { type: 'tool/result', data: { message: { source: { callId: 'check' }, content: [
      { type: 'text', text: JSON.stringify({ ok: false, error: 'run', output: 'AssertionError: actual 1, expected 2' }) },
    ] } } },
  ] }
  assert.match(sessionToolFailures(session)[0].message, /AssertionError: actual 1, expected 2/)
})
