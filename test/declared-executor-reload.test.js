import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createExtensions } from '../src/extensions.js'
import { getNodeType, normalizeProject } from '../src/logic.js'
import { resolveNodeType } from '../src/node-types.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const TYPE_ID = 'field-note'
const SESSION_ID = 'lead-session'
const BODY_A = '门口有一封红信封。'
const BODY_B = '灯还没亮。'
const JOINED = BODY_A + '\n' + BODY_B
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const phase = process.env.DECLARED_EXECUTOR_PHASE || 'save'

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

function harness(root) {
  const llmCalls = []
  const calls = { handler: 0 }
  const session = { id: SESSION_ID, session: { header: { cwd: root, agentPreset: 'theater' } } }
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
  function registerJoin() {
    extensions.registerNodeExecutor('join-sources', ({ node, project }) => {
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
  return { ctx, session, llmCalls, calls, extensions, registerJoin }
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
    stored: (project?.nodeTypes || []).filter((item) => item.id === TYPE_ID).map((item) => item.executor),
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

async function runLoad() {
    const root = process.env.DECLARED_EXECUTOR_CWD
    assert.equal(typeof root, 'string')
    assert.equal(root.startsWith(path.sep), true)
    normalizeProject({ title: 'plain', nodeTypes: [{ id: 'plain-note', group: 'text', autoRun: true }], nodes: [] })
    assert.equal(getNodeType('plain-note')?.executor, 'text')
    normalizeProject({
      title: 'upstream',
      nodeTypes: [{ id: 'copy-note', group: 'text', executor: 'upstream-text', autoRun: true }],
      nodes: [],
    })
    assert.equal(getNodeType('copy-note')?.executor, 'upstream-text')
    const marked = normalizeProject({
      title: 'marked',
      nodeTypes: [{ id: 'ghost-note', group: 'text', executor: 'not-registered', admitted: true, autoRun: true }],
      nodes: [],
    })
    assert.equal(getNodeType('ghost-note'), undefined)
    assert.deepEqual(marked.nodeTypes, [{ id: 'ghost-note', group: 'text', executor: 'not-registered', admitted: true, autoRun: true }])
    assert.equal(marked.nodeTypeErrors[0].index, 0)
    assert.equal(marked.nodeTypeErrors[0].id, 'ghost-note')
    assert.equal(marked.nodeTypeErrors[0].error, 'bad-executor')
    assert.match(marked.nodeTypeErrors[0].detail, /not-registered/)
    assert.equal(resolveNodeType('ghost-note', marked), undefined)
    const listed = normalizeProject({
      title: 'listed',
      nodeTypes: [{ id: 'other-note', group: 'text', executor: 'not-registered', admitted: true, autoRun: true }],
      nodes: [],
    }, ['join-sources'])
    assert.equal(getNodeType('other-note'), undefined)
    assert.deepEqual(listed.nodeTypes, [{ id: 'other-note', group: 'text', executor: 'not-registered', admitted: true, autoRun: true }])
    assert.equal(listed.nodeTypeErrors[0].index, 0)
    assert.equal(listed.nodeTypeErrors[0].id, 'other-note')
    assert.equal(listed.nodeTypeErrors[0].error, 'bad-executor')
    assert.match(listed.nodeTypeErrors[0].detail, /not-registered/)
    assert.equal(resolveNodeType('other-note', listed), undefined)

    const { ctx, session, llmCalls, calls, extensions, registerJoin } = harness(root)
    const store = createStore({})
    const theater = createTheater(ctx, store, extensions)
    registerJoin()
    try {
      const loaded = await theater.state(session.id)
      const declared = (loaded.nodeTypes || []).find((item) => item.id === TYPE_ID)
      assert.ok(declared, JSON.stringify(view(loaded, llmCalls, calls.handler)))
      assert.equal(declared.executor, 'join-sources')
      assert.equal(declared.executable, true)
      assert.equal(getNodeType(TYPE_ID)?.executor, 'join-sources')
      const stored = (loaded.project?.nodeTypes || []).find((item) => item.id === TYPE_ID)
      assert.equal(stored?.executor, 'join-sources')
      const held = loaded.project.nodes.find((node) => node.id === 'note')
      assert.equal(held?.type, TYPE_ID)
      assert.equal(loaded.settings.paused, true)
      assert.equal(held.status, 'idle', JSON.stringify(view(loaded, llmCalls, calls.handler)))
      assert.equal(held.body || '', '')
      assert.equal(llmCalls.length, 0)
      assert.equal(calls.handler, 0)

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

if (phase === 'load') {
  await runLoad()
} else {
  test('a new process keeps a registered text executor when the project is reloaded', { timeout: 90000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'canvas-declared-reload-'))
    const previous = process.env.DSH_PROFILE_DIR
    const profile = path.join(root, 'profile')
    process.env.DSH_PROFILE_DIR = profile
    const { ctx, session, llmCalls, calls, extensions, registerJoin } = harness(root)
    registerJoin()
    const store = createStore({})
    await store.snapshot()
    const theater = createTheater(ctx, store, extensions)
    let child = null
    try {
      await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
      await theater.setControls({ paused: true }, session.id)
      const imported = await theater.importOrchestration(joinOrchestration(), '', session.id)
      assert.equal(imported.ok, true, JSON.stringify(imported))
      const declared = (imported.nodeTypes || []).find((item) => item.id === TYPE_ID)
      assert.equal(declared?.executor, 'join-sources')
      const paused = await waitFor(async () => {
        const state = await theater.state(session.id)
        return state.scheduler.status === 'idle' ? { done: true, state } : { done: false, state }
      }, 8000)
      assert.equal(paused?.state?.scheduler?.status, 'idle')
      const held = await theater.state(session.id)
      const heldNote = held.project.nodes.find((node) => node.id === 'note')
      assert.equal(held.settings.paused, true)
      assert.equal(heldNote.status, 'idle', JSON.stringify(view(held, llmCalls, calls.handler)))
      assert.equal(heldNote.body || '', '')
      assert.equal(llmCalls.length, 0)
      assert.equal(calls.handler, 0)
      await theater.dispose()
      const saved = JSON.parse(await readFile(path.join(root, '.ai-theater', 'canvas.json'), 'utf8'))
      const stored = Object.values(saved.projects || {}).flatMap((project) => project.nodeTypes || [])
      assert.equal(stored.find((item) => item.id === TYPE_ID)?.executor, 'join-sources')

      child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
        cwd: repo,
        env: {
          ...process.env,
          DECLARED_EXECUTOR_PHASE: 'load',
          DECLARED_EXECUTOR_CWD: root,
          DSH_PROFILE_DIR: profile,
        },
      })
      let out = ''
      let err = ''
      child.stdout.on('data', (chunk) => { out += chunk })
      child.stderr.on('data', (chunk) => { err += chunk })
      const code = await new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('close', resolve)
      })
      const report = `${out}\n${err}`
      assert.equal(code, 0, `load process failed\n${report}`)
      assert.equal(report.includes('AssertionError'), false, report)
    } finally {
      child?.kill('SIGTERM')
      await theater.dispose().catch(() => {})
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    }
  })
}
