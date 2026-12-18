import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const BODY = '这一页已经写好。'

function hostRegistry(parent) {
  const agents = new Map([[parent.id, parent]])
  const created = []
  const byAgent = new Map()
  return {
    created,
    byAgent,
    get(id) { return agents.get(id) || null },
    async create(options) {
      const sessionId = options.sessionId
      const events = []
      const tools = new Map()
      const bag = {
        register(definition) { tools.set(definition.name, definition) },
        guard() {},
        restrict() {},
      }
      const child = {
        id: sessionId,
        status: 'idle',
        followups: [],
        steers: [],
        started: false,
        tools,
        events,
        session: {
          id: sessionId,
          header: { id: sessionId, createdAt: 1, parentSession: parent.id, ...(options.meta || {}) },
          append(type, data) { events.push({ type, data }) },
          snapshotEvents: () => events,
        },
        ctx: {
          systemPrompt: { section() {}, getSectionOrder() { return 0 } },
          get(name) { return name === 'tools' ? bag : undefined },
          on() {},
        },
        followup(message) {
          this.followups.push(message)
          if (this.started) return
          this.started = true
          const agentId = this.ctx.__aitBox?.target?.agentId || ''
          this.agentId = agentId
          byAgent.set(agentId, this)
          this.onStart?.(this)
        },
        steer(message) { this.steers.push(message) },
        cancel() { this.status = 'idle' },
      }
      options.setup?.(child.ctx, child)
      agents.set(sessionId, child)
      created.push(child)
      return { agent: child, async dispose() {} }
    },
  }
}

async function openTheater() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-child-fault-retry-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const cwd = path.join(root, 'lead')
  await mkdir(cwd, { recursive: true })
  const parent = {
    id: 'session-lead',
    status: 'idle',
    followups: [],
    steers: [],
    session: {
      id: 'session-lead',
      header: { id: 'session-lead', cwd, createdAt: 1 },
      append() {},
      snapshotEvents: () => [],
    },
    followup(message) { this.followups.push(message) },
    steer(message) { this.steers.push(message) },
  }
  const registry = hostRegistry(parent)
  const sessions = new Map([[parent.id, parent.session]])
  const extensions = createExtensions()
  const ctx = {
    get: (name) => name === 'agents' ? registry : name === 'sessions' ? { get: (id) => sessions.get(id) } : name === 'workingDirectory' ? { get: (session) => session.header.cwd } : undefined,
  }
  const theater = createTheater(ctx, createStore(), extensions)
  return {
    root, previous, cwd, parent, registry, extensions, theater,
    async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}

function orchestration() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '可恢复的子智能体故障',
    nodes: [
      { id: 'scribe', type: 'agent', title: '写页', role: 'writer', body: '把这一页写成一句正文。', x: 40, y: 80 },
      { id: 'page', type: 'record', title: '页面', body: '', x: 420, y: 80 },
    ],
    edges: [
      { id: 'scribe-page', from: 'scribe', to: 'page', role: 'target', priority: 1, loopLimit: 1 },
    ],
  }
}

function finish(child, body) {
  return (async () => {
    await child.tools.get('edit_node').execute({ body })
    child.events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
    child.status = 'idle'
  })().catch((error) => {
    child.failure = error
    child.events.push({ type: 'turn/end', data: { reason: { kind: 'failed' } } })
    child.status = 'idle'
  })
}

async function waitFor(predicate, label, timeout = 8000) {
  const started = Date.now()
  let last = null
  while (Date.now() - started < timeout) {
    last = await predicate()
    if (last?.done) return last
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`timed out waiting for ${label}: ${last?.detail || ''}`)
}

function readShot(h, label) {
  let saved = null
  try {
    saved = JSON.parse(readFileSync(path.join(h.cwd, '.ai-theater', 'canvas.json'), 'utf8'))
  } catch (error) {
    return {
      label,
      detail: `${label} unreadable: ${error.message}`,
      paused: false,
      autoRetry: 0,
      node: () => null,
    }
  }
  const project = Object.values(saved.projects || {}).find((item) => item?.nodes?.some((node) => node.id === 'scribe'))
  const node = (id) => project?.nodes?.find((item) => item.id === id) || null
  const detail = JSON.stringify({
    label,
    paused: saved.paused === true,
    autoRetry: saved.autoRetry,
    nodes: ['scribe', 'page'].map((id) => {
      const item = node(id)
      return {
        id,
        status: item?.status || '',
        error: item?.error || '',
        attempts: item?.attempts || 0,
        body: item?.body || '',
        runs: (item?.runs || []).map((run) => ({
          status: run.status || '',
          error: run.error || '',
          sessionId: run.sessionId || '',
          targetId: run.targetId || '',
          recoveredFrom: run.recoveredFrom || '',
        })),
      }
    }),
  })
  return { label, paused: saved.paused === true, autoRetry: saved.autoRetry, project, node, detail }
}

test('a recoverable child fault continues within the attempt budget', { timeout: 40000 }, async () => {
  const h = await openTheater()
  let faultShot = null
  let faultChild = null
  try {
    const held = await h.theater.setControls({ paused: true, autoRetry: 1 }, h.parent.id)
    assert.equal(held.ok, true, JSON.stringify(held))
    assert.equal(held.paused, true)
    assert.equal(held.autoRetry, 1)
    const originalCreate = h.registry.create.bind(h.registry)
    h.registry.create = async function create(options) {
      const handle = await originalCreate(options)
      handle.agent.onStart = (child) => {
        child.status = 'running'
        if (!faultShot) {
          faultShot = readShot(h, 'fault')
          faultChild = h.registry.created.find((item) => item !== child && item.followups.length === 0) || null
        }
        child.finished = finish(child, BODY)
      }
      return handle
    }

    const imported = await h.theater.importOrchestration(orchestration(), '', h.parent.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.nodes.find((node) => node.id === 'page').body || '', '')
    const armed = h.theater.injectChildFault(h.parent.id)
    assert.deepEqual(armed, { ok: true })
    const released = await h.theater.setControls({ paused: false }, h.parent.id)
    assert.equal(released.ok, true, JSON.stringify(released))
    assert.equal(released.paused, false)
    assert.ok(released.autoRetry >= 1)

    const settled = await waitFor(async () => {
      const shot = readShot(h, 'settled')
      const page = shot.node('page')
      const scribe = shot.node('scribe')
      const recovered = (scribe?.runs || []).some((run) => run.recoveredFrom === 'child-fault')
      if (page?.status === 'done' && page?.body === BODY && page?.attempts === 0 && recovered) return { done: true, shot }
      return { done: false, detail: shot.detail }
    }, 'recovered page inside the attempt budget', 20000)

    assert.ok(faultShot, settled.shot.detail)
    assert.ok(faultChild, faultShot.detail)
    assert.equal(faultChild.followups.length, 0)
    assert.equal(faultShot.node('page')?.attempts, 1, faultShot.detail)
    assert.equal(faultShot.node('page')?.status, 'error', faultShot.detail)
    assert.equal(faultShot.node('page')?.error, 'child-fault', faultShot.detail)
    const faultRun = (faultShot.node('scribe')?.runs || []).find((run) => run.error === 'child-fault')
    assert.ok(faultRun, faultShot.detail)
    assert.equal(faultRun.sessionId, faultChild.id, faultShot.detail)
    assert.equal(faultRun.status, 'error')

    const viewed = await h.theater.state(h.parent.id)
    assert.ok(viewed.settings.autoRetry >= 1)
    const page = viewed.project.nodes.find((node) => node.id === 'page')
    const scribe = viewed.project.nodes.find((node) => node.id === 'scribe')
    assert.equal(page.status, 'done')
    assert.equal(page.attempts, 0)
    assert.equal(page.error, '')
    assert.equal(page.body, BODY)
    const runs = scribe.runs || []
    const recordedFault = runs.find((run) => run.error === 'child-fault')
    const recovered = runs.find((run) => run.recoveredFrom === 'child-fault')
    assert.ok(recordedFault)
    assert.equal(recordedFault.sessionId, faultChild.id)
    assert.equal(recordedFault.status, 'error')
    assert.ok(recovered)
    assert.equal(recovered.status, 'done')
    assert.equal(recovered.targetId, 'page')
    assert.ok(runs.indexOf(recovered) > runs.indexOf(recordedFault))
    assert.equal(faultChild.followups.length, 0)
    assert.equal(h.registry.created.filter((child) => child.agentId === 'scribe').length, 1)
    const writer = h.registry.byAgent.get('scribe')
    assert.equal(writer.failure, undefined, writer.failure && (writer.failure.stack || writer.failure.message))
    assert.ok(writer.followups.length >= 1)
  } finally {
    await h.close()
  }
})

test('a running child adopts updated limits and reports configured expiry separately from cancellation', { timeout: 20000 }, async context => {
  const harness = await openTheater()
  let started
  const running = new Promise(resolve => { started = resolve })
  let pending
  let now = Date.now()
  context.mock.method(Date, 'now', () => now)
  try {
    await harness.theater.setControls({ paused: true, autoRetry: 0 }, harness.parent.id)
    await harness.theater.updateSettings({ agentTimeoutMs: 900000 }, harness.parent.id)
    const create = harness.registry.create.bind(harness.registry)
    harness.registry.create = async options => {
      const handle = await create(options)
      handle.agent.onStart = child => { child.status = 'running'; started(child) }
      return handle
    }
    const imported = await harness.theater.importOrchestration(orchestration(), '', harness.parent.id)
    assert.equal(imported.ok, true)
    pending = harness.theater.generate(imported.project.id, 'scribe', harness.parent.id)
    const child = await running
    const signal = child.ctx.__aitBox.target.signal
    now += 16 * 60000
    await harness.theater.updateSettings({ agentTimeoutMs: 3600000 }, harness.parent.id)
    assert.equal(signal.aborted, false)
    assert.equal(harness.registry.created.length, 1)
    now += 45 * 60000
    await harness.theater.updateSettings({ agentTimeoutMs: 3600000 }, harness.parent.id)
    assert.equal(signal.aborted, true)
    assert.equal(signal.reason.name, 'TimeoutError')
    await pending
    const project = (await harness.theater.state(harness.parent.id)).project
    const writer = project.nodes.find(node => node.id === 'scribe')
    assert.match(writer.runs.at(-1).error, /configured timeout of 60 minutes/)
    assert.notEqual(writer.runs.at(-1).error, 'aborted')
    assert.equal(project.nodes.find(node => node.id === 'page').status, 'error')
    assert.equal(child.status, 'idle')
  } finally {
    await harness.close()
    await pending
  }
})

test('an aborted run signal does not spend a target attempt', { timeout: 20000 }, async () => {
  const h = await openTheater()
  let started
  const running = new Promise((resolve) => { started = resolve })
  try {
    const held = await h.theater.setControls({ paused: true, autoRetry: 1 }, h.parent.id)
    assert.equal(held.ok, true, JSON.stringify(held))
    assert.equal(held.autoRetry, 1)
    const originalCreate = h.registry.create.bind(h.registry)
    h.registry.create = async function create(options) {
      const handle = await originalCreate(options)
      handle.agent.onStart = (child) => {
        child.status = 'running'
        started(child)
      }
      return handle
    }
    const imported = await h.theater.importOrchestration(orchestration(), '', h.parent.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const projectId = imported.project.id
    const before = await h.theater.state(h.parent.id)
    const beforePage = before.project.nodes.find((node) => node.id === 'page')
    assert.equal(beforePage.attempts || 0, 0)
    const pending = h.theater.generate(projectId, 'scribe', h.parent.id)
    const child = await running
    assert.equal(child.ctx.__aitBox.target.signal.aborted, false)
    await h.theater.quietTeam(h.parent.id)
    const result = await pending
    assert.equal(result.ok, false, JSON.stringify({ ok: result.ok, error: result.error }))
    assert.equal(result.error, 'aborted')
    const after = await h.theater.state(h.parent.id)
    const page = after.project.nodes.find((node) => node.id === 'page')
    assert.equal(page.attempts || 0, beforePage.attempts || 0)
    assert.notEqual(page.status, 'error')
    assert.equal(page.error || '', '')
    assert.equal(page.body || '', '')
  } finally {
    await h.close()
  }
})
