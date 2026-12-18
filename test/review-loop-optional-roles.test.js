import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

function roleGapOrchestration(acceptance) {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: acceptance ? '缺验收项目' : '记录不是记录节点',
    nodeTypes: [{ id: 'note-card', group: 'text', title: '备注卡' }],
    nodes: [
      { id: 'brief', type: 'record', title: '简报', body: '门口有一封信。' },
      { id: 'worker', type: 'agent', title: '编剧', role: 'writer', body: '根据简报写这场。' },
      { id: 'scene', type: 'record', title: '剧本' },
      { id: 'reviewer', type: 'agent', title: '评审', role: 'reviewer', body: '只读评审。' },
      { id: 'review', type: 'record', title: '评审意见' },
      { id: 'recorder', type: 'agent', title: '记录', role: 'writer', body: '记下这一轮。' },
      { id: 'record', type: 'note-card', title: '不是记录节点' },
    ],
    edges: [
      { id: 'brief-worker', from: 'brief', to: 'worker', role: 'source' },
      { id: 'worker-scene', from: 'worker', to: 'scene', role: 'target', loopLimit: 1 },
      { id: 'reviewer-review', from: 'reviewer', to: 'review', role: 'target', loopLimit: 1 },
      { id: 'recorder-record', from: 'recorder', to: 'record', role: 'target', loopLimit: 1 },
    ],
    workflow: {
      enabled: true,
      workerIds: ['worker'],
      reviewIds: ['review'],
      recordId: 'record',
      ...(acceptance ? { acceptance } : {}),
    },
  }
}

async function openTheater() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-review-loop-roles-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const calls = []
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const ctx = {
    agents: { get: (id) => id === session.id ? session : undefined },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') return { async *stream() { calls.push('stream'); throw new Error('import test must not call a model') } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const theater = createTheater(ctx, store, createExtensions())
  return {
    root,
    previous,
    calls,
    theater,
    session,
    async close() {
      await theater.dispose().catch(() => {})
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}

async function waitUntilIdle(theater, sessionId) {
  const start = Date.now()
  let state = null
  while (Date.now() - start < 4000) {
    state = await theater.state(sessionId)
    if (state.scheduler?.status === 'idle') return state
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return state
}

async function importFile(h, name, orchestration) {
  await h.theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, h.session.id)
  await h.theater.setControls({ paused: true }, h.session.id)
  await writeFile(path.join(h.root, name), `${JSON.stringify(orchestration)}\n`)
  return h.theater.importOrchestration(null, name, h.session.id)
}

test('a review loop whose record id is not a record node still imports and selects by its edges', async () => {
  const h = await openTheater()
  try {
    const imported = await importFile(h, 'missing-record.orchestration.json', roleGapOrchestration())
    assert.equal(imported.ok, true, JSON.stringify({ ok: imported.ok, error: imported.error }))
    assert.notEqual(imported.error, 'workflow-record-required')
    assert.equal(imported.project.workflow.enabled, true)
    assert.deepEqual(imported.project.workflow.workerIds, ['worker'])
    assert.deepEqual(imported.project.workflow.reviewIds, ['review'])
    assert.equal(imported.project.workflow.recordId, 'record')
    assert.notEqual(imported.project.nodes.find((node) => node.id === 'record').type, 'record')
    assert.notEqual(imported.project.workflow.status, 'paused')
    assert.equal(imported.project.execution.status, 'idle')
    assert.equal(imported.project.execution.capabilityId, undefined)

    const saved = await waitUntilIdle(h.theater, h.session.id)
    assert.equal(saved.scheduler.status, 'idle', JSON.stringify(saved.scheduler))
    assert.equal(saved.project.id, imported.project.id)
    assert.equal(saved.projects.some((project) => project.id === imported.project.id), true)
    assert.notEqual(saved.project.workflow.status, 'paused')
    assert.equal(saved.project.execution.status, 'idle')
    assert.equal(saved.project.execution.capabilityId, undefined)
    const edge = saved.project.edges.find((item) => item.from === 'worker' && item.to === 'scene')
    assert.equal(edge.role, 'target')
    const ready = autoReadyIds(saved.project)
    assert.equal(ready.includes('worker'), true, JSON.stringify(ready))
    assert.equal(ready.includes('scene'), false, JSON.stringify(ready))
    assert.equal(saved.project.nodes.some((node) => node.status === 'generating' || node.videoRequestId), false)
    assert.deepEqual(h.calls, [])
  } finally {
    await h.close()
  }
})

test('a review loop whose acceptance project does not exist still imports and is not paused', async () => {
  const h = await openTheater()
  try {
    const imported = await importFile(h, 'missing-acceptance.orchestration.json', roleGapOrchestration({
      projectId: 'missing-acceptance-project',
      nodeIds: ['scene'],
    }))
    assert.equal(imported.ok, true, JSON.stringify({ ok: imported.ok, error: imported.error }))
    assert.notEqual(imported.error, 'workflow-acceptance-required')
    assert.notEqual(imported.error, 'workflow-record-required')
    assert.equal(imported.project.workflow.acceptance.projectId, 'missing-acceptance-project')
    assert.equal(imported.projects.some((project) => project.id === 'missing-acceptance-project'), false)
    assert.notEqual(imported.project.workflow.status, 'paused')
    assert.equal(imported.project.execution.capabilityId, undefined)

    const saved = await waitUntilIdle(h.theater, h.session.id)
    assert.equal(saved.scheduler.status, 'idle', JSON.stringify(saved.scheduler))
    assert.equal(saved.project.id, imported.project.id)
    assert.equal(saved.projects.some((project) => project.id === imported.project.id), true)
    assert.equal(saved.projects.some((project) => project.id === 'missing-acceptance-project'), false)
    assert.notEqual(saved.project.workflow.status, 'paused')
    assert.equal(saved.project.workflow.acceptance.projectId, 'missing-acceptance-project')
    assert.equal(saved.project.nodes.some((node) => node.status === 'generating' || node.videoRequestId), false)
    assert.deepEqual(h.calls, [])
  } finally {
    await h.close()
  }
})

function pausedAcceptanceGap() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '已有执行号但缺验收',
    nodes: [
      { id: 'brief', type: 'record', title: '简报', body: '门口有一封信。' },
      { id: 'worker', type: 'agent', title: '编剧', role: 'writer', body: '根据简报写这场。' },
      { id: 'result', type: 'record', title: '剧本' },
      { id: 'reviewer', type: 'agent', title: '评审', role: 'reviewer', body: '只读评审。' },
      { id: 'review', type: 'record', title: '评审意见' },
      { id: 'recorder', type: 'agent', title: '记录', role: 'writer', body: '记下这一轮。' },
      { id: 'record', type: 'record', title: '记录' },
    ],
    edges: [
      { id: 'brief-worker', from: 'brief', to: 'worker', role: 'source' },
      { id: 'worker-result', from: 'worker', to: 'result', role: 'target', loopLimit: 1 },
      { id: 'reviewer-review', from: 'reviewer', to: 'review', role: 'target', loopLimit: 1 },
      { id: 'recorder-record', from: 'recorder', to: 'record', role: 'target', loopLimit: 1 },
    ],
    workflow: {
      enabled: true,
      executionId: 'already-set',
      status: 'paused',
      workerIds: ['worker'],
      reviewIds: ['review'],
      recordId: 'record',
      acceptance: { projectId: 'missing-acceptance-project', nodeIds: ['shot'] },
    },
  }
}

test('a paused acceptance gap with an execution id already set imports without binding the review loop', async () => {
  const h = await openTheater()
  try {
    const imported = await importFile(h, 'paused-acceptance.orchestration.json', pausedAcceptanceGap())
    assert.equal(imported.ok, true, JSON.stringify({ ok: imported.ok, error: imported.error }))
    assert.notEqual(imported.error, 'workflow-acceptance-required')
    assert.equal(imported.project.workflow.executionId, 'already-set')
    assert.equal(imported.project.workflow.status, 'paused')
    assert.equal(imported.project.workflow.acceptance.projectId, 'missing-acceptance-project')
    assert.equal(imported.projects.some((project) => project.id === 'missing-acceptance-project'), false)
    assert.equal(imported.project.execution.capabilityId, undefined)

    const saved = await waitUntilIdle(h.theater, h.session.id)
    assert.equal(saved.scheduler.status, 'idle', JSON.stringify(saved.scheduler))
    assert.equal(saved.project.id, imported.project.id)
    assert.equal(saved.projects.some((project) => project.id === imported.project.id), true)
    assert.equal(saved.projects.some((project) => project.id === 'missing-acceptance-project'), false)
    assert.equal(saved.project.workflow.executionId, 'already-set')
    assert.equal(saved.project.workflow.status, 'paused')
    assert.equal(saved.project.workflow.acceptance.projectId, 'missing-acceptance-project')
    assert.equal(saved.project.execution.capabilityId, undefined)
    const edge = saved.project.edges.find((item) => item.from === 'worker' && item.to === 'result')
    assert.equal(edge.role, 'target')
    const ready = autoReadyIds(saved.project)
    assert.equal(ready.includes('worker'), true, JSON.stringify(ready))
    assert.equal(ready.includes('result'), false, JSON.stringify(ready))
    assert.equal(saved.project.nodes.some((node) => node.status === 'generating' || node.videoRequestId), false)
    assert.deepEqual(h.calls, [])
  } finally {
    await h.close()
  }
})
