import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const TYPE_ID = 'field-note'
const OBSERVE_MS = 7000

function idleOrchestration() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '空上游不该把场记标成失败',
    nodes: [
      { id: 'brief', type: 'record', title: '简报', body: '' },
      { id: 'note', type: TYPE_ID, title: '场记', body: '' },
    ],
    edges: [
      { id: 'brief-note', from: 'brief', to: 'note', role: 'source' },
    ],
    nodeTypes: [{
      id: TYPE_ID,
      group: 'text',
      title: '场记',
      executor: 'upstream-text',
      autoRun: true,
    }],
  }
}

function view(state, llmCalls) {
  const project = state?.project
  return {
    templateDraft: project?.templateDraft,
    autoRun: project?.autoRun,
    paused: state?.settings?.paused,
    scheduler: state?.scheduler,
    llmCalls: llmCalls.length,
    nodeTypes: (state?.nodeTypes || []).filter((item) => item.id === TYPE_ID).map((item) => ({
      id: item.id,
      group: item.group,
      executor: item.executor,
      autoRun: item.autoRun,
      executable: item.executable,
    })),
    nodes: (project?.nodes || []).map((node) => ({
      id: node.id,
      type: node.type,
      status: node.status,
      error: node.error,
      body: node.body || '',
    })),
    edges: (project?.edges || []).map((edge) => ({
      id: edge.id,
      from: edge.from,
      to: edge.to,
      role: edge.role,
    })),
  }
}

async function waitFor(read, timeout) {
  const start = Date.now()
  let last = null
  while (Date.now() - start < timeout) {
    last = await read()
    if (last?.done) return last
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
  return last
}

function assertStillIdle(state, llmCalls, label) {
  const note = state?.project?.nodes.find((node) => node.id === 'note')
  const outline = state?.project?.nodes.find((node) => node.id === 'brief')
  const snapshot = JSON.stringify(view(state, llmCalls))
  assert.equal(note?.status, 'idle', label + ' ' + snapshot)
  assert.equal(note?.error || '', '', label + ' ' + snapshot)
  assert.equal(note?.body || '', '', label + ' ' + snapshot)
  assert.equal(outline?.body || '', '', label + ' ' + snapshot)
  assert.equal(llmCalls.length, 0, label + ' ' + snapshot)
}

test('an empty upstream source leaves the declared field-note idle', { timeout: 25000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-upstream-text-idle-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const llmCalls = []
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const agents = new Map([[session.id, session]])
  const ctx = {
    agents: { get: (id) => agents.get(id) },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') return { async *stream() {
        llmCalls.push('called')
        yield { type: 'text-delta', text: '{"body":"模型不该写这场。"}' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const theater = createTheater(ctx, store, createExtensions())
  try {
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    await theater.setControls({ paused: true }, session.id)
    const imported = await theater.importOrchestration(idleOrchestration(), '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.templateDraft, false)
    const declared = (imported.nodeTypes || []).find((item) => item.id === TYPE_ID)
    assert.ok(declared, 'upstream-text was not admitted')
    assert.equal(declared.group, 'text')
    assert.equal(declared.executor, 'upstream-text')
    assert.equal(declared.autoRun, true)
    assert.equal(declared.executable, true)
    const importedNote = imported.project.nodes.find((node) => node.id === 'note')
    const importedOutline = imported.project.nodes.find((node) => node.id === 'brief')
    assert.equal(importedNote.type, TYPE_ID)
    assert.equal(importedNote.status, 'idle', JSON.stringify(view(imported, llmCalls)))
    assert.equal(importedNote.error || '', '')
    assert.equal(importedNote.body || '', '')
    assert.equal(importedOutline.body || '', '')
    assert.equal(imported.project.nodes.some((node) => node.type === 'agent'), false)
    assert.equal(imported.project.edges.some((edge) => edge.role === 'target'), false)
    assert.equal(imported.project.edges.some((edge) => edge.id === 'brief-note' && edge.role === 'source' && edge.from === 'brief' && edge.to === 'note'), true)
    assert.equal(llmCalls.length, 0, JSON.stringify(view(imported, llmCalls)))

    const paused = await waitFor(async () => {
      const state = await theater.state(session.id)
      return state.scheduler.status === 'idle' ? { done: true, state } : { done: false, state }
    }, 8000)
    assert.equal(paused?.state?.scheduler?.status, 'idle', JSON.stringify(view(paused?.state, llmCalls)))
    await new Promise((resolve) => setTimeout(resolve, 300))
    const held = await theater.state(session.id)
    assert.equal(held.settings.paused, true)
    assert.equal(held.project.templateDraft, false)
    assertStillIdle(held, llmCalls, 'paused')

    await theater.setControls({ paused: false }, session.id)
    const started = Date.now()
    let samples = 0
    while (Date.now() - started < OBSERVE_MS) {
      const state = await theater.state(session.id)
      samples += 1
      assertStillIdle(state, llmCalls, 'unpaused')
      await new Promise((resolve) => setTimeout(resolve, 80))
    }
    assert.ok(samples >= 10, 'the idle window did not sample the node')
    const settled = await theater.state(session.id)
    assert.equal(settled.settings.paused, false)
    assert.equal(settled.project.templateDraft, false)
    assert.equal(settled.project.autoRun, true)
    assertStillIdle(settled, llmCalls, 'settled')
    assert.equal(settled.project.nodes.some((node) => node.type === 'agent'), false)
    assert.equal(settled.project.edges.some((edge) => edge.role === 'target'), false)
    assert.equal(settled.project.edges.some((edge) => edge.id === 'brief-note' && edge.role === 'source' && edge.from === 'brief' && edge.to === 'note'), true)
    const note = settled.project.nodes.find((node) => node.id === 'note')
    assert.notEqual(note.status, 'error')
    assert.notEqual(note.status, 'done')
    assert.notEqual(note.status, 'generating')
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
