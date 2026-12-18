import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

function ordinaryOrchestration() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '普通一场',
    nodes: [
      { id: 'brief', type: 'record', title: '简报', body: '门口有一封信。' },
      { id: 'writer', type: 'agent', title: '编剧', role: 'writer', body: '根据简报写这场。' },
      { id: 'scene', type: 'record', title: '剧本' },
    ],
    edges: [
      { id: 'brief-writer', from: 'brief', to: 'writer', role: 'source' },
      { id: 'writer-scene', from: 'writer', to: 'scene', role: 'target', loopLimit: 1 },
    ],
    workflow: { enabled: true, workerIds: [], reviewIds: [], recordId: '' },
  }
}

function writerReviewOrchestration() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '写手当评审',
    nodes: [
      { id: 'worker', type: 'agent', title: '实现', role: 'writer', body: '写结果。' },
      { id: 'result', type: 'record', title: '结果' },
      { id: 'reviewer', type: 'agent', title: '评审', role: 'writer', body: '评审结果。' },
      { id: 'review', type: 'record', title: '评审意见' },
      { id: 'recorder', type: 'agent', title: '记录', role: 'writer', body: '记下这一轮。' },
      { id: 'record', type: 'record', title: '记录' },
    ],
    edges: [
      { id: 'worker-result', from: 'worker', to: 'result', role: 'target', loopLimit: 1 },
      { id: 'reviewer-review', from: 'reviewer', to: 'review', role: 'target', loopLimit: 1 },
      { id: 'recorder-record', from: 'recorder', to: 'record', role: 'target', loopLimit: 1 },
    ],
    workflow: { enabled: true, workerIds: ['worker'], reviewIds: ['review'], recordId: 'record' },
  }
}

async function openTheater() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-non-review-import-'))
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

test('an enabled workflow with empty members imports and still selects by its edges', async () => {
  const h = await openTheater()
  try {
    await h.theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, h.session.id)
    await h.theater.setControls({ paused: true }, h.session.id)
    await writeFile(path.join(h.root, 'plain.orchestration.json'), `${JSON.stringify(ordinaryOrchestration())}\n`)
    const imported = await h.theater.importOrchestration(null, 'plain.orchestration.json', h.session.id)
    assert.equal(imported.ok, true, JSON.stringify({ ok: imported.ok, error: imported.error }))
    assert.notEqual(imported.error, 'workflow-members-required')
    assert.equal(imported.project.templateDraft, false)
    assert.equal(imported.project.autoRun, true)
    assert.equal(imported.project.workflow.enabled, true)
    assert.deepEqual(imported.project.workflow.workerIds, [])
    assert.deepEqual(imported.project.workflow.reviewIds, [])
    assert.equal(imported.project.workflow.recordId, '')
    assert.notEqual(imported.project.workflow.status, 'paused')
    assert.equal(imported.project.execution.status, 'idle')
    assert.equal(imported.project.execution.capabilityId, undefined)

    const saved = await waitUntilIdle(h.theater, h.session.id)
    assert.equal(saved.scheduler.status, 'idle', JSON.stringify(saved.scheduler))
    assert.equal(saved.project.id, imported.project.id)
    assert.equal(saved.projects.some((project) => project.id === imported.project.id), true)
    assert.equal(saved.project.templateDraft, false)
    assert.equal(saved.project.autoRun, true)
    assert.notEqual(saved.project.workflow.status, 'paused')
    assert.equal(saved.project.execution.status, 'idle')
    assert.equal(saved.project.execution.capabilityId, undefined)
    const edge = saved.project.edges.find((item) => item.from === 'writer' && item.to === 'scene')
    assert.equal(edge.role, 'target')
    const ready = autoReadyIds(saved.project)
    assert.equal(ready.includes('writer'), true, JSON.stringify(ready))
    assert.equal(ready.includes('scene'), false, JSON.stringify(ready))
    assert.equal(saved.project.nodes.some((node) => node.status === 'generating' || node.videoRequestId), false)
    assert.deepEqual(h.calls, [])
  } finally {
    await h.close()
  }
})

test('an enabled review loop that uses a writer as reviewer is saved and selected by its edges', async () => {
  const h = await openTheater()
  try {
    await h.theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, h.session.id)
    await h.theater.setControls({ paused: true }, h.session.id)
    await writeFile(path.join(h.root, 'writer-review.orchestration.json'), `${JSON.stringify(writerReviewOrchestration())}\n`)
    const imported = await h.theater.importOrchestration(null, 'writer-review.orchestration.json', h.session.id)
    assert.equal(imported.ok, true, JSON.stringify({ ok: imported.ok, error: imported.error }))
    assert.notEqual(imported.error, 'workflow-readonly-reviewer-required')
    assert.equal(imported.project.templateDraft, false)
    assert.equal(imported.project.autoRun, true)
    assert.equal(imported.project.workflow.enabled, true)
    assert.deepEqual(imported.project.workflow.workerIds, ['worker'])
    assert.deepEqual(imported.project.workflow.reviewIds, ['review'])
    assert.equal(imported.project.workflow.recordId, 'record')
    assert.notEqual(imported.project.workflow.status, 'paused')
    assert.equal(imported.project.execution.status, 'idle')
    assert.equal(imported.project.execution.capabilityId, undefined)

    const saved = await waitUntilIdle(h.theater, h.session.id)
    assert.equal(saved.scheduler.status, 'idle', JSON.stringify(saved.scheduler))
    assert.equal(saved.project.id, imported.project.id)
    assert.equal(saved.projects.some((project) => project.id === imported.project.id && project.title === '写手当评审'), true)
    assert.equal(saved.project.templateDraft, false)
    assert.equal(saved.project.autoRun, true)
    assert.notEqual(saved.project.workflow.status, 'paused')
    assert.equal(saved.project.execution.status, 'idle')
    assert.equal(saved.project.execution.capabilityId, undefined)
    const edge = saved.project.edges.find((item) => item.from === 'reviewer' && item.to === 'review')
    assert.equal(edge.role, 'target')
    const ready = autoReadyIds(saved.project)
    assert.equal(ready.includes('reviewer'), true, JSON.stringify(ready))
    assert.equal(ready.includes('worker'), true, JSON.stringify(ready))
    assert.equal(ready.includes('review'), false, JSON.stringify(ready))
    assert.equal(ready.includes('result'), false, JSON.stringify(ready))
    assert.equal(saved.project.nodes.some((node) => node.status === 'generating' || node.videoRequestId), false)
    assert.deepEqual(h.calls, [])
  } finally {
    await h.close()
  }
})
