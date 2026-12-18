import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

test('changing an active dependency cancels stale writeback and automatically runs with the new input', { timeout: 15000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-live-graph-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const parent = { id: 'graph-owner', session: { id: 'graph-owner', header: { id: 'graph-owner', cwd: root, agentPreset: 'theater' }, append() {} } }
  const children = []
  const registry = { get: (id) => id === parent.id ? parent : children.find((child) => child.id === id), async create(options) {
    const events = []
    const tools = new Map()
    const child = { id: options.sessionId, status: 'idle', tools,
      session: { id: options.sessionId, header: { id: options.sessionId, createdAt: 1, ...options.meta }, append(type, data) { events.push({ type, data }) }, snapshotEvents: () => events },
      ctx: { systemPrompt: { section() {} }, get: () => ({ register(def) { tools.set(def.name, def) }, guard() {}, restrict() {} }) },
      followup(message) { this.status = 'running'; this.packet = JSON.stringify(message) },
      cancel() { this.cancelled = true; this.status = 'idle'; events.push({ type: 'turn/end', data: { reason: { kind: 'aborted' } } }) },
      finish() { this.status = 'idle'; events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } }) },
    }
    options.setup(child.ctx, child)
    children.push(child)
    return { agent: child, async dispose() {} }
  } }
  const theater = createTheater({ get: (name) => name === 'agents' ? registry : undefined }, createStore(), createExtensions())
  const wait = async (predicate) => {
    const deadline = Date.now() + 10000
    while (Date.now() < deadline) {
      const state = await theater.state(parent.id)
      if (predicate(state)) return state
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.fail('Edited graph did not advance')
  }
  try {
    const imported = await theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      workflow: { enabled: true, mode: 'loop', maxRounds: 1 },
      skillFiles: [{ name: 'late-method', body: 'Late explicit method' }],
      nodes: [{ id: 'input', type: 'record', body: 'NEW REQUIRED INPUT' }, { id: 'worker', type: 'agent', role: 'planner' },
        { id: 'out', type: 'record' }, { id: 'method', type: 'skill', title: 'late-method' }],
      edges: [{ from: 'worker', to: 'out', role: 'target', loopLimit: 1 }],
    }, '', parent.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    await wait(() => children.length === 1 && children[0].status === 'running')
    assert.doesNotMatch(children[0].packet, /NEW REQUIRED INPUT/)
    const connected = await theater.connect(imported.project.id, 'input', 'worker', parent.id, 'source')
    assert.equal(connected.ok, true)
    const obsolete = await children[0].tools.get('edit_node').execute({ body: 'RESULT FROM OLD CONTEXT' })
    assert.equal(obsolete.error, 'stale-run')
    await wait(() => children.length === 2 && children[1].status === 'running')
    assert.equal(children[0].cancelled, true)
    assert.match(children[1].packet, /NEW REQUIRED INPUT/)
    assert.equal((await children[1].tools.get('edit_node').execute({ body: 'Result with required input' })).ok, true)
    children[1].finish()
    const complete = await wait((state) => state.project.workflow.status === 'complete')
    assert.equal(complete.project.nodes.find((node) => node.id === 'out').body, 'Result with required input')
    assert.equal(children.length, 2)
    await theater.setControls({ paused: true }, parent.id)
    assert.equal((await theater.connect(imported.project.id, 'method', 'worker', parent.id, 'skill')).ok, true)
    const updated = (await theater.state(parent.id)).project.nodes.find((node) => node.id === 'worker')
    assert.ok(updated.skillTrace.some((entry) => entry.name === 'late-method'))
    const preview = await theater.tool('preview', { projectId: imported.project.id, nodeId: 'worker' }, parent.id)
    assert.match(JSON.stringify(preview), /Late explicit method/)
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
