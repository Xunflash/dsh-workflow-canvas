import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createExtensions } from '../src/extensions.js'
import { getNodeType } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const TYPE_ID = 'audit-note'
const STRAY_ID = 'stray-note'
const TEMPLATE_ID = 'audit-template'
const SESSION_ID = 'lead-session'
const BODY_A = '门口有一封红信封。'
const BODY_B = '灯还没亮。'
const JOINED = BODY_A + '\n' + BODY_B
const FILE_NAME = 'audit-template.orchestration.json'
const EXPORT_NAME = 'audit-roundtrip.orchestration.json'
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const phase = process.env.TEMPLATE_TYPE_PHASE || ''

function templateFile() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    templateId: TEMPLATE_ID,
    input: { title: '审计拼接' },
    nodeTypes: [{
      id: TYPE_ID,
      group: 'text',
      title: '审计场记',
      executor: 'audit-join',
      autoRun: true,
    }],
  }
}

function harness(root, llmCalls) {
  const session = { id: SESSION_ID, session: { header: { cwd: root, agentPreset: 'theater' } } }
  const agents = new Map([[session.id, session]])
  const ctx = {
    agents: { get: (id) => agents.get(id) },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') {
        return {
          async *stream() {
            llmCalls.push('called')
            yield { type: 'text-delta', text: '{"body":"模型不该写这场。"}' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  return { ctx, session, extensions: createExtensions() }
}

function registerJoin(extensions, calls) {
  extensions.registerNodeExecutor('audit-join', ({ node, project }) => {
    calls.handler += 1
    const bodies = []
    for (const edge of project?.edges || []) {
      if (edge.to !== node.id || edge.role !== 'source') continue
      const source = (project.nodes || []).find((item) => item.id === edge.from)
      const text = typeof source?.body === 'string' ? source.body.trim() : ''
      if (text) bodies.push(text)
    }
    return { ok: true, body: bodies.join('\n') }
  })
}

function registerPlainTemplate(extensions, seen) {
  extensions.registerWorkflowTemplate({ id: TEMPLATE_ID, title: '审计拼接' }, (input) => {
    if (seen) seen.push(structuredClone(input))
    return {
      title: '审计拼接',
      nodes: [
        { id: 'brief', type: 'record', title: '简报', body: BODY_A },
        { id: 'aside', type: 'record', title: '旁白', body: BODY_B },
        { id: 'note', type: TYPE_ID, title: '场记', body: '' },
      ],
      edges: [
        { id: 'brief-note', from: 'brief', to: 'note', role: 'source' },
        { id: 'aside-note', from: 'aside', to: 'note', role: 'source' },
      ],
    }
  })
}

function view(state, llmCalls, handlerCalls) {
  const project = state?.project
  return {
    paused: state?.settings?.paused,
    llmCalls: llmCalls.length,
    handlerCalls,
    nodeTypes: (state?.nodeTypes || []).filter((item) => item.id === TYPE_ID).map((item) => ({
      id: item.id,
      executor: item.executor,
      executable: item.executable,
      autoRun: item.autoRun,
    })),
    stored: (project?.nodeTypes || []).filter((item) => item.id === TYPE_ID).map((item) => ({
      executor: item.executor,
      admitted: item.admitted,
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

function requireRoot() {
  const root = process.env.TEMPLATE_TYPE_CWD
  assert.equal(typeof root, 'string')
  assert.equal(root.startsWith(path.sep), true)
  return root
}

async function storedTypes(root) {
  const saved = JSON.parse(await readFile(path.join(root, '.ai-theater', 'canvas.json'), 'utf8'))
  return Object.values(saved.projects || {}).flatMap((project) => project.nodeTypes || [])
}

async function runSave() {
  const root = requireRoot()
  const seen = []
  const calls = { handler: 0 }
  const llmCalls = []
  const { ctx, session, extensions } = harness(root, llmCalls)
  registerJoin(extensions, calls)
  registerPlainTemplate(extensions, seen)
  const store = createStore({})
  await store.snapshot()
  const theater = createTheater(ctx, store, extensions)
  try {
    assert.equal(getNodeType(TYPE_ID), undefined)
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    await theater.setControls({ paused: true }, session.id)
    await writeFile(path.join(root, FILE_NAME), JSON.stringify(templateFile()) + '\n')
    const imported = await theater.importOrchestration(null, FILE_NAME, session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.deepEqual(seen, [{ title: '审计拼接' }])
    assert.equal(Object.hasOwn(seen[0], 'nodeTypes'), false)
    const declared = (imported.nodeTypes || []).find((item) => item.id === TYPE_ID)
    assert.equal(declared?.executor, 'audit-join')
    assert.equal(declared?.executable, true)
    const paused = await waitFor(async () => {
      const state = await theater.state(session.id)
      return state.scheduler.status === 'idle' ? { done: true, state } : { done: false, state }
    }, 8000)
    assert.equal(paused?.state?.scheduler?.status, 'idle')
    const held = await theater.state(session.id)
    const note = held.project.nodes.find((node) => node.id === 'note')
    assert.equal(held.settings.paused, true)
    assert.equal(note?.status, 'idle', JSON.stringify(view(held, llmCalls, calls.handler)))
    assert.equal(note?.body || '', '')
    assert.equal(calls.handler, 0)
    assert.equal(llmCalls.length, 0)
    await theater.dispose()
    const type = (await storedTypes(root)).find((item) => item.id === TYPE_ID)
    assert.ok(type, 'saved project has no audit-note declaration')
    assert.equal(type.group, 'text')
    assert.equal(type.executor, 'audit-join')
    assert.equal(type.admitted, true)
    assert.equal(type.autoRun, true)
  } finally {
    await theater.dispose().catch(() => {})
  }
}

async function runLoad() {
  const root = requireRoot()
  const calls = { handler: 0 }
  const llmCalls = []
  const { ctx, session, extensions } = harness(root, llmCalls)
  registerJoin(extensions, calls)
  assert.equal(extensions.listWorkflowTemplates().length, 0)
  const store = createStore({})
  const theater = createTheater(ctx, store, extensions)
  try {
    const loaded = await theater.state(session.id)
    const declared = (loaded.nodeTypes || []).find((item) => item.id === TYPE_ID)
    assert.ok(declared, JSON.stringify(view(loaded, llmCalls, calls.handler)))
    assert.equal(declared.executor, 'audit-join')
    assert.equal(declared.executable, true)
    assert.equal(getNodeType(TYPE_ID)?.executor, 'audit-join')
    const stored = (loaded.project?.nodeTypes || []).find((item) => item.id === TYPE_ID)
    assert.equal(stored?.executor, 'audit-join')
    assert.equal(loaded.settings.paused, true)
    const held = loaded.project.nodes.find((node) => node.id === 'note')
    assert.equal(held?.type, TYPE_ID)
    assert.equal(held.status, 'idle', JSON.stringify(view(loaded, llmCalls, calls.handler)))
    assert.equal(held.body || '', '')
    assert.equal(calls.handler, 0)
    assert.equal(llmCalls.length, 0)

    await theater.setControls({ paused: false }, session.id)
    const finished = await waitFor(async () => {
      const state = await theater.state(session.id)
      const note = state.project?.nodes.find((node) => node.id === 'note')
      const settled = note?.status === 'done' || note?.status === 'error' || note?.body === JOINED
      return settled ? { done: true, state } : { done: false, state }
    }, 20000)
    const state = finished?.state || await theater.state(session.id)
    const note = state.project?.nodes.find((node) => node.id === 'note')
    assert.equal(note?.status, 'done', JSON.stringify(view(state, llmCalls, calls.handler)))
    assert.equal(note.body, JOINED, JSON.stringify(view(state, llmCalls, calls.handler)))
    assert.equal(llmCalls.length, 0, JSON.stringify(view(state, llmCalls, calls.handler)))
    assert.ok(calls.handler >= 1, 'registered handler was not invoked')
  } finally {
    await theater.dispose().catch(() => {})
  }
}

async function runRoundtrip() {
  const root = requireRoot()
  const calls = { handler: 0 }
  const llmCalls = []
  const { ctx, session, extensions } = harness(root, llmCalls)
  registerJoin(extensions, calls)
  const store = createStore({})
  const theater = createTheater(ctx, store, extensions)
  try {
    await theater.setControls({ paused: true }, session.id)
    const before = await theater.state(session.id)
    const projectId = before.project.id
    const exported = await theater.exportOrchestration(projectId, EXPORT_NAME, session.id)
    assert.equal(exported.ok, true, JSON.stringify(exported))
    assert.equal(exported.orchestration.templateId, undefined)
    const exportedType = (exported.orchestration.nodeTypes || []).find((item) => item.id === TYPE_ID)
    assert.equal(exportedType?.executor, 'audit-join')
    const imported = await theater.importOrchestration(null, EXPORT_NAME, session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.notEqual(imported.project?.id, projectId)
    const live = (imported.nodeTypes || []).find((item) => item.id === TYPE_ID)
    assert.equal(live?.executor, 'audit-join')
    assert.equal(live?.executable, true)
    assert.equal(getNodeType(TYPE_ID)?.executable, true)
    assert.equal(getNodeType(TYPE_ID)?.executor, 'audit-join')
    const stored = (imported.project?.nodeTypes || []).find((item) => item.id === TYPE_ID)
    assert.equal(stored?.executor, 'audit-join')
    assert.equal(typeof extensions.nodeExecutor(TYPE_ID), 'function')
    const onDisk = (await storedTypes(root)).filter((item) => item.id === TYPE_ID)
    assert.ok(onDisk.length >= 2)
    assert.equal(onDisk.every((item) => item.executor === 'audit-join'), true)
  } finally {
    await theater.dispose().catch(() => {})
  }
}

async function runReject() {
  const root = await mkdtemp(path.join(tmpdir(), 'template-type-reject-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const calls = { handler: 0 }
  const llmCalls = []
  const { ctx, session, extensions } = harness(root, llmCalls)
  registerJoin(extensions, calls)
  extensions.registerWorkflowTemplate({ id: TEMPLATE_ID, title: '审计拼接' }, () => ({
    nodes: [{ id: 'note', type: STRAY_ID, title: '杂项', body: '' }],
    edges: [],
  }))
  const store = createStore({})
  await store.snapshot()
  const theater = createTheater(ctx, store, extensions)
  try {
    assert.equal(getNodeType(STRAY_ID), undefined)
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    await theater.setControls({ paused: true }, session.id)
    const file = {
      kind: 'theater-orchestration',
      version: 1,
      templateId: TEMPLATE_ID,
      input: {},
      nodeTypes: [{ id: STRAY_ID, group: 'text', executor: 'not-registered', admitted: true, autoRun: true }],
    }
    await writeFile(path.join(root, 'reject.orchestration.json'), JSON.stringify(file) + '\n')
    const imported = await theater.importOrchestration(null, 'reject.orchestration.json', session.id)
    assert.equal(getNodeType(STRAY_ID), undefined, JSON.stringify(imported))
    assert.equal((imported.nodeTypes || []).some((item) => item.id === STRAY_ID || item.executor === 'not-registered'), false)
    if (imported.ok === false) assert.equal(imported.error, 'bad-executor')
    await theater.dispose()
    let stored = []
    try {
      stored = await storedTypes(root)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    assert.equal(stored.some((item) => item.id === STRAY_ID || item.executor === 'not-registered'), false)
    assert.equal(calls.handler, 0)
    assert.equal(llmCalls.length, 0)
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
}

function spawnPhase(name, root, profile) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
    cwd: repo,
    env: {
      ...process.env,
      TEMPLATE_TYPE_PHASE: name,
      TEMPLATE_TYPE_CWD: root,
      DSH_PROFILE_DIR: profile,
    },
  })
  let out = ''
  let err = ''
  child.stdout.on('data', (chunk) => { out += chunk })
  child.stderr.on('data', (chunk) => { err += chunk })
  const finished = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code) => resolve({ code, out, err }))
  })
  return { child, finished }
}

if (phase === 'save' || phase === 'load' || phase === 'roundtrip' || phase === 'reject') {
  const run = phase === 'save' ? runSave : phase === 'load' ? runLoad : phase === 'roundtrip' ? runRoundtrip : runReject
  try {
    await run()
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
} else {
  test('a template file keeps its declared node type across a new process', { timeout: 120000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'template-type-restart-'))
    const profile = path.join(root, 'profile')
    const children = []
    try {
      for (const name of ['save', 'load', 'roundtrip', 'reject']) {
        const spawned = spawnPhase(name, root, profile)
        children.push(spawned.child)
        const result = await spawned.finished
        assert.equal(result.code, 0, name + ' process failed\n' + result.out + '\n' + result.err)
        assert.equal((result.out + result.err).includes('AssertionError'), false, result.out + '\n' + result.err)
      }
    } finally {
      for (const child of children) child.kill('SIGTERM')
      await rm(root, { recursive: true, force: true })
    }
  })
}
