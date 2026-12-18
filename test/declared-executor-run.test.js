import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const TYPE_ID = 'field-note'
const BODY_A = '门口有一封红信封。'
const BODY_B = '灯还没亮。'
const JOINED = BODY_A + '\n' + BODY_B

function joinOrchestration() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '拼接两个上游',
    nodes: [
      { id: 'brief', type: 'record', title: '简报', body: BODY_A },
      { id: 'aside', type: 'record', title: '旁白', body: BODY_B },
      { id: 'note', type: TYPE_ID, title: '场记', body: '' },
    ],
    edges: [
      { id: 'brief-note', from: 'brief', to: 'note', role: 'source' },
      { id: 'aside-note', from: 'aside', to: 'note', role: 'source' },
    ],
    nodeTypes: [{
      id: TYPE_ID,
      group: 'text',
      title: '场记',
      executor: 'join-sources',
      autoRun: true,
    }],
  }
}

function view(state, llmCalls, handlerCalls) {
  const project = state?.project
  return {
    templateDraft: project?.templateDraft,
    autoRun: project?.autoRun,
    paused: state?.settings?.paused,
    scheduler: state?.scheduler,
    llmCalls: llmCalls.length,
    handlerCalls,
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

test('a registered text executor joins source bodies without a model', { timeout: 25000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-declared-executor-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const llmCalls = []
  let handlerCalls = 0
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
  const extensions = createExtensions()
  extensions.registerNodeExecutor('join-sources', ({ node, project }) => {
    handlerCalls += 1
    const bodies = []
    for (const edge of project?.edges || []) {
      if (edge.to !== node.id || edge.role !== 'source') continue
      const source = (project.nodes || []).find((item) => item.id === edge.from)
      const text = typeof source?.body === 'string' ? source.body.trim() : ''
      if (text) bodies.push(text)
    }
    return { ok: true, body: bodies.join('\n') }
  })
  const theater = createTheater(ctx, store, extensions)
  try {
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    await theater.setControls({ paused: true }, session.id)
    const imported = await theater.importOrchestration(joinOrchestration(), '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.templateDraft, false)
    const declared = (imported.nodeTypes || []).find((item) => item.id === TYPE_ID)
    assert.ok(declared, 'join-sources was not admitted')
    assert.equal(declared.group, 'text')
    assert.equal(declared.executor, 'join-sources')
    assert.equal(declared.autoRun, true)
    assert.equal(declared.executable, true)
    const importedNote = imported.project.nodes.find((node) => node.id === 'note')
    assert.equal(importedNote.type, TYPE_ID)
    assert.equal(importedNote.status, 'idle', JSON.stringify(view(imported, llmCalls, handlerCalls)))
    assert.equal(importedNote.body || '', '')
    assert.equal(imported.project.nodes.some((node) => node.type === 'agent'), false)
    assert.equal(llmCalls.length, 0, JSON.stringify(view(imported, llmCalls, handlerCalls)))
    assert.equal(handlerCalls, 0)

    const paused = await waitFor(async () => {
      const state = await theater.state(session.id)
      return state.scheduler.status === 'idle' ? { done: true, state } : { done: false, state }
    }, 8000)
    assert.equal(paused?.state?.scheduler?.status, 'idle', JSON.stringify(view(paused?.state, llmCalls, handlerCalls)))
    await new Promise((resolve) => setTimeout(resolve, 300))
    const held = await theater.state(session.id)
    const heldNote = held.project.nodes.find((node) => node.id === 'note')
    assert.equal(held.settings.paused, true)
    assert.equal(heldNote.status, 'idle', JSON.stringify(view(held, llmCalls, handlerCalls)))
    assert.equal(heldNote.body || '', '')
    assert.equal(llmCalls.length, 0)
    assert.equal(handlerCalls, 0)

    await theater.setControls({ paused: false }, session.id)
    const finished = await waitFor(async () => {
      const state = await theater.state(session.id)
      const note = state.project?.nodes.find((node) => node.id === 'note')
      const settled = note?.status === 'done' || note?.status === 'error' || note?.body === JOINED
      return settled ? { done: true, state } : { done: false, state }
    }, 15000)
    const state = finished?.state || await theater.state(session.id)
    const note = state.project?.nodes.find((node) => node.id === 'note')
    assert.equal(note?.status, 'done', JSON.stringify(view(state, llmCalls, handlerCalls)))
    assert.equal(note.body, JOINED, JSON.stringify(view(state, llmCalls, handlerCalls)))
    assert.equal(llmCalls.length, 0, JSON.stringify(view(state, llmCalls, handlerCalls)))
    assert.ok(handlerCalls >= 1, 'registered handler was not invoked')
    assert.equal(state.project.nodes.some((node) => node.type === 'agent'), false)

    await theater.setControls({ paused: true }, session.id)
    const exported = await theater.exportOrchestration(state.project.id, '', session.id)
    assert.equal(exported.ok, true)
    const exportedType = (exported.orchestration.nodeTypes || []).find((item) => item.id === TYPE_ID)
    assert.equal(exportedType?.executor, 'join-sources')
    const again = await theater.importOrchestration(exported.orchestration, '', session.id)
    assert.equal(again.ok, true, JSON.stringify(again))
    const againType = (again.nodeTypes || []).find((item) => item.id === TYPE_ID)
    assert.equal(againType?.executor, 'join-sources')
    assert.equal(llmCalls.length, 0)
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
