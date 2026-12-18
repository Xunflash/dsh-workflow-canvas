import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const TYPE_ID = 'field-note'
const OUTLINE_BODY = '门口有一封红信封。'
const NOTE_BODY = '第1场\n甲：红信封还在门口。'

function declaredOrchestration() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '用户声明的一场',
    nodes: [
      { id: 'brief', type: 'record', title: '简报', body: OUTLINE_BODY },
      { id: 'writer', type: 'agent', title: '编剧', role: 'writer', body: '根据左侧简报写这场场记。' },
      { id: 'note', type: TYPE_ID, title: '场记', body: '' },
    ],
    edges: [
      { id: 'brief-note', from: 'brief', to: 'note', role: 'source' },
      { id: 'writer-note', from: 'writer', to: 'note', role: 'target', loopLimit: 1 },
    ],
    nodeTypes: [{
      id: TYPE_ID,
      group: 'text',
      title: '场记',
      executor: 'text',
      autoRun: true,
    }],
  }
}

function packetText(options) {
  const content = options?.messages?.[0]?.content
  if (typeof content === 'string') return content
  return content?.find?.((item) => item.type === 'text')?.text || ''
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
      videoRequestId: node.videoRequestId || '',
    })),
    edges: (project?.edges || []).map((edge) => ({
      id: edge.id,
      from: edge.from,
      to: edge.to,
      role: edge.role,
      verdict: edge.verdict || '',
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

test('a declared text type runs from an imported graph after unpause', { timeout: 25000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-declared-text-'))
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
      if (name === 'llm') return { async *stream(options) {
        const packet = packetText(options)
        llmCalls.push(packet)
        const text = packet.includes(OUTLINE_BODY)
          ? JSON.stringify({ body: NOTE_BODY })
          : '{"body":""}'
        yield { type: 'text-delta', text }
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
    const imported = await theater.importOrchestration(declaredOrchestration(), '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.templateDraft, false)
    const declared = (imported.nodeTypes || []).find((item) => item.id === TYPE_ID)
    assert.ok(declared, 'declared text type was not admitted')
    assert.equal(declared.group, 'text')
    assert.equal(declared.executor, 'text')
    assert.equal(declared.autoRun, true)
    assert.equal(declared.executable, true)
    const importedNote = imported.project.nodes.find((node) => node.id === 'note')
    assert.equal(importedNote.type, TYPE_ID)
    assert.equal(importedNote.status, 'idle', JSON.stringify(view(imported, llmCalls)))
    assert.equal(importedNote.body || '', '')
    assert.equal(imported.project.nodes.some((node) => node.type === 'video' || node.videoRequestId), false)

    const paused = await waitFor(async () => {
      const state = await theater.state(session.id)
      return state.scheduler.status === 'idle' ? { done: true, state } : { done: false, state }
    }, 8000)
    assert.equal(paused?.state?.scheduler?.status, 'idle', JSON.stringify(view(paused?.state, llmCalls)))
    await new Promise((resolve) => setTimeout(resolve, 300))
    const held = await theater.state(session.id)
    const heldNote = held.project.nodes.find((node) => node.id === 'note')
    assert.equal(held.settings.paused, true)
    assert.equal(held.project.templateDraft, false)
    assert.equal(heldNote.status, 'idle', JSON.stringify(view(held, llmCalls)))
    assert.equal(heldNote.body || '', '')
    assert.equal(llmCalls.length, 0, JSON.stringify(view(held, llmCalls)))

    await theater.setControls({ paused: false }, session.id)
    const finished = await waitFor(async () => {
      const state = await theater.state(session.id)
      const note = state.project?.nodes.find((node) => node.id === 'note')
      const writer = state.project?.nodes.find((node) => node.id === 'writer')
      const settled = ['done', 'error'].includes(note?.status) && ['done', 'error'].includes(writer?.status)
      return settled ? { done: true, state } : { done: false, state }
    }, 15000)
    const state = finished?.state || await theater.state(session.id)
    const note = state.project?.nodes.find((node) => node.id === 'note')
    const writer = state.project?.nodes.find((node) => node.id === 'writer')
    const outline = state.project?.nodes.find((node) => node.id === 'brief')
    const target = state.project?.edges.find((edge) => edge.id === 'writer-note')
    assert.equal(note?.status, 'error', JSON.stringify(view(state, llmCalls)))
    assert.equal(note.error, 'empty-output')
    assert.notEqual(note.body, NOTE_BODY)
    assert.equal(String(note.body || '').trim(), '')
    assert.notDeepEqual(note.writer, { source: 'model', sessionId: '' })
    assert.equal(note.attempts, 1)
    assert.equal(writer?.status, 'error')
    assert.equal(writer.error, 'empty-output')
    assert.equal(writer.attempts, 1)
    assert.equal(outline.body, OUTLINE_BODY)
    assert.equal(llmCalls.length, 0, JSON.stringify(llmCalls))
    assert.equal(target?.role, 'target')
    assert.equal(state.project.nodes.some((node) => node.type === 'video' || node.status === 'generating' || node.videoRequestId), false)
    assert.equal(state.project.templateDraft, false)
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
