import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const OUTLINE_BODY = '门口有一封红信封。'
const FILE_NAME = 'budget-guarded.orchestration.json'

function plainOrchestration() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '用户自己的一场',
    nodes: [
      { id: 'brief', type: 'record', title: '简报', body: OUTLINE_BODY },
      { id: 'writer', type: 'agent', title: '编剧', role: 'writer', body: '根据左侧简报写这场剧本。' },
      { id: 'scene', type: 'record', title: '剧本' },
    ],
    edges: [
      { id: 'brief-writer', from: 'brief', to: 'writer', role: 'source' },
      { id: 'writer-scene', from: 'writer', to: 'scene', role: 'target', loopLimit: 1 },
    ],
  }
}

function registerGuardedCapability(extensions) {
  extensions.registerWorkflowCapability({ id: 'guarded-flow', title: 'Guarded Flow' }, {
    matches: (project) => project?.workflowBinding?.capabilityId === 'guarded-flow',
    status: (project) => ({
      status: project?.capabilityState?.status || 'ready',
      reason: project?.capabilityState?.reason || '',
      controls: [{ action: 'start' }],
      history: project?.capabilityState?.history || [],
    }),
    async control(project, action) {
      if (action === 'start' && (project?.capabilityState?.maxRuns ?? 0) <= 0) {
        project.capabilityState = {
          ...(project.capabilityState || {}),
          status: 'ready',
          reason: 'budget-exhausted',
          history: [{ kind: 'refused', code: 'budget-exhausted' }],
        }
        return { ok: false, error: 'budget-exhausted', code: 'budget-exhausted', started: false }
      }
      return { ok: true, started: true }
    },
  })
  extensions.registerWorkflowTemplate({ id: 'guarded-template', capabilityId: 'guarded-flow', title: 'Guarded Template' }, (input = {}) => ({
    title: '预算守卫模板',
    nodes: [{ id: 'brief', type: 'record', title: '简报', body: OUTLINE_BODY }],
    edges: [],
    workflowBinding: { capabilityId: 'guarded-flow', templateId: 'guarded-template' },
    capabilityState: { status: 'ready', maxRuns: Number(input.maxRuns || 0), reason: '', history: [] },
  }))
}

function hasStartFields(autoStart) {
  return Boolean(autoStart) && typeof autoStart === 'object' && Object.hasOwn(autoStart, 'ok') && Object.hasOwn(autoStart, 'started')
}

async function openTheater({ prefix, sessionId, cwd, llm }) {
  const root = await mkdtemp(path.join(tmpdir(), prefix))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const store = createStore({})
  await store.snapshot()
  const session = { id: sessionId, session: { header: { cwd, agentPreset: 'theater' } } }
  const agents = new Map([[session.id, session]])
  const ctx = {
    agents: { get: (id) => agents.get(id) },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') return llm
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const extensions = createExtensions()
  registerGuardedCapability(extensions)
  const theater = createTheater(ctx, store, extensions)
  return {
    root,
    theater,
    extensions,
    async close() {
      await theater.dispose().catch(() => {})
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}

test('a paused plain import and an unpaused zero-budget capability import both return autoStart', { timeout: 20000 }, async () => {
  const llmCalls = []
  const llm = {
    async resolveModelInfo() { return { inputModalities: ['text'] } },
    async *stream() {
      llmCalls.push('stream')
      yield { type: 'text-delta', text: '{"body":""}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const plainRoot = await mkdtemp(path.join(tmpdir(), 'canvas-imported-start-plain-'))
  const plain = await openTheater({ prefix: 'canvas-imported-start-plain-profile-', sessionId: 'plain-import-session', cwd: plainRoot, llm })
  const guardedRoot = await mkdtemp(path.join(tmpdir(), 'canvas-imported-start-guarded-'))
  const guarded = await openTheater({ prefix: 'canvas-imported-start-guarded-profile-', sessionId: 'guarded-import-session', cwd: guardedRoot, llm })
  try {
    await plain.theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, 'plain-import-session')
    await plain.theater.setControls({ paused: true }, 'plain-import-session')
    const pausedPlain = await plain.theater.importOrchestration(plainOrchestration(), '', 'plain-import-session')
    assert.equal(pausedPlain.ok, true, JSON.stringify(pausedPlain))
    assert.equal(pausedPlain.settings?.paused, true)
    assert.equal(hasStartFields(pausedPlain.autoStart), true)
    assert.equal(pausedPlain.autoStart.started, false)
    await new Promise((resolve) => setTimeout(resolve, 200))
    const plainLater = await plain.theater.state('plain-import-session')
    assert.equal(llmCalls.length, 0)
    assert.equal(plainLater.project.nodes.find((node) => node.id === 'scene')?.status, 'idle')

    const guardedFile = {
      kind: 'theater-orchestration',
      version: 1,
      templateId: 'guarded-template',
      input: { maxRuns: 0 },
    }
    await writeFile(path.join(guardedRoot, FILE_NAME), JSON.stringify(guardedFile, null, 2))
    await guarded.theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, 'guarded-import-session')
    const importedGuarded = await guarded.theater.importOrchestration(null, FILE_NAME, 'guarded-import-session')
    assert.equal(importedGuarded.ok, true, JSON.stringify(importedGuarded))
    assert.notEqual(importedGuarded.settings?.paused, true)
    assert.equal(hasStartFields(importedGuarded.autoStart), true)
    assert.notEqual(importedGuarded.autoStart.started, true)
    assert.equal(importedGuarded.project.capabilityState.status, 'ready')
    assert.equal(llmCalls.length, 0)
  } finally {
    await plain.close()
    await guarded.close()
    await rm(plainRoot, { recursive: true, force: true })
    await rm(guardedRoot, { recursive: true, force: true })
  }
})

test('a paused plain template and an unpaused zero-budget capability template both return autoStart', { timeout: 20000 }, async () => {
  const llmCalls = []
  const llm = {
    async resolveModelInfo() { return { inputModalities: ['text'] } },
    async *stream() {
      llmCalls.push('stream')
      yield { type: 'text-delta', text: '{"body":""}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const plainRoot = await mkdtemp(path.join(tmpdir(), 'canvas-instantiate-start-plain-'))
  const plain = await openTheater({ prefix: 'canvas-instantiate-start-plain-profile-', sessionId: 'plain-template-session', cwd: plainRoot, llm })
  const source = plainOrchestration()
  plain.extensions.registerWorkflowTemplate({ id: 'plain-start-shape', title: source.title }, () => ({
    title: source.title,
    nodes: source.nodes,
    edges: source.edges,
  }))
  const guardedRoot = await mkdtemp(path.join(tmpdir(), 'canvas-instantiate-start-guarded-'))
  const guarded = await openTheater({ prefix: 'canvas-instantiate-start-guarded-profile-', sessionId: 'guarded-template-session', cwd: guardedRoot, llm })
  try {
    await plain.theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, 'plain-template-session')
    await plain.theater.setControls({ paused: true }, 'plain-template-session')
    const pausedPlain = await plain.theater.instantiateTemplate('plain-start-shape', {}, 'plain-template-session')
    assert.equal(pausedPlain.ok, true, JSON.stringify(pausedPlain))
    assert.equal(pausedPlain.settings?.paused, true)
    assert.equal(hasStartFields(pausedPlain.autoStart), true)
    assert.equal(pausedPlain.autoStart.started, false)

    await guarded.theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, 'guarded-template-session')
    const instantiated = await guarded.theater.instantiateTemplate('guarded-template', { maxRuns: 0 }, 'guarded-template-session')
    assert.equal(instantiated.ok, true, JSON.stringify(instantiated))
    assert.notEqual(instantiated.settings?.paused, true)
    assert.equal(hasStartFields(instantiated.autoStart), true)
    assert.equal(instantiated.autoStart.started, false)
    assert.equal(instantiated.project.capabilityState.status, 'ready')
    assert.equal(llmCalls.length, 0)
  } finally {
    await plain.close()
    await guarded.close()
    await rm(plainRoot, { recursive: true, force: true })
    await rm(guardedRoot, { recursive: true, force: true })
  }
})
