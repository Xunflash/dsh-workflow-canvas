import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { admitWorkflowImport, cleanWorkflow, reviewLoopCapabilityMatch, validateWorkflow } from '../src/workflow/model.js'

function nodes({ recordType = 'record', split = false, notes = false, secondReviewer = false } = {}) {
  return [
    { id: 'brief', type: 'record', title: '简报', body: '门口有一封信。' },
    { id: 'worker', type: 'agent', title: '编剧', role: 'writer', body: '根据简报写这场。', ...(split ? { dispatch: 'split' } : {}) },
    { id: 'scene', type: 'record', title: '剧本' },
    ...(split ? [{ id: 'extra', type: 'record', title: '额外' }] : []),
    { id: 'reviewer', type: 'agent', title: '评审', role: 'reviewer', body: '只读评审。' },
    ...(secondReviewer ? [{ id: 'reviewer2', type: 'agent', title: '第二评审', role: 'reviewer', body: '只读评审。' }] : []),
    { id: 'review', type: 'record', title: '评审意见' },
    ...(notes ? [{ id: 'notes', type: 'record', title: '另一条意见' }] : []),
    { id: 'recorder', type: 'agent', title: '记录', role: 'writer', body: '记下这一轮。' },
    { id: 'record', type: recordType, title: '记录' },
  ]
}

function edges({ split = false, notes = false, notesFrom = 'reviewer' } = {}) {
  return [
    { id: 'brief-worker', from: 'brief', to: 'worker', role: 'source' },
    { id: 'worker-scene', from: 'worker', to: 'scene', role: 'target', loopLimit: 1 },
    ...(split ? [{ id: 'worker-extra', from: 'worker', to: 'extra', role: 'target', loopLimit: 1 }] : []),
    { id: 'reviewer-review', from: 'reviewer', to: 'review', role: 'target', loopLimit: 1 },
    ...(notes ? [{ id: 'notes-edge', from: notesFrom, to: 'notes', role: 'target', loopLimit: 1 }] : []),
    { id: 'recorder-record', from: 'recorder', to: 'record', role: 'target', loopLimit: 1 },
  ]
}

function orchestration(title, options = {}) {
  const reviewIds = options.reviewIds || ['review']
  return {
    kind: 'theater-orchestration',
    version: 1,
    title,
    nodes: nodes(options),
    edges: edges(options),
    workflow: {
      enabled: true,
      workerIds: ['worker'],
      reviewIds,
      recordId: 'record',
      ...(options.roundLimit ? { executionId: 'stored-round', round: 2, maxRounds: 1 } : {}),
    },
    workflowBinding: { capabilityId: 'review-loop', version: 1 },
  }
}

function asProject(file) {
  return structuredClone({
    id: 'loop-project',
    nodes: file.nodes,
    edges: file.edges,
    workflow: file.workflow,
    workflowBinding: file.workflowBinding,
  })
}

function seenWorkflow(workflow) {
  const cleaned = cleanWorkflow(workflow)
  if (cleaned.executionId) return cleaned
  return cleanWorkflow({ ...cleaned, executionId: 'import-check', round: 1, lastFeedback: '' })
}

async function openTheater() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-structural-import-'))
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

async function importFile(h, name, file) {
  await h.theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, h.session.id)
  await h.theater.setControls({ paused: true }, h.session.id)
  await writeFile(path.join(h.root, name), `${JSON.stringify(file)}\n`)
  return h.theater.importOrchestration(null, name, h.session.id)
}

function assertHeld(file, code) {
  const project = asProject(file)
  assert.equal(validateWorkflow(project, seenWorkflow(project.workflow)), code)
  const admission = admitWorkflowImport(asProject(file))
  assert.deepEqual(admission, { ok: true, prepare: false })
  assert.equal(reviewLoopCapabilityMatch(asProject(file)), false)
}

function assertBlocked(file, firstCode) {
  const project = asProject(file)
  if (firstCode) assert.equal(validateWorkflow(project, seenWorkflow(project.workflow)), firstCode)
  const admission = admitWorkflowImport(asProject(file))
  assert.deepEqual(admission, { ok: false, error: 'workflow-reviewer-not-independent' })
}

async function assertSavedHeld(file, code, check) {
  assertHeld(file, code)
  const h = await openTheater()
  try {
    const imported = await importFile(h, `${code}.orchestration.json`, file)
    assert.equal(imported.ok, true, JSON.stringify({ ok: imported.ok, error: imported.error }))
    assert.notEqual(imported.error, code)
    assert.equal(imported.project.workflow.status, 'idle')
    assert.notEqual(imported.project.workflow.status, 'paused')
    assert.equal(imported.project.execution.status, 'idle')
    assert.equal(imported.project.execution.capabilityId, undefined)
    assert.equal(reviewLoopCapabilityMatch(imported.project), false)

    const saved = await waitUntilIdle(h.theater, h.session.id)
    assert.equal(saved.scheduler.status, 'idle', JSON.stringify(saved.scheduler))
    assert.equal(saved.project.id, imported.project.id)
    assert.equal(saved.projects.some((project) => project.id === imported.project.id && project.title === file.title), true)
    assert.equal(saved.project.workflow.status, 'idle')
    assert.notEqual(saved.project.workflow.status, 'paused')
    assert.equal(saved.project.execution.status, 'idle')
    assert.equal(saved.project.execution.capabilityId, undefined)
    assert.equal(reviewLoopCapabilityMatch(saved.project), false)
    assert.equal((saved.project.events || []).some((event) => event.kind === 'workflow.configured'), false)
    const edge = saved.project.edges.find((item) => item.from === 'worker' && item.to === 'scene')
    assert.equal(edge.role, 'target')
    const ready = autoReadyIds(saved.project)
    assert.equal(ready.includes('worker'), true, JSON.stringify(ready))
    assert.equal(ready.includes('scene'), false, JSON.stringify(ready))
    assert.equal(saved.project.nodes.some((node) => node.status === 'generating' || node.videoRequestId), false)
    assert.deepEqual(h.calls, [])
    check?.(saved)
  } finally {
    await h.close()
  }
}

async function assertFileRejected(file) {
  const h = await openTheater()
  try {
    const imported = await importFile(h, 'shared-reviewer.orchestration.json', file)
    assert.equal(imported.ok, false, JSON.stringify({ ok: imported.ok, error: imported.error, title: imported.project?.title }))
    assert.equal(imported.error, 'workflow-reviewer-not-independent')
    const saved = await h.theater.state(h.session.id)
    assert.equal(saved.projects.some((project) => project.title === file.title), false)
    assert.equal(saved.project?.workflow?.status === 'paused', false)
    assert.deepEqual(h.calls, [])
  } finally {
    await h.close()
  }
}

test('an overlapping review loop imports without preparing or pausing', async () => {
  const file = orchestration('输出重叠', { reviewIds: ['review', 'record'] })
  await assertSavedHeld(file, 'workflow-overlapping-output', (saved) => {
    assert.equal(saved.project.workflow.executionId, '')
  })
})

test('a review loop past its stored round limit imports without preparing or pausing', async () => {
  const file = orchestration('轮次已超过上限', { roundLimit: true })
  await assertSavedHeld(file, 'workflow-round-limit', (saved) => {
    assert.equal(saved.project.workflow.executionId, 'stored-round')
    assert.equal(saved.project.workflow.round, 2)
    assert.equal(saved.project.workflow.maxRounds, 1)
  })
})

test('an unexpanded split review loop imports without preparing or pausing', async () => {
  const file = orchestration('拆分尚未展开', { split: true })
  await assertSavedHeld(file, 'workflow-split-template-expand-first', (saved) => {
    assert.equal(saved.project.nodes.find((node) => node.id === 'worker').dispatch, 'split')
    assert.equal(saved.project.edges.filter((edge) => edge.role === 'target' && edge.from === 'worker').length, 2)
    assert.equal(saved.project.workflow.executionId, '')
  })
})

test('a shared reviewer still fails import', async () => {
  const file = orchestration('评审不独立', { notes: true, reviewIds: ['review', 'notes'] })
  assertBlocked(file, 'workflow-reviewer-not-independent')
  await assertFileRejected(file)
})

test('a shared reviewer still fails import when the loop also overlaps', async () => {
  const file = orchestration('重叠且不独立', { notes: true, reviewIds: ['review', 'notes', 'record'] })
  assertBlocked(file, 'workflow-overlapping-output')
  const separated = orchestration('重叠且不独立', { notes: true, notesFrom: 'reviewer2', secondReviewer: true, reviewIds: ['review', 'notes', 'record'] })
  assertHeld(separated, 'workflow-overlapping-output')
  await assertFileRejected(file)
})

test('a shared reviewer still fails import when the stored round is past the limit', async () => {
  const file = orchestration('超限且不独立', { notes: true, roundLimit: true, reviewIds: ['review', 'notes'] })
  assertBlocked(file, 'workflow-round-limit')
  const separated = orchestration('超限且不独立', { notes: true, notesFrom: 'reviewer2', secondReviewer: true, roundLimit: true, reviewIds: ['review', 'notes'] })
  assertHeld(separated, 'workflow-round-limit')
  await assertFileRejected(file)
})

test('a shared reviewer still fails import when the worker split is unexpanded', async () => {
  const file = orchestration('拆分且不独立', { notes: true, split: true, reviewIds: ['review', 'notes'] })
  assertBlocked(file, 'workflow-reviewer-not-independent')
  assert.equal(file.nodes.find((node) => node.id === 'worker').dispatch, 'split')
  assert.equal(file.edges.filter((edge) => edge.role === 'target' && edge.from === 'worker').length, 2)
  const separated = orchestration('拆分且不独立', { notes: true, notesFrom: 'reviewer2', secondReviewer: true, split: true, reviewIds: ['review', 'notes'] })
  assertHeld(separated, 'workflow-split-template-expand-first')
  await assertFileRejected(file)
})

test('a review loop that passes validation still prepares', async () => {
  const file = orchestration('合格评审环')
  const project = asProject(file)
  assert.equal(validateWorkflow(project, seenWorkflow(project.workflow)), '')
  const admission = admitWorkflowImport(asProject(file))
  assert.deepEqual(admission, { ok: true, prepare: true })
  assert.equal(reviewLoopCapabilityMatch(asProject(file)), true)

  const h = await openTheater()
  try {
    const imported = await importFile(h, 'valid-loop.orchestration.json', file)
    assert.equal(imported.ok, true, JSON.stringify({ ok: imported.ok, error: imported.error }))
    assert.equal(imported.project.workflow.enabled, true)
    assert.equal(imported.project.workflow.status, 'running')
    assert.notEqual(imported.project.workflow.status, 'paused')
    assert.match(imported.project.workflow.executionId, /\S/)
    assert.equal(imported.project.execution.capabilityId, 'review-loop')
    assert.equal((imported.project.events || []).some((event) => event.kind === 'workflow.configured'), true)
    assert.equal(reviewLoopCapabilityMatch(imported.project), true)

    const saved = await waitUntilIdle(h.theater, h.session.id)
    assert.equal(saved.scheduler.status, 'idle', JSON.stringify(saved.scheduler))
    assert.equal(saved.project.id, imported.project.id)
    assert.equal(saved.project.workflow.status, 'running')
    assert.notEqual(saved.project.workflow.status, 'paused')
    assert.equal(saved.project.execution.capabilityId, 'review-loop')
    assert.equal(reviewLoopCapabilityMatch(saved.project), true)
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

test('a review loop with a role gap still saves without preparing', async () => {
  const file = {
    ...orchestration('记录不是记录节点', { recordType: 'note-card' }),
    nodeTypes: [{ id: 'note-card', group: 'text', title: '备注卡' }],
  }
  assertHeld(file, 'workflow-record-required')
  const h = await openTheater()
  try {
    const imported = await importFile(h, 'role-gap.orchestration.json', file)
    assert.equal(imported.ok, true, JSON.stringify({ ok: imported.ok, error: imported.error }))
    assert.notEqual(imported.error, 'workflow-record-required')
    assert.equal(imported.project.workflow.executionId, '')
    assert.equal(imported.project.workflow.status, 'idle')
    assert.notEqual(imported.project.workflow.status, 'paused')
    assert.equal(imported.project.execution.capabilityId, undefined)
    assert.equal(imported.project.nodes.find((node) => node.id === 'record').type, 'note-card')
    assert.equal(reviewLoopCapabilityMatch(imported.project), false)

    const saved = await waitUntilIdle(h.theater, h.session.id)
    assert.equal(saved.scheduler.status, 'idle', JSON.stringify(saved.scheduler))
    assert.equal(saved.project.id, imported.project.id)
    assert.equal(saved.projects.some((project) => project.id === imported.project.id && project.title === file.title), true)
    assert.equal(saved.project.workflow.executionId, '')
    assert.equal(saved.project.workflow.status, 'idle')
    assert.notEqual(saved.project.workflow.status, 'paused')
    assert.equal(saved.project.execution.capabilityId, undefined)
    assert.equal((saved.project.events || []).some((event) => event.kind === 'workflow.configured'), false)
    assert.equal(reviewLoopCapabilityMatch(saved.project), false)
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
