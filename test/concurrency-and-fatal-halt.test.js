import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds, cleanBlockingAlert, mergeClientSave, nodeInputHash, normalizeProject, teamDeliveryPlan } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { classifyNodeError, retryBlocked } from '../src/runtime/retry-policy.js'
import { exportOrchestration } from '../src/workflow/orchestration.js'

function stamp(project, ids) {
  for (const id of ids) {
    const node = project.nodes.find((item) => item.id === id)
    node.inputHash = nodeInputHash(project, node).hash
  }
}

function chain() {
  const project = normalizeProject({
    nodes: [
      { id: 'upstream', type: 'agent', status: 'generating', body: 'Rewrite the material' },
      { id: 'material', type: 'record', status: 'idle', body: 'Old material' },
      { id: 'writer', type: 'agent', status: 'done', body: 'Write the draft' },
      { id: 'draft', type: 'record', status: 'done', body: 'Current draft' },
      { id: 'reader', type: 'agent', status: 'idle', body: 'Continue from the draft' },
      { id: 'result', type: 'record', status: 'idle' },
    ],
    edges: [
      { from: 'upstream', to: 'material', role: 'target' },
      { from: 'material', to: 'writer', role: 'source' },
      { from: 'writer', to: 'draft', role: 'target' },
      { from: 'draft', to: 'reader', role: 'source' },
      { from: 'reader', to: 'result', role: 'target' },
    ],
  })
  stamp(project, ['writer', 'draft'])
  return project
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((ok, bad) => { resolve = ok; reject = bad })
  return { promise, resolve, reject }
}

async function openTheater() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-concurrency-halt-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const fetchImpl = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('network-forbidden') }
  const extensions = createExtensions()
  const theater = createTheater({ get() {} }, createStore(), extensions)
  return {
    extensions, theater, async close() {
      await theater.dispose()
      globalThis.fetch = fetchImpl
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}

async function waitFor(read, label) {
  const started = Date.now()
  let last = null
  while (Date.now() - started < 8000) {
    last = await read()
    if (last) return last
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`${label} timed out: ${JSON.stringify(last)}`)
}

async function nodeOf(theater, id) {
  const state = await theater.state()
  return state.project.nodes.find((node) => node.id === id) || null
}

test('a generating grandparent keeps the downstream agent from becoming ready', () => {
  const project = chain()
  assert.deepEqual(autoReadyIds(project), [])
  const upstream = project.nodes.find((node) => node.id === 'upstream')
  const material = project.nodes.find((node) => node.id === 'material')
  upstream.status = 'done'
  material.status = 'done'
  stamp(project, ['upstream', 'material', 'writer', 'draft'])
  assert.equal(autoReadyIds(project).includes('reader'), true)
  upstream.status = 'error'
  upstream.error = 'review-evidence-required'
  material.status = 'done'
  stamp(project, ['material', 'writer', 'draft'])
  assert.equal(autoReadyIds(project).includes('reader'), false)
})

test('an agent does not wait on its own target or a settled self write', () => {
  const project = normalizeProject({
    workflow: { enabled: true, mode: 'loop', maxRounds: 2 },
    nodes: [
      { id: 'writer', type: 'agent', status: 'idle', body: 'Revise the result', context: { includeTarget: true } },
      { id: 'result', type: 'record', status: 'idle' },
    ],
    edges: [
      { from: 'writer', to: 'result', role: 'target' },
      { from: 'result', to: 'writer', role: 'feedback' },
    ],
  })
  assert.deepEqual(autoReadyIds(project), ['writer'])
})

test('team delivery waits on every current input and a generating ancestor', () => {
  const project = chain()
  project.nodes.push(
    { id: 'team', type: 'team', title: 'Team', status: 'idle', channel: [] },
    { id: 'speaker', type: 'agent', title: 'Speaker', status: 'generating', liveSessionId: 'session-speaker' },
  )
  project.edges.push(
    { from: 'speaker', to: 'team', role: 'source' },
    { from: 'team', to: 'reader', role: 'source' },
    { from: 'draft', to: 'reader', role: 'source' },
  )
  const reader = project.nodes.find((node) => node.id === 'reader')
  reader.liveSessionId = ''
  reader.status = 'idle'
  const plan = teamDeliveryPlan(project, 'team', 'speaker', 'A new fact')
  assert.equal(plan.scheduleNodeIds.includes('reader'), false)
  const upstream = project.nodes.find((node) => node.id === 'upstream')
  const material = project.nodes.find((node) => node.id === 'material')
  upstream.status = 'done'
  material.status = 'done'
  stamp(project, ['upstream', 'material', 'writer', 'draft'])
  const released = teamDeliveryPlan(project, 'team', 'speaker', 'A new fact')
  assert.equal(released.scheduleNodeIds.includes('reader'), true)
  project.nodes.push({ id: 'brief', type: 'record', title: 'Brief', status: 'idle', frozen: true, body: 'Fixed constraints' })
  project.edges.push({ from: 'brief', to: 'reader', role: 'source' })
  const withFrozenBrief = teamDeliveryPlan(project, 'team', 'speaker', 'With brief')
  assert.equal(withFrozenBrief.scheduleNodeIds.includes('reader'), true)
})

test('a generating non-target ancestor behind a done writer blocks downstream', () => {
  const project = normalizeProject({
    nodes: [
      { id: 'raw', type: 'record', status: 'generating', body: 'Incoming raw' },
      { id: 'cleaned', type: 'record', status: 'done', body: 'Old cleaned' },
      { id: 'writer', type: 'agent', status: 'done', body: 'Write draft' },
      { id: 'draft', type: 'record', status: 'done', body: 'Old draft' },
      { id: 'reader', type: 'agent', status: 'idle', body: 'Consume draft' },
      { id: 'out', type: 'record', status: 'idle' },
    ],
    edges: [
      { from: 'raw', to: 'cleaned', role: 'source' },
      { from: 'cleaned', to: 'writer', role: 'source' },
      { from: 'writer', to: 'draft', role: 'target' },
      { from: 'draft', to: 'reader', role: 'source' },
      { from: 'reader', to: 'out', role: 'target' },
    ],
  })
  stamp(project, ['cleaned', 'writer', 'draft'])
  assert.equal(autoReadyIds(project).includes('reader'), false)
  project.nodes.find((node) => node.id === 'raw').status = 'done'
  stamp(project, ['raw', 'cleaned', 'writer', 'draft'])
  assert.equal(autoReadyIds(project).includes('reader'), true)
})

test('fatal, blocked, and credit failures keep their retry tier', () => {
  assert.equal(classifyNodeError('no-key').haltCanvas, true)
  assert.equal(classifyNodeError({ status: 403, message: 'authentication failed' }).action, 'settings')
  assert.equal(classifyNodeError('model not found').tier, 'fatal')
  assert.equal(classifyNodeError('provider-not-configured').action, 'settings')
  assert.equal(retryBlocked({ error: 'review-evidence-required' }), true)
  assert.equal(retryBlocked({ error: 'checks-not-completed' }), true)
  assert.equal(retryBlocked({ error: 'no-workspace-changes' }), true)
  assert.equal(retryBlocked({ error: 'agent-role-unavailable' }), true)
  assert.equal(retryBlocked({ error: 'bad-config' }), true)
  assert.equal(retryBlocked({ error: 'child-fault' }), false)
  assert.equal(retryBlocked({ error: 'empty-output' }), false)
  const credit = { type: 'record', status: 'error', error: '402 You have run out of credits' }
  assert.equal(retryBlocked(credit), false)
  assert.equal(classifyNodeError(credit.error, credit).retryable, true)
  assert.equal(retryBlocked({ type: 'record', status: 'error', error: 'media-unplayable' }), true)
  const blocked = normalizeProject({
    workflow: { enabled: true, mode: 'loop', maxRounds: 4 },
    nodes: [
      { id: 'reviewer', type: 'agent', status: 'error', error: 'review-evidence-required', attempts: 4, body: 'Review' },
      { id: 'notes', type: 'record', status: 'idle' },
      { id: 'next', type: 'agent', status: 'idle', body: 'Continue' },
      { id: 'out', type: 'record', status: 'idle' },
    ],
    edges: [
      { from: 'reviewer', to: 'notes', role: 'target' },
      { from: 'notes', to: 'next', role: 'source' },
      { from: 'next', to: 'out', role: 'target' },
    ],
  })
  assert.deepEqual(autoReadyIds(blocked, {}, null), [])
})

test('a client save cannot erase a blocking alert and export omits it', () => {
  const stored = normalizeProject({ id: 'projectalert1', title: 'Alert', blockingAlert: { id: 'alert-1', code: 'no-key', severity: 'fatal', nodeId: 'frame', nodeTitle: 'Frame', message: 'no-key', action: 'settings', pausedCanvas: true, at: '2026-11-24T00:00:00.000Z' } })
  const incoming = normalizeProject({ id: 'projectalert1', title: 'Alert', blockingAlert: null })
  mergeClientSave(stored, incoming, { nodeIds: [], edgeIds: [] })
  assert.equal(incoming.blockingAlert.code, 'no-key')
  assert.equal(cleanBlockingAlert({ id: '', code: 'no-key' }), null)
  const exported = exportOrchestration(stored, {}, [])
  assert.equal(Object.hasOwn(exported, 'blockingAlert'), false)
})

test('upstream retry and rerun abort a running downstream with no overlapping work', async () => {
  const h = await openTheater()
  const active = new Set()
  let overlap = false
  const entered = { downstream: deferred(), rerun: deferred(), retry: deferred() }
  let runs = 0
  const removeType = []
  const removeExec = []
  const register = (id, execute) => {
    removeType.push(h.extensions.registerNodeType({ id, group: 'text', executor: id, autoRun: true }))
    removeExec.push(h.extensions.registerNodeExecutor(id, execute))
  }
  const watch = (id, signal, gate) => new Promise((resolve, reject) => {
    if (active.size) overlap = true
    active.add(id)
    const finish = (error) => {
      active.delete(id)
      if (error) reject(error)
      else resolve()
    }
    signal.addEventListener('abort', () => finish(Object.assign(new Error('aborted'), { code: 'aborted' })), { once: true })
    gate.promise.then(() => finish(), finish)
  })
  register('stage-up', ({ signal }) => {
    runs += 1
    if (runs === 1) return { ok: true, body: 'First upstream' }
    return watch('up', signal, runs === 2 ? entered.rerun : entered.retry).then(() => ({ ok: true, body: `Upstream ${runs}` }))
  })
  register('stage-mid', () => ({ ok: true, body: 'Middle' }))
  register('stage-down', ({ signal }) => watch('down', signal, entered.downstream).then(() => ({ ok: true, body: 'Downstream' })))
  try {
    const projectId = (await h.theater.state()).activeProjectId
    const inserted = await h.theater.upsertNodes(projectId, [
      { id: 'up', type: 'stage-up' },
      { id: 'mid', type: 'stage-mid', upstream: [{ id: 'up', role: 'source' }] },
      { id: 'down', type: 'stage-down', upstream: [{ id: 'mid', role: 'source' }] },
    ])
    assert.equal(inserted.ok, true, JSON.stringify(inserted))
    assert.equal((await h.theater.generate(projectId, 'up')).ok, true)
    const rebuilt = await h.theater.generate(projectId, 'mid')
    assert.equal(rebuilt.ok, true, JSON.stringify(rebuilt))
    const first = h.theater.generate(projectId, 'down')
    await waitFor(async () => active.has('down') ? true : null, 'downstream start')
    const rerun = h.theater.retry(projectId, 'up')
    await waitFor(async () => !active.has('down') && active.has('up') ? true : null, 'rerun replaced downstream')
    assert.equal(overlap, false)
    entered.rerun.resolve()
    assert.equal((await rerun).ok, true)
    await first
    await waitFor(async () => {
      const node = await nodeOf(h.theater, 'up')
      return node?.status === 'done' ? node : null
    }, 'upstream rerun finish')
    assert.equal((await h.theater.generate(projectId, 'mid')).ok, true)
    const second = h.theater.generate(projectId, 'down')
    await waitFor(async () => active.has('down') ? true : null, 'downstream restart')
    const retried = h.theater.retry(projectId, 'up')
    await waitFor(async () => !active.has('down') && active.has('up') ? true : null, 'retry replaced downstream')
    assert.equal(overlap, false)
    entered.retry.resolve()
    assert.equal((await retried).ok, true)
    await second
    const view = await h.theater.state()
    assert.equal(view.project.nodes.find((node) => node.id === 'down').status, 'idle')
  } finally {
    entered.downstream.resolve()
    entered.rerun.resolve()
    entered.retry.resolve()
    removeExec.forEach((remove) => remove())
    removeType.forEach((remove) => remove())
    await h.close()
  }
})

test('unmanaged generate and team delivery cannot start an agent while upstream is generating or failed', async () => {
  const h = await openTheater()
  let release
  let started = 0
  const gate = deferred()
  const removeType = h.extensions.registerNodeType({ id: 'held-source', group: 'text', executor: 'held-source', autoRun: true })
  const removeExec = h.extensions.registerNodeExecutor('held-source', ({ signal }) => {
    started += 1
    if (started > 1) return { ok: false, error: 'child-fault' }
    return new Promise((resolve, reject) => {
      release = resolve
      signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { code: 'aborted' })), { once: true })
    }).then(() => ({ ok: true, body: 'Ready source' }))
  })
  try {
    const projectId = (await h.theater.state()).activeProjectId
    const inserted = await h.theater.upsertNodes(projectId, [
      { id: 'source', type: 'held-source' },
      { id: 'worker', type: 'agent', title: 'Worker', body: 'Wait for the source', upstream: [{ id: 'source', role: 'source' }] },
      { id: 'output', type: 'record', upstream: [{ id: 'worker', role: 'target' }] },
      { id: 'team', type: 'team', title: 'Team' },
      { id: 'speaker', type: 'agent', title: 'Speaker', body: 'Speak' },
    ])
    assert.equal(inserted.ok, true, JSON.stringify(inserted))
    assert.equal((await h.theater.connect(projectId, 'speaker', 'team', undefined, 'source')).ok, true)
    assert.equal((await h.theater.connect(projectId, 'team', 'worker', undefined, 'source')).ok, true)
    const running = h.theater.generate(projectId, 'source')
    await waitFor(async () => started === 1 ? true : null, 'source start')
    const view = structuredClone(await h.theater.state())
    view.project.nodes.find((node) => node.id === 'speaker').status = 'generating'
    const plan = teamDeliveryPlan(view.project, 'team', 'speaker', 'New fact')
    assert.equal(plan.scheduleNodeIds.includes('worker'), false)
    const blocked = await h.theater.generate(projectId, 'worker')
    assert.equal(blocked.error, 'workflow-dependency-not-ready')
    release({ ok: true, body: 'Ready source' })
    await running
    const accepted = await h.theater.retry(projectId, 'source')
    assert.equal(accepted.ok, true, JSON.stringify(accepted))
    const failed = await waitFor(async () => {
      const node = await nodeOf(h.theater, 'source')
      return node?.status === 'error' && String(node.error || '').includes('child-fault') ? node : null
    }, 'source failure')
    assert.match(String(failed.error), /child-fault/)
    const again = await h.theater.generate(projectId, 'worker')
    assert.equal(again.error, 'workflow-dependency-not-ready')
    const after = structuredClone(await h.theater.state())
    after.project.nodes.find((node) => node.id === 'speaker').status = 'generating'
    assert.equal(teamDeliveryPlan(after.project, 'team', 'speaker', 'After failure').scheduleNodeIds.includes('worker'), false)
  } finally {
    gate.resolve()
    release?.({ ok: true, body: 'closed' })
    removeExec()
    removeType()
    await h.close()
  }
})

test('a missing key fatal error halts the canvas and a settings update clears it', async () => {
  const h = await openTheater()
  const removeType = h.extensions.registerNodeType({ id: 'fatal-probe', group: 'media', executor: 'fatal-probe', autoRun: true })
  const removeExec = h.extensions.registerNodeExecutor('fatal-probe', () => ({ ok: false, error: 'no-key' }))
  try {
    const projectId = (await h.theater.state()).activeProjectId
    const inserted = await h.theater.upsertNodes(projectId, [
      { id: 'frame', type: 'fatal-probe', title: 'Frame', prompt: 'Draw the frame' },
      { id: 'sibling', type: 'fatal-probe', title: 'Sibling', prompt: 'Animate the scene' },
    ])
    assert.equal(inserted.ok, true, JSON.stringify(inserted))
    const failed = await h.theater.generate(projectId, 'frame', '')
    assert.equal(failed.error, 'no-key')
    const halted = await h.theater.state()
    assert.equal(halted.project.blockingAlert.severity, 'fatal')
    assert.equal(halted.project.blockingAlert.pausedCanvas, true)
    assert.equal(halted.project.blockingAlert.code, 'no-key')
    assert.equal(halted.project.nodes.find((node) => node.id === 'frame').error, 'no-key')
    const sibling = await h.theater.generate(projectId, 'sibling', '')
    assert.equal(sibling.error, 'canvas-halted')
    await h.theater.setControls({ paused: true }, '')
    const repaired = await h.theater.updateSettings({ agentTimeoutMs: 60000 }, '')
    assert.equal(repaired.ok, true, JSON.stringify(repaired))
    const cleared = await h.theater.state()
    assert.equal(cleared.project.blockingAlert ?? null, null)
    assert.notEqual(cleared.project.nodes.find((node) => node.id === 'frame').error, 'no-key')
    assert.equal(cleared.project.nodes.find((node) => node.id === 'frame').status, 'idle')
  } finally {
    removeExec()
    removeType()
    await h.close()
  }
})

test('a blocked graph-loop failure does not retry forever and dismissAlert can resume it', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-blocked-alert-'))
  const previous = process.env.DSH_PROFILE_DIR
  const fetchImpl = globalThis.fetch
  process.env.DSH_PROFILE_DIR = root
  globalThis.fetch = async () => { throw new Error('network-forbidden') }
  const extensions = createExtensions()
  let calls = 0
  const removeType = extensions.registerNodeType({ id: 'blocked-review', group: 'text', executor: 'blocked-review', autoRun: true })
  const removeExec = extensions.registerNodeExecutor('blocked-review', () => {
    calls += 1
    return calls === 1 ? { ok: false, error: 'review-evidence-required' } : { ok: true, body: 'Evidence accepted' }
  })
  const session = {
    id: 'lead-blocked', status: 'idle', followups: [], steers: [],
    session: { id: 'lead-blocked', header: { id: 'lead-blocked', cwd: root, agentPreset: 'theater' }, append() {}, snapshotEvents: () => [] },
    followup(message) { this.followups.push(message) }, steer(message) { this.steers.push(message) },
  }
  const agents = new Map([[session.id, session]])
  const theater = createTheater({ get: (name) => name === 'agents' ? agents : name === 'sessions' ? { get: (id) => id === session.id ? session.session : null } : undefined }, createStore(), extensions)
  theater.rememberLead(session)
  try {
    const controls = await theater.setControls({ autoRetry: null }, session.id)
    assert.equal(controls.autoRetry, null)
    const projectId = (await theater.state(session.id)).activeProjectId
    const saved = await theater.upsertNodes(projectId, [
      { id: 'review', type: 'blocked-review' },
      { id: 'next', type: 'agent', title: 'Next', body: 'Continue', upstream: [{ id: 'review', role: 'source' }] },
      { id: 'out', type: 'record', upstream: [{ id: 'next', role: 'target' }] },
    ], session.id)
    assert.equal(saved.ok, true, JSON.stringify(saved))
    const held = await waitFor(async () => {
      const view = await theater.state(session.id)
      const node = view.project.nodes.find((item) => item.id === 'review')
      return node?.error === 'review-evidence-required' && view.project.blockingAlert?.severity === 'blocked' ? view : null
    }, 'blocked alert')
    assert.equal(held.project.blockingAlert.pausedCanvas, false)
    assert.equal(held.project.blockingAlert.action, 'inspect')
    await new Promise((resolve) => setTimeout(resolve, 300))
    const quiet = await theater.state(session.id)
    assert.equal(quiet.project.nodes.find((node) => node.id === 'review').attempts, 1)
    assert.equal(calls, 1)
    assert.equal(autoReadyIds(quiet.project, {}, null).includes('next'), false)
    const dismissed = await theater.dismissAlert(projectId, quiet.project.blockingAlert.id, false, session.id)
    assert.equal(dismissed.cleared, true)
    assert.equal((await theater.state(session.id)).project.blockingAlert ?? null, null)
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.equal((await theater.state(session.id)).project.blockingAlert ?? null, null)
    const resumed = await theater.dismissAlert(projectId, '', { resume: true, retryNode: true }, session.id)
    assert.equal(resumed.ok, true)
    const done = await waitFor(async () => {
      const view = await theater.state(session.id)
      const node = view.project.nodes.find((item) => item.id === 'review')
      return node?.status === 'done' ? view : null
    }, 'resumed review')
    assert.equal(done.project.nodes.find((node) => node.id === 'review').body, 'Evidence accepted')
    assert.equal(calls, 2)
  } finally {
    removeExec()
    removeType()
    await theater.dispose()
    globalThis.fetch = fetchImpl
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
