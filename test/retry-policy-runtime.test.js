import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { autoReadyIds, normalizeNode } from '../src/logic.js'
import { retryAllowed, retryDeadline, retryDelay } from '../src/runtime/retry-policy.js'

async function observe(theater, projectId, sessionId, predicate) {
  const until = Date.now() + 8000
  let status
  while (Date.now() < until) {
    status = await theater.workflowStatus(projectId, sessionId)
    if (predicate(status)) return status
    await delay(15)
  }
  throw new Error('Retry observation timed out: ' + JSON.stringify(status))
}

async function fixture(run) {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-retry-policy-'))
  const previous = process.env.DSH_PROFILE_DIR
  const fetch = globalThis.fetch
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  globalThis.fetch = async () => { throw new Error('No network permitted') }
  const session = { id: 'lead-retry', header: { cwd: root, agentPreset: 'theater' } }
  const ctx = { get: (name) => name === 'sessions' ? new Map([[session.id, session]]) : undefined }
  const extensions = createExtensions()
  const theater = createTheater(ctx, createStore(), extensions)
  theater.rememberLead({ session })
  try { await run({ theater, extensions, sessionId: session.id }) }
  finally {
    await theater.dispose()
    globalThis.fetch = fetch
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
}

function graph(type) {
  return { kind: 'theater-orchestration', version: 1, title: 'Retry repair', nodeTypes: [{ id: type, group: 'text', executor: type, autoRun: true }], nodes: [{ id: 'brief', type: 'record', body: 'Input' }, { id: 'worker', type, data: { enabled: false } }], edges: [{ from: 'brief', to: 'worker', role: 'source' }] }
}

test('missing configuration waits until a public node update repairs the input', { timeout: 12000 }, async () => fixture(async ({ theater, extensions, sessionId }) => {
  let calls = 0
  const remove = extensions.registerNodeExecutor('repair-config', ({ node }) => {
    calls += 1
    return node.data.enabled ? { ok: true, body: 'Repaired' } : { ok: false, error: 'bad-config', detail: 'Enable this input before execution' }
  })
  try {
    const imported = await theater.importOrchestration(graph('repair-config'), '', sessionId)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const id = imported.project.id
    const held = await observe(
      theater,
      id,
      sessionId,
      (status) => status.nodes.find((node) => node.id === 'worker')?.error === 'bad-config'
        && status.diagnostics.some((item) => item.message === 'Enable this input before execution'),
    )
    const diagnostic = held.diagnostics.find((item) => item.message === 'Enable this input before execution')
    assert.ok(diagnostic)
    await delay(2200)
    assert.equal(calls, 1)
    const repair = await theater.upsertNode(id, { id: 'worker', data: { enabled: true } }, sessionId)
    assert.equal(repair.ok, true, JSON.stringify(repair))
    const recovered = await observe(theater, id, sessionId, (status) => status.nodes.find((node) => node.id === 'worker')?.status === 'done')
    assert.equal(calls, 2)
    assert.equal(recovered.diagnostics.find((item) => item.id === diagnostic.id)?.status, 'resolved')
  } finally { remove() }
}))

test('missing executor resumes after registration and an explicit settings update without state polling', { timeout: 10000 }, async () => fixture(async ({ theater, extensions, sessionId }) => {
  let calls = 0
  const initial = extensions.registerNodeExecutor('repair-executor', () => { calls += 1; return { ok: false, error: 'executor-required' } })
  const imported = await theater.importOrchestration(graph('repair-executor'), '', sessionId)
  assert.equal(imported.ok, true, JSON.stringify(imported))
  const id = imported.project.id
  await observe(theater, id, sessionId, (status) => status.nodes.find((node) => node.id === 'worker')?.status === 'error')
  await delay(2200)
  assert.equal(calls, 1)
  initial()
  const replacement = extensions.registerNodeExecutor('repair-executor', () => { calls += 1; return { ok: true, body: 'Available' } })
  try {
    await theater.updateSettings({}, sessionId)
    await observe(theater, id, sessionId, (status) => status.nodes.find((node) => node.id === 'worker')?.status === 'done')
    assert.equal(calls, 2)
  } finally { replacement() }
}))

test('node pause and dispose cancel retry wakeups while preserving the recorded deadline', { timeout: 12000 }, async () => fixture(async ({ theater, extensions, sessionId }) => {
  let calls = 0
  const remove = extensions.registerNodeExecutor('pause-retry', () => {
    calls += 1
    if (calls === 1 || calls === 3) throw new Error('temporary executor failure')
    return { ok: true, body: 'Resumed' }
  })
  try {
    const imported = await theater.importOrchestration(graph('pause-retry'), '', sessionId)
    const id = imported.project.id
    const held = await observe(theater, id, sessionId, (status) => status.nodes.find((node) => node.id === 'worker')?.status === 'error')
    const deadline = held.nodes.find((node) => node.id === 'worker').resumeAt
    await theater.upsertNode(id, { id: 'worker', paused: true }, sessionId)
    await delay(2200)
    assert.equal(calls, 1)
    const paused = await theater.workflowStatus(id, sessionId)
    assert.equal(paused.nodes.find((node) => node.id === 'worker').resumeAt, deadline)
    await theater.upsertNode(id, { id: 'worker', paused: false }, sessionId)
    await observe(theater, id, sessionId, (status) => status.nodes.find((node) => node.id === 'worker')?.status === 'done')
    assert.equal(calls, 2)
    const pending = await theater.importOrchestration(graph('pause-retry'), '', sessionId)
    assert.equal(pending.ok, true)
    await observe(theater, pending.project.id, sessionId, (status) => status.nodes.find((node) => node.id === 'worker')?.status === 'error')
    await theater.dispose()
    const stopped = calls
    await delay(2200)
    assert.equal(calls, stopped)
  } finally { remove() }
}))

test('no-cap attempts survive normalization beyond 99 and backoff never spins', () => {
  assert.equal(normalizeNode({ type: 'agent', attempts: 1000 }).attempts, 1000)
  assert.equal(retryAllowed(1000, null), true)
  assert.equal(retryAllowed(1000, 999), false)
  assert.deepEqual([1, 2, 3, 6, 99, 1000].map(retryDelay), [2000, 4000, 8000, 60000, 60000, 60000])
  const node = { id: 'worker', type: 'agent', status: 'error', error: 'temporary', attempts: 1000, resumeAt: retryDeadline(1000, 1000) }
  const project = { nodes: [node, { id: 'output', type: 'record' }], edges: [{ from: node.id, to: 'output', role: 'target' }] }
  assert.deepEqual(autoReadyIds(project, {}, null, 60999), [])
  assert.deepEqual(autoReadyIds(project, {}, null, 61000), ['worker'])
  assert.deepEqual(autoReadyIds(project, {}, 999, 61000), [])
})
