import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { getNodeType } from '../src/node-types.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { readOrchestration } from '../src/workflow/orchestration.js'

const TYPE_ID = 'field-note'
const TEMPLATE_ID = 'field-assign'
const WRITER_ID = 'writer001'
const SCRIPT_ID = 'script001'
const NOTE_ID = 'note'
const BODY_A = '门口有一封红信封。'
const BODY_B = '灯还没亮。'
const JOINED = BODY_A + '\n' + BODY_B
const FILE_NAME = 'template-declared-run.json'

function templateFile() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    templateId: TEMPLATE_ID,
    skillAssignments: { record: ['scene-craft'] },
    nodeTypes: [{
      id: TYPE_ID,
      group: 'text',
      executor: 'join-sources',
      autoRun: true,
    }],
  }
}

function view(state, modelCalls, handlerCalls) {
  const project = state?.project
  return {
    templateDraft: project?.templateDraft,
    autoRun: project?.autoRun,
    paused: state?.settings?.paused,
    scheduler: state?.scheduler,
    modelCalls,
    handlerCalls,
    nodeTypes: (state?.nodeTypes || []).filter((item) => item.id === TYPE_ID).map((item) => ({
      id: item.id,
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
    skillEdges: sceneCraftEdges(project).length,
  }
}

function sceneCraftEdges(project) {
  const nodes = new Map((project?.nodes || []).map((node) => [node.id, node]))
  return (project?.edges || []).filter((edge) => {
    const skill = nodes.get(edge.from)
    return edge.role === 'skill' && edge.to === WRITER_ID && skill?.type === 'skill' && skill.title === 'scene-craft'
  })
}

function subjectLine(request) {
  const content = request?.messages?.[0]?.content
  const text = Array.isArray(content) ? content.map((part) => part?.text || '').join('\n') : ''
  return text.split('\n')[0] || ''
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

test('a template import assigns a skill and runs a declared text executor', { timeout: 25000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'template-declared-run-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const modelCalls = []
  let handlerCalls = 0
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const agents = new Map([[session.id, session]])
  const ctx = {
    agents: { get: (id) => agents.get(id) },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') {
        return {
          async *stream(request) {
            modelCalls.push(subjectLine(request))
            yield { type: 'text-delta', text: '{"body":"模型写了剧本。"}' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const extensions = createExtensions()
  const removeExecutor = extensions.registerNodeExecutor('join-sources', ({ node, project }) => {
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
  extensions.registerWorkflowTemplate({ id: TEMPLATE_ID, title: '场记模板' }, () => ({
    title: '场记模板',
    nodes: [
      { id: 'brief', type: 'record', title: '简报', body: BODY_A },
      { id: 'aside', type: 'record', title: '旁白', body: BODY_B },
      { id: NOTE_ID, type: TYPE_ID, title: '场记', body: '' },
      { id: WRITER_ID, type: 'agent', title: '编剧', role: 'writer' },
      { id: SCRIPT_ID, type: 'record', title: '剧本' },
    ],
    edges: [
      { id: 'brief-note', from: 'brief', to: NOTE_ID, role: 'source' },
      { id: 'aside-note', from: 'aside', to: NOTE_ID, role: 'source' },
      { id: 'writer-script', from: WRITER_ID, to: SCRIPT_ID, role: 'target', priority: 1, loopLimit: 1 },
    ],
  }))
  const theater = createTheater(ctx, store, extensions)
  try {
    assert.equal(getNodeType(TYPE_ID), undefined)
    const file = templateFile()
    assert.equal(file.nodeTypes[0].id, TYPE_ID)
    assert.equal(file.nodeTypes[0].group, 'text')
    assert.equal(file.nodeTypes[0].executor, 'join-sources')
    assert.equal(file.nodeTypes[0].autoRun, true)
    assert.equal(Object.hasOwn(file, 'nodes'), false)
    assert.equal(Object.hasOwn(file, 'edges'), false)
    const read = readOrchestration(file)
    assert.equal(read.ok, true)
    assert.equal(read.templateId, TEMPLATE_ID)
    assert.deepEqual(read.nodeTypes, file.nodeTypes)
    assert.equal(Object.hasOwn(read, 'nodes'), false)
    assert.equal(Object.hasOwn(read, 'edges'), false)

    await mkdir(path.join(root, '.agents', 'skills', 'scene-craft'), { recursive: true })
    await writeFile(path.join(root, '.agents', 'skills', 'scene-craft', 'SKILL.md'), [
      '---',
      'name: scene-craft',
      'description: Shape one scene before it is written.',
      '---',
      '',
      'Keep the scene concrete.',
      '',
    ].join('\n'))
    await writeFile(path.join(root, FILE_NAME), JSON.stringify(file) + '\n')
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    const held = await theater.setControls({ paused: true }, session.id)
    assert.equal(held.paused, true)

    const beforeImport = await theater.state(session.id)
    const imported = await theater.importOrchestration(null, FILE_NAME, session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.templateDraft, false)
    assert.equal(imported.settings.paused, true)
    assert.equal(imported.autoStart?.started, false)
    assert.equal(sceneCraftEdges(imported.project).length, 1)
    assert.deepEqual(imported.settings.skillAssignments, beforeImport.settings.skillAssignments)
    assert.deepEqual(imported.project.skillAssignments, { record: ['scene-craft'] })
    const exported = await theater.exportOrchestration(imported.project.id, '', session.id)
    assert.equal(exported.ok, true, JSON.stringify(exported))
    assert.deepEqual(exported.orchestration.skillAssignments, { record: ['scene-craft'] })
    const declared = (imported.nodeTypes || []).find((item) => item.id === TYPE_ID)
    assert.equal(declared?.group, 'text')
    assert.equal(declared?.executor, 'join-sources')
    assert.equal(declared?.executable, true)
    assert.equal(declared?.autoRun, true)
    assert.equal(getNodeType(TYPE_ID)?.group, 'text')
    assert.equal(getNodeType(TYPE_ID)?.executor, 'join-sources')
    assert.equal(getNodeType(TYPE_ID)?.autoRun, true)
    const importedNote = imported.project.nodes.find((node) => node.id === NOTE_ID)
    assert.equal(importedNote?.type, TYPE_ID)
    assert.equal(importedNote?.status, 'idle', JSON.stringify(view(imported, modelCalls, handlerCalls)))
    assert.equal(importedNote?.body || '', '')
    assert.equal(handlerCalls, 0)
    assert.deepEqual(modelCalls.filter((line) => line === '类型: field-note'), [])

    const paused = await waitFor(async () => {
      const state = await theater.state(session.id)
      return state.scheduler.status === 'idle' ? { done: true, state } : { done: false, state }
    }, 8000)
    assert.equal(paused?.state?.scheduler?.status, 'idle', JSON.stringify(view(paused?.state, modelCalls, handlerCalls)))
    await new Promise((resolve) => setTimeout(resolve, 300))
    const resting = await theater.state(session.id)
    const restingNote = resting.project.nodes.find((node) => node.id === NOTE_ID)
    assert.equal(resting.settings.paused, true)
    assert.equal(restingNote.status, 'idle')
    assert.equal(restingNote.body || '', '')
    assert.equal(handlerCalls, 0)
    assert.deepEqual(modelCalls.filter((line) => line === '类型: field-note'), [])

    await theater.setControls({ paused: false }, session.id)
    const finished = await waitFor(async () => {
      const state = await theater.state(session.id)
      const note = state.project?.nodes.find((node) => node.id === NOTE_ID)
      const settled = note?.status === 'done' || note?.status === 'error' || note?.body === JOINED
      return settled ? { done: true, state } : { done: false, state }
    }, 15000)
    await theater.setControls({ paused: true }, session.id)
    const state = finished?.state || await theater.state(session.id)
    const note = state.project?.nodes.find((node) => node.id === NOTE_ID)
    assert.equal(note?.status, 'done', JSON.stringify(view(state, modelCalls, handlerCalls)))
    assert.equal(note.body, JOINED, JSON.stringify(view(state, modelCalls, handlerCalls)))
    assert.ok(handlerCalls >= 1, 'registered handler was not invoked')
    assert.deepEqual(modelCalls.filter((line) => line === '类型: field-note'), [], JSON.stringify(view(state, modelCalls, handlerCalls)))
    assert.equal(sceneCraftEdges(state.project).length, 1)
  } finally {
    await theater.dispose().catch(() => {})
    removeExecutor()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
