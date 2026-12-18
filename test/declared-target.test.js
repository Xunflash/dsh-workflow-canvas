import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { getNodeType, isImageNode, isVideoNode } from '../src/node-types.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const NOTE = '场记已经落在这块板上。'
const PLATE = '这块板不该收下正文。'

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

async function openTheater(label) {
  const root = await mkdtemp(path.join(tmpdir(), `canvas-declared-target-${label}-`))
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

function graph(typeId, nodeId) {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '声明的写回目标',
    nodes: [
      { id: 'scribe', type: 'agent', title: '写板', role: 'writer', body: '把这一块写成一句正文。', x: 40, y: 80 },
      { id: nodeId, type: typeId, title: '板', body: '', x: 420, y: 80 },
    ],
    edges: [
      { id: 'scribe-board', from: 'scribe', to: nodeId, role: 'target', priority: 1, loopLimit: 1 },
    ],
  }
}

function finish(child, body) {
  return (async () => {
    const tool = child.tools.get('edit_node')
    if (!tool) throw new Error('edit_node was not registered')
    child.edit = await tool.execute({ body })
    child.events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
    child.status = 'idle'
  })().catch((error) => {
    child.failure = error
    child.events.push({ type: 'turn/end', data: { reason: { kind: 'failed' } } })
    child.status = 'idle'
  })
}

function wireChild(registry, body) {
  const originalCreate = registry.create.bind(registry)
  registry.create = async function create(options) {
    const handle = await originalCreate(options)
    handle.agent.onStart = (child) => {
      child.status = 'running'
      child.finished = finish(child, body)
    }
    return handle
  }
}

function shot(state, result, registry) {
  const project = state?.project
  return {
    result: result ? { ok: result.ok, error: result.error || '', detail: result.detail || '' } : null,
    paused: state?.settings?.paused,
    children: (registry?.created || []).map((child) => ({
      agentId: child.agentId || '',
      edit: child.edit || null,
      failure: child.failure ? String(child.failure.message || child.failure) : '',
    })),
    nodes: (project?.nodes || []).map((node) => ({
      id: node.id,
      type: node.type,
      status: node.status,
      error: node.error || '',
      body: node.body || '',
      prompt: node.prompt || '',
      videoRequestId: node.videoRequestId || '',
    })),
    edges: (project?.edges || []).filter((edge) => edge.role === 'target').map((edge) => ({
      from: edge.from,
      to: edge.to,
      role: edge.role,
    })),
  }
}

test('a declared field-engine target stores the child body', { timeout: 20000 }, async () => {
  const h = await openTheater('field')
  let remove = () => {}
  try {
    remove = h.extensions.registerNodeType({
      id: 'field-note',
      group: 'media',
      executor: 'field-engine',
      executable: true,
      autoRun: false,
    })
    const declared = getNodeType('field-note')
    assert.equal(declared.group, 'media')
    assert.equal(declared.executor, 'field-engine')
    assert.equal(declared.executable, true)
    assert.equal(declared.autoRun, false)
    assert.equal(isImageNode({ type: 'field-note' }), false)
    assert.equal(isVideoNode({ type: 'field-note' }), false)
    const held = await h.theater.setControls({ paused: true }, h.parent.id)
    assert.equal(held.ok, true, JSON.stringify(held))
    assert.equal(held.paused, true)
    wireChild(h.registry, NOTE)
    const imported = await h.theater.importOrchestration(graph('field-note', 'note'), '', h.parent.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const importedNote = imported.project.nodes.find((node) => node.id === 'note')
    const targets = imported.project.edges.filter((edge) => edge.role === 'target')
    assert.equal(importedNote.type, 'field-note')
    assert.equal(importedNote.body || '', '')
    assert.equal(targets.length, 1)
    assert.equal(targets[0].from, 'scribe')
    assert.equal(targets[0].to, 'note')
    const result = await h.theater.generate(imported.project.id, 'scribe', h.parent.id)
    const state = await h.theater.state(h.parent.id)
    const view = shot(state, result, h.registry)
    const note = state.project.nodes.find((node) => node.id === 'note')
    const child = h.registry.byAgent.get('scribe')
    assert.notEqual(result.error, 'no-target', JSON.stringify(view))
    assert.notEqual(result.error, 'empty-output', JSON.stringify(view))
    assert.notEqual(note?.error, 'no-target', JSON.stringify(view))
    assert.notEqual(note?.error, 'empty-output', JSON.stringify(view))
    assert.equal(child?.failure, undefined, child?.failure && (child.failure.stack || child.failure.message))
    assert.equal(child?.edit?.ok, true, JSON.stringify(view))
    assert.equal(result.ok, true, JSON.stringify(view))
    assert.equal(note.body, NOTE, JSON.stringify(view))
    assert.equal(note.status, 'done', JSON.stringify(view))
    assert.equal(note.error || '', '', JSON.stringify(view))
    assert.equal(state.project.nodes.some((node) => node.videoRequestId || node.type === 'video' || node.type === 'image'), false)
  } finally {
    remove()
    await h.close()
  }
})

test('a non-executable media target is still no-target', { timeout: 20000 }, async () => {
  const h = await openTheater('quiet')
  let remove = () => {}
  try {
    remove = h.extensions.registerNodeType({
      id: 'quiet-plate',
      group: 'media',
      executable: false,
      autoRun: false,
    })
    const declared = getNodeType('quiet-plate')
    assert.equal(declared.group, 'media')
    assert.equal(declared.executable, false)
    assert.equal(declared.autoRun, false)
    assert.equal(declared.executor, '')
    const held = await h.theater.setControls({ paused: true }, h.parent.id)
    assert.equal(held.ok, true, JSON.stringify(held))
    assert.equal(held.paused, true)
    wireChild(h.registry, PLATE)
    const imported = await h.theater.importOrchestration(graph('quiet-plate', 'plate'), '', h.parent.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const importedPlate = imported.project.nodes.find((node) => node.id === 'plate')
    const targets = imported.project.edges.filter((edge) => edge.role === 'target')
    assert.equal(importedPlate.type, 'quiet-plate')
    assert.equal(targets.length, 1)
    assert.equal(targets[0].from, 'scribe')
    assert.equal(targets[0].to, 'plate')
    const result = await h.theater.generate(imported.project.id, 'scribe', h.parent.id)
    const state = await h.theater.state(h.parent.id)
    const view = shot(state, result, h.registry)
    const plate = state.project.nodes.find((node) => node.id === 'plate')
    const scribe = state.project.nodes.find((node) => node.id === 'scribe')
    assert.equal(result.ok, false, JSON.stringify(view))
    assert.equal(result.error, 'no-target', JSON.stringify(view))
    assert.equal(scribe.error, 'no-target', JSON.stringify(view))
    assert.notEqual(plate.body, PLATE, JSON.stringify(view))
    assert.equal(String(plate.body || '').trim(), '', JSON.stringify(view))
    assert.notEqual(plate.status, 'done', JSON.stringify(view))
    assert.equal(state.project.nodes.some((node) => node.videoRequestId || node.status === 'generating'), false)
  } finally {
    remove()
    await h.close()
  }
})
