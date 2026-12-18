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
const SCRIPT_BODY = '第1场\n甲：红信封还在门口。'

function downstreamOrchestration() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '场记之后继续写剧本',
    nodes: [
      { id: 'brief', type: 'record', title: '简报', body: OUTLINE_BODY },
      { id: 'note', type: TYPE_ID, title: '场记', body: '' },
      { id: 'writer', type: 'agent', title: '编剧', role: 'writer', body: '根据左侧场记写这场剧本。' },
      { id: 'scene', type: 'record', title: '剧本', body: '' },
    ],
    edges: [
      { id: 'brief-note', from: 'brief', to: 'note', role: 'source' },
      { id: 'note-writer', from: 'note', to: 'writer', role: 'source' },
      { id: 'writer-scene', from: 'writer', to: 'scene', role: 'target', loopLimit: 1 },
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

test('a declared upstream-text node finishes before a childless writer fails without root generation', { timeout: 30000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-upstream-downstream-'))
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
          ? JSON.stringify({ body: SCRIPT_BODY })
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
    const imported = await theater.importOrchestration(downstreamOrchestration(), '', session.id)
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
    const importedScript = imported.project.nodes.find((node) => node.id === 'scene')
    assert.equal(importedNote.type, TYPE_ID)
    assert.equal(importedNote.status, 'idle', JSON.stringify(view(imported, llmCalls)))
    assert.equal(importedNote.body || '', '')
    assert.equal(importedOutline.body, OUTLINE_BODY)
    assert.equal(importedScript.type, 'record')
    assert.equal(importedScript.body || '', '')
    assert.equal(imported.project.edges.some((edge) => edge.id === 'note-writer' && edge.role === 'source' && edge.from === 'note' && edge.to === 'writer'), true)
    assert.equal(imported.project.edges.some((edge) => edge.id === 'writer-scene' && edge.role === 'target' && edge.from === 'writer' && edge.to === 'scene'), true)
    assert.equal(llmCalls.length, 0, JSON.stringify(view(imported, llmCalls)))

    const paused = await waitFor(async () => {
      const state = await theater.state(session.id)
      return state.scheduler.status === 'idle' ? { done: true, state } : { done: false, state }
    }, 8000)
    assert.equal(paused?.state?.scheduler?.status, 'idle', JSON.stringify(view(paused?.state, llmCalls)))
    await new Promise((resolve) => setTimeout(resolve, 300))
    const held = await theater.state(session.id)
    const heldNote = held.project.nodes.find((node) => node.id === 'note')
    const heldScript = held.project.nodes.find((node) => node.id === 'scene')
    assert.equal(held.settings.paused, true)
    assert.equal(held.project.templateDraft, false)
    assert.equal(heldNote.status, 'idle', JSON.stringify(view(held, llmCalls)))
    assert.equal(heldNote.body || '', '')
    assert.equal(heldScript.status, 'idle')
    assert.equal(heldScript.body || '', '')
    assert.equal(llmCalls.length, 0, JSON.stringify(view(held, llmCalls)))

    await theater.setControls({ paused: false }, session.id)
    const copied = await waitFor(async () => {
      const state = await theater.state(session.id)
      const note = state.project?.nodes.find((node) => node.id === 'note')
      const settled = note?.body === OUTLINE_BODY || note?.status === 'error' || llmCalls.length > 0
      return settled ? { done: true, state } : { done: false, state }
    }, 15000)
    const copiedState = copied?.state || await theater.state(session.id)
    const copiedNote = copiedState.project?.nodes.find((node) => node.id === 'note')
    assert.equal(copiedNote?.status, 'done', JSON.stringify(view(copiedState, llmCalls)))
    assert.equal(copiedNote.body, OUTLINE_BODY, JSON.stringify(view(copiedState, llmCalls)))
    assert.equal(llmCalls.length, 0, JSON.stringify(view(copiedState, llmCalls)))

    const finished = await waitFor(async () => {
      const state = await theater.state(session.id)
      const script = state.project?.nodes.find((node) => node.id === 'scene')
      const writer = state.project?.nodes.find((node) => node.id === 'writer')
      const settled = [script, writer].every((node) => ['done', 'error'].includes(node?.status))
      return settled ? { done: true, state } : { done: false, state }
    }, 15000)
    const state = finished?.state || await theater.state(session.id)
    const note = state.project?.nodes.find((node) => node.id === 'note')
    const outline = state.project?.nodes.find((node) => node.id === 'brief')
    const script = state.project?.nodes.find((node) => node.id === 'scene')
    const writer = state.project?.nodes.find((node) => node.id === 'writer')
    assert.equal(note?.body, OUTLINE_BODY, JSON.stringify(view(state, llmCalls)))
    assert.equal(outline.body, OUTLINE_BODY)
    assert.equal(script?.status, 'error', JSON.stringify(view(state, llmCalls)))
    assert.equal(script.error, 'empty-output')
    assert.notEqual(script.body, SCRIPT_BODY)
    assert.equal(String(script.body || '').trim(), '')
    assert.notDeepEqual(script.writer, { source: 'model', sessionId: '' })
    assert.equal(script.attempts, 1)
    assert.equal(writer?.status, 'error', JSON.stringify(view(state, llmCalls)))
    assert.equal(writer.error, 'empty-output')
    assert.equal(writer.attempts, 1)
    assert.equal(llmCalls.length, 0, JSON.stringify(view(state, llmCalls)))
    assert.equal(state.project.nodes.some((node) => node.type === 'image' || node.type === 'video'), false)
    assert.equal(state.project.templateDraft, false)
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
