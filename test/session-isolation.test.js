import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'
import { loadCanvas } from '../src/workspace.js'

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-session-scope-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const sessions = new Map()
  const agents = new Map()
  const directories = new Map()
  const services = { agents: { get: (id) => agents.get(id) }, sessions: { get: (id) => sessions.get(id) },
    workingDirectory: { get: (session) => directories.get(session.id) || session.header.cwd } }
  const ctx = { get: (name) => services[name] }
  const store = createStore()
  const extensions = createExtensions()
  const theater = createTheater(ctx, store, extensions)
  async function session(id, folder, { live = true, parentSession } = {}) {
    const cwd = path.join(root, folder)
    await mkdir(cwd, { recursive: true })
    const value = { id, header: { id, cwd, ...(parentSession ? { parentSession } : {}) } }
    sessions.set(id, value)
    if (live) agents.set(id, { id, session: value })
    return value
  }
  return { root, store, theater, extensions, services, sessions, agents, directories, session,
    async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    } }
}

test('new directories never inherit global projects or each other, even during concurrent first loads', async () => {
  const h = await fixture()
  try {
    const legacy = await h.theater.createProject('Unrelated legacy canvas')
    await h.theater.upsertNode(legacy.activeProjectId, { id: 'legacy-private', type: 'record', body: 'PRIVATE GLOBAL CONTENT' })
    const before = JSON.stringify(await h.store.snapshot())
    await h.session('session-a', 'a')
    await h.session('session-b', 'b')
    await h.session('session-a-second-view', 'a')
    const [a, b, same] = await Promise.all(['session-a', 'session-b', 'session-a-second-view'].map((id) => h.theater.state(id)))
    assert.notEqual(a.activeProjectId, b.activeProjectId)
    assert.equal(a.activeProjectId, same.activeProjectId)
    for (const state of [a, b, same]) {
      assert.equal(state.projects.length, 1)
      assert.doesNotMatch(JSON.stringify(state), /PRIVATE GLOBAL CONTENT|Unrelated legacy canvas|legacy-private/)
    }
    assert.equal(JSON.stringify(await h.store.snapshot()), before)
  } finally { await h.close() }
})

test('an unopened agent resolves its own loaded session and effective directory without falling back globally', async () => {
  const h = await fixture()
  try {
    await h.session('session-offline', 'original', { live: false })
    const directory = path.join(h.root, 'current')
    await mkdir(directory)
    h.directories.set('session-offline', directory)
    const state = await h.theater.state('session-offline')
    assert.equal(state.ok, true)
    assert.equal((await loadCanvas(directory)).activeProjectId, state.activeProjectId)
    assert.equal(await loadCanvas(path.join(h.root, 'original')), null)
    assert.notEqual((await h.theater.state()).activeProjectId, state.activeProjectId)
  } finally { await h.close() }
})

test('unknown or not-ready sessions cannot read, save or schedule the global canvas and recover when ready', async () => {
  const h = await fixture()
  try {
    const global = await h.theater.state()
    const before = JSON.stringify(await h.store.snapshot())
    await assert.rejects(h.theater.state('session-loading'), { code: 'session-workspace-unavailable' })
    await assert.rejects(h.theater.revision('session-loading'), { code: 'session-workspace-unavailable' })
    await assert.rejects(h.theater.saveProject(global.project, 'session-loading'), { code: 'session-workspace-unavailable' })
    assert.equal(JSON.stringify(await h.store.snapshot()), before)
    await h.session('session-loading', 'ready')
    assert.notEqual((await h.theater.state('session-loading')).activeProjectId, global.activeProjectId)
  } finally { await h.close() }
})

test('agent timeout changes from a workspace survive later reads and service restart', async () => {
  const harness = await fixture()
  let reopened
  try {
    await harness.session('timeout-owner', 'workspace')
    const updated = await harness.theater.updateSettings({ agentTimeoutMs: 3600000 }, 'timeout-owner')
    assert.equal(updated.settings.agentTimeoutMs, 3600000)
    assert.equal((await harness.theater.state('timeout-owner')).settings.agentTimeoutMs, 3600000)
    await harness.theater.dispose()
    reopened = createTheater({ get: (name) => harness.services[name] }, createStore(), createExtensions())
    assert.equal((await reopened.state('timeout-owner')).settings.agentTimeoutMs, 3600000)
  } finally {
    await reopened?.dispose()
    await harness.close()
  }
})

test('settings update an already running executor deadline without restarting its work', { timeout: 10000 }, async context => {
  const harness = await fixture()
  let pending
  let signal
  let started
  const running = new Promise(resolve => { started = resolve })
  let now = Date.now()
  context.mock.method(Date, 'now', () => now)
  const unregister = harness.extensions.registerNodeExecutor('deadline-probe', request => {
    signal = request.signal
    started()
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  })
  try {
    await harness.session('deadline-owner', 'active-workspace')
    await harness.theater.setControls({ paused: true, autoRetry: 0 }, 'deadline-owner')
    await harness.theater.updateSettings({ agentTimeoutMs: 900000 }, 'deadline-owner')
    const imported = await harness.theater.importOrchestration({
      kind: 'theater-orchestration', version: 1, title: 'Deadline update',
      nodeTypes: [{ id: 'deadline-probe', group: 'text', executor: 'deadline-probe', autoRun: true }],
      nodes: [{ id: 'worker', type: 'deadline-probe' }], edges: [],
    }, '', 'deadline-owner')
    assert.equal(imported.ok, true)
    pending = harness.theater.generate(imported.project.id, 'worker', 'deadline-owner')
    await running
    now += 16 * 60000
    await harness.theater.updateSettings({ agentTimeoutMs: 3600000 }, 'deadline-owner')
    assert.equal(signal.aborted, false)
    assert.equal((await harness.theater.state('deadline-owner')).project.nodes.find(node => node.id === 'worker').status, 'generating')
    await harness.theater.updateSettings({ agentTimeoutMs: 0 }, 'deadline-owner')
    now += 2 * 60 * 60000
    assert.equal(signal.aborted, false)
    await harness.theater.updateSettings({ agentTimeoutMs: 3600000 }, 'deadline-owner')
    assert.equal(signal.aborted, true)
    assert.equal(signal.reason.code, 'agent-timeout')
    assert.match(signal.reason.message, /60 minutes/)
    await pending
    const finished = (await harness.theater.state('deadline-owner')).project.nodes.find(node => node.id === 'worker')
    assert.equal(finished.status, 'error')
    assert.match(finished.error, /configured timeout of 60 minutes/)
  } finally {
    await harness.close()
    await pending
    unregister()
  }
})

test('public canvas preparation restores a persisted owner without sending a prompt or falling back globally', async () => {
  const h = await fixture()
  let resumes = 0
  try {
    const global = JSON.stringify(await h.store.snapshot())
    h.services.sessionController = { async resolveAgent(id) {
      resumes += 1
      if (id !== 'restored-owner') return { error: { code: 'session/not-found', message: 'Unknown session' } }
      await h.session(id, 'persisted-workspace')
      return { agent: h.agents.get(id) }
    } }
    assert.equal((await h.theater.prepareSession('missing-owner')).error, 'session/not-found')
    assert.equal(JSON.stringify(await h.store.snapshot()), global)
    assert.equal((await h.theater.prepareSession('restored-owner')).ok, true)
    const restored = await h.theater.state('restored-owner')
    assert.equal(restored.ok, true)
    assert.equal((await loadCanvas(path.join(h.root, 'persisted-workspace'))).activeProjectId, restored.activeProjectId)
    assert.equal((await h.theater.prepareSession('restored-owner')).ok, true)
    assert.equal(resumes, 2)
  } finally { await h.close() }
})

test('stale saves cannot import an unseen project into another directory or forge its execution owner', async () => {
  const h = await fixture()
  try {
    await h.session('session-a', 'a')
    await h.session('session-b', 'b')
    const a = await h.theater.createProject('A only', 'session-a')
    const b = await h.theater.state('session-b')
    await assert.rejects(h.theater.saveProject(a.project, 'session-b'), { code: 'no-project' })
    assert.equal((await h.theater.state('session-b')).projects.length, b.projects.length)
    const forged = structuredClone(a.project)
    forged.executionSessionId = 'session-b'
    assert.equal((await h.theater.saveProject(forged, 'session-a')).ok, true)
    assert.equal((await h.theater.state('session-a')).project.executionSessionId, 'session-a')
    assert.equal((await loadCanvas(path.join(h.root, 'a'))).projects[a.activeProjectId].executionSessionId, 'session-a')
  } finally { await h.close() }
})

test('saving an earlier canvas preserves the active imported project and its execution owner', async () => {
  const harness = await fixture()
  try {
    await harness.session('import-owner', 'workspace')
    const original = await harness.theater.state('import-owner')
    const imported = await harness.theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      title: 'Imported canvas', nodes: [{ id: 'brief', type: 'record', body: 'Task inputs' }], edges: [] }, '', 'import-owner')
    assert.equal(imported.ok, true)
    const pending = structuredClone(original.project)
    pending.viewport = { x: 140, y: 90, zoom: 0.8 }
    const saved = await harness.theater.saveProject(pending, 'import-owner')
    assert.equal(saved.ok, true)
    assert.equal(saved.project.id, pending.id)
    assert.deepEqual(saved.project.viewport, pending.viewport)
    const current = await harness.theater.state('import-owner')
    assert.equal(current.activeProjectId, imported.project.id)
    assert.equal(current.project.executionSessionId, 'import-owner')
  } finally { await harness.close() }
})

test('child sandbox paths and unresolved parent sessions never select an unrelated canvas', async () => {
  const h = await fixture()
  try {
    await h.session('session-parent', 'parent')
    await h.session('session-child', 'sandbox', { parentSession: 'session-parent' })
    await h.session('session-orphan', 'orphan', { parentSession: 'session-missing' })
    const parent = await h.theater.state('session-parent')
    assert.equal((await h.theater.state('session-child')).activeProjectId, parent.activeProjectId)
    assert.equal(await loadCanvas(path.join(h.root, 'sandbox')), null)
    await assert.rejects(h.theater.state('session-orphan'), { code: 'session-workspace-unavailable' })
    assert.equal(await loadCanvas(path.join(h.root, 'orphan')), null)
  } finally { await h.close() }
})

test('sessions sharing a directory keep their own current project and default edits across reloads', async () => {
  const h = await fixture()
  let restored
  try {
    await h.session('session-a', 'shared')
    await h.session('session-b', 'shared')
    await h.theater.updateSettings({ runMode: 'manual' }, 'session-a')
    const a = await h.theater.createProject('A selected', 'session-a')
    const b = await h.theater.createProject('B selected', 'session-b')
    assert.equal((await h.theater.state('session-a')).activeProjectId, a.activeProjectId)
    assert.equal((await h.theater.state('session-b')).activeProjectId, b.activeProjectId)
    await h.theater.upsertNode(undefined, { id: 'same-node', type: 'record', body: 'A content' }, 'session-a')
    await h.theater.upsertNode(undefined, { id: 'same-node', type: 'record', body: 'B content' }, 'session-b')
    assert.equal((await h.theater.state('session-a')).project.nodes.find((node) => node.id === 'same-node').body, 'A content')
    assert.equal((await h.theater.state('session-b')).project.nodes.find((node) => node.id === 'same-node').body, 'B content')
    await h.theater.dispose()
    restored = createTheater({ get: (name) => h.services[name] }, h.store, createExtensions())
    const reloadedA = await restored.state('session-a')
    const reloadedB = await restored.state('session-b')
    assert.equal(reloadedA.activeProjectId, a.activeProjectId)
    assert.equal(reloadedB.activeProjectId, b.activeProjectId)
    assert.equal(reloadedA.project.executionSessionId, 'session-a')
    assert.equal(reloadedB.project.executionSessionId, 'session-b')
    await restored.setActive(b.activeProjectId, 'session-a')
    await restored.setActive(a.activeProjectId, 'session-b')
    assert.equal((await restored.state('session-a')).activeProjectId, b.activeProjectId)
    assert.equal((await restored.state('session-b')).activeProjectId, a.activeProjectId)
  } finally { await restored?.dispose(); await h.close() }
})

test('discussion cannot send canvas material to an unrelated conversation or root session', async () => {
  const h = await fixture()
  try {
    await h.session('session-source', 'source')
    await h.session('session-target', 'target')
    const received = { source: [], target: [] }
    h.agents.get('session-source').followup = (message) => received.source.push(message)
    h.agents.get('session-target').followup = (message) => received.target.push(message)
    const source = await h.theater.createProject('Source project', 'session-source')
    const target = await h.theater.createProject('Target project', 'session-target')
    await h.theater.upsertNode(source.activeProjectId, { id: 'same-node', type: 'record', body: 'SOURCE NODE CONTENT' }, 'session-source')
    await h.theater.upsertNode(target.activeProjectId, { id: 'same-node', type: 'record', body: 'TARGET NODE CONTENT' }, 'session-target')
    const result = await h.theater.discuss({ sessionId: 'session-source', targetSessionId: 'session-target',
      projectId: source.activeProjectId, nodeIds: ['same-node'] })
    assert.equal(result.ok, false)
    assert.equal(result.error, 'discussion-connected-child-required')
    const self = await h.theater.discuss({ sessionId: 'session-source', targetSessionId: 'session-source', projectId: source.activeProjectId, nodeIds: ['same-node'] })
    assert.equal(self.error, 'discussion-connected-child-required')
    assert.equal(received.source.length, 0)
    assert.equal(received.target.length, 0)
  } finally { await h.close() }
})
