import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const RELATIVE = 'templates/text-host.orchestration.json'
const SAMPLE_DATA = {
  kind: 'theater-orchestration',
  version: 1,
  title: '文本宿主一场',
  nodeTypes: [
    { id: 'host-note', group: 'text', title: '上游文本', executor: 'upstream-text', autoRun: true },
  ],
  nodes: [
    { id: 'brief', type: 'record', title: '本场输入', body: '巷口，雨。一个人把一封没封口的信递出去。信纸的一角在整场里都看得见。', x: 40, y: 80 },
    { id: 'note', type: 'host-note', title: '上游文本', body: '', x: 420, y: 80 },
    { id: 'writer', type: 'agent', title: '编剧', role: 'writer', body: '上游自定义节点写出正文之后，根据那份正文写这场剧本。', x: 800, y: 80 },
    { id: 'scene', type: 'record', title: '这场剧本', body: '', x: 1180, y: 80 },
    { id: 'channel', type: 'team', title: '频道', x: 800, y: 360 },
    { id: 'peer', type: 'agent', title: '场务', role: 'writer', body: '按频道里那条决定改自己的记录。', x: 1180, y: 360 },
    { id: 'peer-out', type: 'record', title: '场务记录', body: '', x: 1560, y: 360 },
    { id: 'producer', type: 'agent', title: '制片', role: 'writer', body: '先写完制片说明。下游要等这一步结束。', x: 40, y: 640 },
    { id: 'producer-out', type: 'record', title: '制片说明', body: '', x: 420, y: 640 },
    { id: 'dependent', type: 'agent', title: '下游', role: 'writer', body: '等制片结束后再写下游记录。', x: 800, y: 640 },
    { id: 'dependent-out', type: 'record', title: '下游记录', body: '', x: 1180, y: 640 },
  ],
  edges: [
    { id: 'brief-note', from: 'brief', to: 'note', role: 'source' },
    { id: 'note-writer', from: 'note', to: 'writer', role: 'source' },
    { id: 'writer-scene', from: 'writer', to: 'scene', role: 'target', priority: 1, loopLimit: 1 },
    { id: 'scene-peer', from: 'scene', to: 'peer', role: 'source' },
    { id: 'writer-channel', from: 'writer', to: 'channel', role: 'source' },
    { id: 'peer-channel', from: 'peer', to: 'channel', role: 'source' },
    { id: 'peer-record', from: 'peer', to: 'peer-out', role: 'target', priority: 1, loopLimit: 1 },
    { id: 'producer-note', from: 'producer', to: 'producer-out', role: 'target', priority: 1, loopLimit: 1 },
    { id: 'producer-dependent', from: 'producer', to: 'dependent', role: 'source' },
    { id: 'dependent-note', from: 'dependent', to: 'dependent-out', role: 'target', priority: 1, loopLimit: 1 },
    { id: 'producer-channel', from: 'producer', to: 'channel', role: 'source' },
    { id: 'dependent-channel', from: 'dependent', to: 'channel', role: 'source' },
  ],
}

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
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-import-autostart-'))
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

test('an unclaimed importer without a theater preset starts imported work', { timeout: 40000 }, async () => {
  const sourceText = JSON.stringify(SAMPLE_DATA, null, 2)
  const source = structuredClone(SAMPLE_DATA)
  const brief = source.nodes.find((node) => node.id === 'brief').body
  const sourceNote = source.nodes.find((node) => node.id === 'note')
  assert.equal(sourceNote.type, 'host-note')
  assert.equal(sourceNote.body, '')
  const h = await openTheater()
  const gates = []
  let generates = 0
  try {
    assert.equal(h.parent.session.header.agentPreset, undefined)
    assert.equal(h.parent.session.header.parentSession, undefined)
    const originalGenerate = h.theater.generate.bind(h.theater)
    h.theater.generate = (...args) => {
      generates += 1
      return originalGenerate(...args)
    }
    const before = await h.theater.state(h.parent.id)
    assert.notEqual(before.settings?.paused, true)
    await mkdir(path.join(h.cwd, 'templates'), { recursive: true })
    await writeFile(path.join(h.cwd, RELATIVE), sourceText, 'utf8')
    await h.registry.create({ sessionId: 'session-child', setup() {} })
    const denied = await h.theater.importOrchestration(null, RELATIVE, 'session-child')
    assert.equal(denied.ok, false)
    assert.equal(denied.error, 'canvas-lead-required')
    assert.equal(h.registry.byAgent.size, 0)

    const originalCreate = h.registry.create.bind(h.registry)
    h.registry.create = async function create(options) {
      const handle = await originalCreate(options)
      const agentId = handle.agent.ctx.__aitBox?.target?.agentId || ''
      handle.agent.agentId = agentId
      handle.agent.onStart = (child) => {
        child.agentId = child.agentId || agentId
        child.status = 'running'
        const shot = readShot(h, 'start-gate')
        const note = shot.node('note')
        const producer = shot.node('producer')
        gates.push({
          id: child.agentId,
          noteStatus: note?.status || '',
          noteBody: note?.body || '',
          producerStatus: producer?.status || '',
          producerOut: shot.node('producer-out')?.body || '',
          scene: shot.node('scene')?.body || '',
        })
      }
      return handle
    }

    const imported = await h.theater.importOrchestration(null, RELATIVE, h.parent.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.settings?.paused, false)
    assert.equal(imported.project.autoRun, true)
    assert.equal(imported.project.templateDraft, false)
    assert.equal(imported.project.executionSessionId, h.parent.id)
    const importedNote = imported.project.nodes.find((node) => node.id === 'note')
    assert.equal(importedNote.type, 'host-note')
    assert.equal(importedNote.body === '' || importedNote.body === brief, true, JSON.stringify({ status: importedNote.status, body: importedNote.body }))
    for (const id of ['scene', 'producer-out', 'dependent-out', 'peer-out']) {
      assert.equal(imported.project.nodes.find((node) => node.id === id).body || '', '', id)
    }
    assert.equal(generates, 0)

    const startedRun = await waitFor(async () => {
      const shot = readShot(h, 'started')
      const earlyWriter = gates.some((gate) => gate.id === 'writer' && (gate.noteStatus !== 'done' || gate.noteBody !== brief))
      const earlyDependent = gates.some((gate) => gate.id === 'dependent')
      if (earlyWriter || earlyDependent) return { done: true, shot, earlyWriter, earlyDependent }
      const noteReady = shot.node('note')?.status === 'done' && shot.node('note')?.body === brief
      const producerStarted = h.registry.byAgent.get('producer')?.status === 'running'
      if (noteReady && producerStarted) return { done: true, shot }
      return { done: false, detail: shot.detail }
    }, 'empty note copy and producer start')
    assert.notEqual(startedRun.earlyWriter, true, startedRun.shot?.detail)
    assert.notEqual(startedRun.earlyDependent, true, startedRun.shot?.detail)
    assert.equal(startedRun.shot.node('note').status, 'done', startedRun.shot.detail)
    assert.equal(startedRun.shot.node('note').body, brief, startedRun.shot.detail)
    assert.equal(startedRun.shot.node('producer').status, 'generating', startedRun.shot.detail)
    assert.equal(startedRun.shot.node('producer-out').body || '', '', startedRun.shot.detail)
    assert.equal(h.registry.byAgent.get('producer').status, 'running')
    assert.ok(startedRun.shot.node('producer').liveSessionId)
    assert.notEqual(startedRun.shot.node('producer').liveSessionId, h.parent.id)
    assert.equal(startedRun.shot.paused, false, startedRun.shot.detail)
    assert.equal(generates, 0)

    const held = await waitFor(async () => {
      const shot = readShot(h, 'held')
      const earlyWriter = gates.some((gate) => gate.id === 'writer' && (gate.noteStatus !== 'done' || gate.noteBody !== brief))
      const dependentStarted = gates.some((gate) => gate.id === 'dependent')
        || shot.node('dependent')?.status !== 'idle'
        || Boolean(shot.node('dependent')?.liveSessionId)
      if (earlyWriter || dependentStarted) return { done: true, bad: true, shot, earlyWriter, dependentStarted }
      if (h.registry.byAgent.get('writer')?.status === 'running' && shot.node('producer')?.status !== 'done') return { done: true, shot }
      return { done: false, detail: shot.detail }
    }, 'writer after the note, dependent still waiting')
    assert.notEqual(held.bad, true, held.shot?.detail)
    assert.equal(h.registry.byAgent.get('writer')?.status, 'running', held.shot.detail)
    assert.equal(held.shot.node('note').status, 'done', held.shot.detail)
    assert.equal(held.shot.node('note').body, brief, held.shot.detail)
    assert.notEqual(held.shot.node('producer').status, 'done', held.shot.detail)
    assert.equal(held.shot.node('dependent').status, 'idle', held.shot.detail)
    assert.equal(held.shot.node('dependent').liveSessionId || '', '', held.shot.detail)
    assert.equal(held.shot.node('scene').body || '', '', held.shot.detail)
    assert.equal(gates.filter((gate) => gate.id === 'writer').every((gate) => gate.noteStatus === 'done' && gate.noteBody === brief), true, JSON.stringify(gates))
    assert.equal(gates.some((gate) => gate.id === 'dependent'), false, JSON.stringify(gates))
    const producerChild = h.registry.byAgent.get('producer')
    const deniedChild = await h.theater.importOrchestration(null, RELATIVE, producerChild.id)
    assert.equal(deniedChild.ok, false)
    assert.equal(deniedChild.error, 'canvas-lead-required')
    assert.equal(generates, 0)

    await finish(producerChild, '制片说明')
    assert.equal(producerChild.failure, undefined, producerChild.failure && (producerChild.failure.stack || producerChild.failure.message))
    const released = await waitFor(async () => {
      const shot = readShot(h, 'released')
      const gate = gates.find((item) => item.id === 'dependent')
      const early = Boolean(gate) && gate.producerStatus !== 'done'
      if (early) return { done: true, bad: true, shot, gate }
      if (shot.node('producer')?.status === 'done' && h.registry.byAgent.get('dependent')?.status === 'running' && gate) return { done: true, shot, gate }
      return { done: false, detail: shot.detail }
    }, 'dependent after the producer finishes')
    assert.notEqual(released.bad, true, JSON.stringify(released.gate))
    assert.equal(released.shot.node('producer').status, 'done', released.shot.detail)
    assert.equal(released.shot.node('producer-out').body, '制片说明', released.shot.detail)
    assert.equal(released.gate.producerStatus, 'done', JSON.stringify(released.gate))
    assert.equal(h.registry.byAgent.get('dependent').status, 'running')
    assert.equal(released.shot.node('dependent').status, 'generating', released.shot.detail)
    assert.notEqual(released.shot.node('dependent').liveSessionId, h.parent.id)
    assert.equal(gates.filter((gate) => gate.id === 'dependent').length, 1, JSON.stringify(gates))
    assert.equal(gates.filter((gate) => gate.id === 'writer').every((gate) => gate.noteStatus === 'done' && gate.noteBody === brief), true, JSON.stringify(gates))
    assert.equal(released.shot.node('scene').body || '', '', released.shot.detail)
    assert.equal(released.shot.paused, false, released.shot.detail)
    assert.equal(generates, 0)
  } finally {
    await h.close()
  }
})

function readShot(h, label) {
  let saved = null
  try {
    saved = JSON.parse(readFileSync(path.join(h.cwd, '.ai-theater', 'canvas.json'), 'utf8'))
  } catch (error) {
    return {
      label,
      detail: `${label} unreadable: ${error.message}`,
      paused: false,
      node: () => null,
    }
  }
  const project = Object.values(saved.projects || {}).find((item) => item?.nodes?.some((node) => node.id === 'note'))
  const node = (id) => project?.nodes?.find((item) => item.id === id) || null
  const briefNode = node('note')
  const detail = JSON.stringify({
    label,
    paused: saved.paused === true,
    autoRun: project?.autoRun === true,
    executionSessionId: project?.executionSessionId || '',
    nodes: (project?.nodes || []).filter((item) => ['note', 'producer', 'producer-out', 'writer', 'dependent', 'scene', 'peer'].includes(item.id)).map((item) => ({
      id: item.id,
      status: item.status,
      live: item.liveSessionId || '',
      body: item.body || '',
    })),
  })
  return { label, paused: saved.paused === true, project, node, note: briefNode, detail }
}
