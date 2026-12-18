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
const NOTE_ID = 'note'
const OUTLINE_ID = 'brief'
const EDGE_ID = 'brief-note'

function upstreamOrchestration() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '导出后再跑上游正文',
    nodes: [
      { id: OUTLINE_ID, type: 'record', title: '简报', body: OUTLINE_BODY },
      { id: NOTE_ID, type: TYPE_ID, title: '场记', body: '' },
    ],
    edges: [
      { id: EDGE_ID, from: OUTLINE_ID, to: NOTE_ID, role: 'source' },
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
    projectId: project?.id,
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

function declaredType(nodeTypes) {
  return (nodeTypes || []).find((item) => item.id === TYPE_ID)
}

function nodeById(project, id) {
  return (project?.nodes || []).find((node) => node.id === id)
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

test('upstream-text runs again after a paused export and import', { timeout: 25000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-upstream-text-roundtrip-'))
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
    const held = await theater.setControls({ paused: true }, session.id)
    assert.equal(held.paused, true)

    const imported = await theater.importOrchestration(upstreamOrchestration(), '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.templateDraft, false)
    assert.equal(imported.settings.paused, true)
    const admitted = declaredType(imported.nodeTypes)
    assert.ok(admitted, 'upstream-text was not admitted')
    assert.equal(admitted.executor, 'upstream-text', 'upstream-text was not admitted')
    assert.equal(admitted.autoRun, true)
    const importedNote = nodeById(imported.project, NOTE_ID)
    const importedOutline = nodeById(imported.project, OUTLINE_ID)
    assert.equal(importedNote.body || '', '')
    assert.equal(importedOutline.body, OUTLINE_BODY)
    assert.equal(llmCalls.length, 0, JSON.stringify(view(imported, llmCalls)))

    const paused = await waitFor(async () => {
      const state = await theater.state(session.id)
      return state.scheduler.status === 'idle' ? { done: true, state } : { done: false, state }
    }, 8000)
    assert.equal(paused?.state?.scheduler?.status, 'idle', JSON.stringify(view(paused?.state, llmCalls)))
    await new Promise((resolve) => setTimeout(resolve, 300))
    const beforeExport = await theater.state(session.id)
    assert.equal(nodeById(beforeExport.project, NOTE_ID).body || '', '')
    assert.equal(llmCalls.length, 0)

    const exported = await theater.exportOrchestration(imported.project.id, '', session.id)
    assert.equal(exported.ok, true, JSON.stringify(exported))
    const exportedType = declaredType(exported.orchestration.nodeTypes)
    assert.ok(exportedType, 'export dropped nodeTypes.' + TYPE_ID)
    assert.equal(exportedType.executor, 'upstream-text', 'export dropped executor')
    assert.equal(exportedType.autoRun, true, 'export dropped autoRun')
    const exportedNote = nodeById({ nodes: exported.orchestration.nodes }, NOTE_ID)
    const exportedOutline = nodeById({ nodes: exported.orchestration.nodes }, OUTLINE_ID)
    assert.equal(exportedNote?.body || '', '')
    assert.equal(exportedOutline?.body, OUTLINE_BODY)
    assert.equal(
      (exported.orchestration.edges || []).some((edge) => edge.id === EDGE_ID && edge.role === 'source' && edge.from === OUTLINE_ID && edge.to === NOTE_ID),
      true,
    )

    const again = await theater.importOrchestration(exported.orchestration, '', session.id)
    assert.equal(again.ok, true, JSON.stringify(again))
    assert.notEqual(again.project.id, imported.project.id)
    assert.equal(again.project.templateDraft, false)
    assert.equal(again.settings.paused, true)
    const republished = declaredType(again.nodeTypes)
    assert.ok(republished, 'second project dropped ' + TYPE_ID)
    assert.equal(republished.group, 'text')
    assert.equal(republished.executor, 'upstream-text', 'second project type lost executor upstream-text')
    assert.equal(republished.autoRun, true)
    assert.equal(republished.executable, true)
    const againNote = nodeById(again.project, NOTE_ID)
    const againOutline = nodeById(again.project, OUTLINE_ID)
    assert.equal(againNote.type, TYPE_ID)
    assert.equal(againNote.status, 'idle', JSON.stringify(view(again, llmCalls)))
    assert.equal(againNote.body || '', '')
    assert.equal(againOutline.body, OUTLINE_BODY)
    assert.equal(again.project.nodes.some((node) => node.type === 'agent'), false)
    assert.equal(again.project.edges.some((edge) => edge.role === 'target'), false)
    assert.equal(llmCalls.length, 0, JSON.stringify(view(again, llmCalls)))

    const stillHeld = await waitFor(async () => {
      const state = await theater.state(session.id)
      return state.project?.id === again.project.id && state.scheduler.status === 'idle'
        ? { done: true, state }
        : { done: false, state }
    }, 8000)
    assert.equal(stillHeld?.state?.project?.id, again.project.id)
    assert.equal(stillHeld?.state?.settings?.paused, true)
    await new Promise((resolve) => setTimeout(resolve, 300))
    const heldSecond = await theater.state(session.id)
    const heldNote = nodeById(heldSecond.project, NOTE_ID)
    assert.equal(heldSecond.project.templateDraft, false)
    assert.equal(declaredType(heldSecond.nodeTypes).executor, 'upstream-text')
    assert.equal(heldNote.status, 'idle', JSON.stringify(view(heldSecond, llmCalls)))
    assert.equal(heldNote.body || '', '')
    assert.equal(llmCalls.length, 0, JSON.stringify(view(heldSecond, llmCalls)))

    await theater.setControls({ paused: false }, session.id)
    const finished = await waitFor(async () => {
      const state = await theater.state(session.id)
      const note = nodeById(state.project, NOTE_ID)
      const settled = state.project?.id === again.project.id && (note?.status === 'done' || note?.status === 'error' || note?.body === OUTLINE_BODY)
      return settled ? { done: true, state } : { done: false, state }
    }, 15000)
    const state = finished?.state || await theater.state(session.id)
    const note = nodeById(state.project, NOTE_ID)
    const outline = nodeById(state.project, OUTLINE_ID)
    assert.equal(state.project.id, again.project.id)
    assert.equal(state.project.templateDraft, false)
    assert.equal(declaredType(state.nodeTypes).executor, 'upstream-text', JSON.stringify(view(state, llmCalls)))
    assert.equal(note?.status, 'done', JSON.stringify(view(state, llmCalls)))
    assert.equal(note.body, OUTLINE_BODY, JSON.stringify(view(state, llmCalls)))
    assert.equal(outline.body, OUTLINE_BODY)
    assert.equal(llmCalls.length, 0, JSON.stringify(view(state, llmCalls)))
    assert.equal(state.project.nodes.some((node) => node.type === 'agent'), false)
    assert.equal(
      state.project.edges.some((edge) => edge.id === EDGE_ID && edge.role === 'source' && edge.from === OUTLINE_ID && edge.to === NOTE_ID),
      true,
    )
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
