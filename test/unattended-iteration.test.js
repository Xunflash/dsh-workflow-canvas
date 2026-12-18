import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const execFileAsync = promisify(execFile)

function reviewLoop() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '只有文本的评审环',
    nodes: [
      { id: 'worker', type: 'agent', role: 'writer', title: '写手', body: '写出可核对的正文。', context: { includeSkills: false } },
      { id: 'result', type: 'record', title: '结果' },
      { id: 'reviewer', type: 'agent', role: 'reviewer', title: '评审', context: { includeSkills: false } },
      { id: 'review', type: 'record', title: '评审' },
      { id: 'recorder', type: 'agent', role: 'writer', title: '记录员', context: { includeSkills: false } },
      { id: 'record', type: 'record', title: '记录' },
    ],
    edges: [
      { id: 'worker-result', from: 'worker', to: 'result', role: 'target' },
      { id: 'result-reviewer', from: 'result', to: 'reviewer', role: 'source' },
      { id: 'reviewer-review', from: 'reviewer', to: 'review', role: 'target' },
      { id: 'review-recorder', from: 'review', to: 'recorder', role: 'source' },
      { id: 'recorder-record', from: 'recorder', to: 'record', role: 'target' },
    ],
    workflow: {
      enabled: true,
      workerIds: ['worker'],
      reviewIds: ['review'],
      recordId: 'record',
      maxRounds: 4,
      requireAcceptance: false,
    },
  }
}

function mockAgents({ perform } = {}) {
  const children = []
  const parent = {
    id: 'lead-session',
    status: 'idle',
    session: { id: 'lead-session', header: { id: 'lead-session', createdAt: 100 }, append() {} },
  }
  const registry = {
    get(id) { return id === parent.id ? parent : children.find((child) => child.id === id) },
    async create(options) {
      const events = []
      const tools = new Map()
      const child = {
        id: options.sessionId,
        status: 'idle',
        session: {
          id: options.sessionId,
          header: { id: options.sessionId, createdAt: 1, ...options.meta },
          append(type, data) { events.push({ type, data }) },
          snapshotEvents: () => events,
        },
        ctx: {
          systemPrompt: { section() {} },
          get: () => ({ register(def) { tools.set(def.name, def) }, guard() {}, restrict() {} }),
        },
        followup() {
          this.status = 'running'
          queueMicrotask(async () => {
            if (perform) await perform({ tools, events, child })
            events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
            this.status = 'idle'
          })
        },
      }
      options.setup(child.ctx, child)
      children.push(child)
      return { agent: child, dispose: async () => {} }
    },
  }
  return { registry, children, parent }
}

async function harness(root, { perform } = {}) {
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const agents = mockAgents({ perform })
  agents.parent.session.header.cwd = root
  agents.parent.session.header.agentPreset = 'theater'
  const outsider = {
    id: 'child-session',
    session: { id: 'child-session', header: { cwd: root, parentSession: agents.parent.id, agentPreset: 'theater' } },
  }
  const get = agents.registry.get.bind(agents.registry)
  agents.registry.get = (id) => id === outsider.id ? outsider : get(id)
  const ctx = { agents: agents.registry, get: (name) => name === 'agents' ? agents.registry : undefined }
  const store = createStore({})
  await store.snapshot()
  const theater = createTheater(ctx, store, createExtensions())
  const controlCalls = []
  const workflowControl = theater.workflowControl.bind(theater)
  theater.workflowControl = async (...args) => {
    controlCalls.push(args)
    return workflowControl(...args)
  }
  return {
    theater, agents, outsider, controlCalls,
    async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
    },
  }
}

async function waitFor(read, timeout = 30000) {
  const start = Date.now()
  let last = null
  while (Date.now() - start < timeout) {
    last = await read()
    if (last?.done) return last
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return last
}

test('manual import of a text review loop revises once, then completes on round 2 without start or video', { timeout: 40000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-unattended-'))
  let reviews = 0
  const h = await harness(root, { perform: async ({ tools }) => {
    if (tools.has('git_read')) {
      assert.equal((await tools.get('git_read').execute({ command: 'status' })).ok, true)
      reviews += 1
      const body = reviews === 1 ? 'revise\n缺一处可核对事实' : 'pass\n已核对'
      assert.equal((await tools.get('edit_node').execute({ body })).ok, true)
      return
    }
    assert.equal((await tools.get('edit_node').execute({ body: '已写好的非空正文' })).ok, true)
  } })
  try {
    await execFileAsync('/usr/bin/git', ['init', '-q', root])
    await h.theater.updateSettings({ runMode: 'manual' }, h.agents.parent.id)
    const imported = await h.theater.importOrchestration(reviewLoop(), '', h.agents.parent.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.templateDraft, false)
    assert.equal(imported.project.autoRun, true)
    assert.equal(imported.project.workflow.status, 'running')
    const immediate = await h.theater.workflowStatus(imported.project.id, h.agents.parent.id)
    assert.notEqual(immediate.execution.status, 'draft')
    assert.equal(immediate.execution.controls.some((control) => control.action === 'start'), false)
    assert.equal(h.controlCalls.length, 0)
    const finished = await waitFor(async () => {
      const status = await h.theater.workflowStatus(imported.project.id, h.agents.parent.id)
      const state = await h.theater.state(h.agents.parent.id)
      const done = status.workflow?.status === 'complete' && status.workflow?.round === 2 && state.scheduler.status === 'idle'
      return { done, status, state }
    })
    assert.equal(finished?.status?.workflow?.status, 'complete', JSON.stringify({
      workflow: finished?.status?.workflow,
      diagnostics: finished?.status?.diagnostics,
      scheduler: finished?.state?.scheduler,
    }))
    assert.equal(finished.status.workflow.round, 2)
    const reviseAt = finished.status.events.findIndex((event) => event.kind === 'workflow.revise')
    const completeAt = finished.status.events.findIndex((event) => event.kind === 'workflow.complete')
    assert.ok(reviseAt >= 0, JSON.stringify(finished.status.events))
    assert.ok(completeAt > reviseAt, JSON.stringify(finished.status.events))
    const project = finished.state.project
    for (const id of ['worker', 'reviewer', 'recorder']) {
      const node = project.nodes.find((item) => item.id === id)
      assert.ok(node.runs?.length, `${id} has no runs`)
      assert.ok(node.runs.every((run) => run.sessionId), `${id} run missing sessionId`)
    }
    assert.equal(project.nodes.some((node) => node.type === 'video' || node.videoRequestId), false)
    assert.equal(finished.status.diagnostics.some((item) => item.kind === 'scheduler'), false)
    assert.equal(finished.state.scheduler.status, 'idle')
    assert.equal(finished.state.scheduler.error, '')
    assert.equal(h.controlCalls.length, 0)
    assert.equal(reviews, 2)
  } finally {
    await h.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('repeated revision runs unattended until the round limit is exhausted', { timeout: 60000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-unattended-exhaust-'))
  let reviews = 0
  const h = await harness(root, { perform: async ({ tools }) => {
    if (tools.has('git_read')) {
      assert.equal((await tools.get('git_read').execute({ command: 'status' })).ok, true)
      reviews += 1
      assert.equal((await tools.get('edit_node').execute({ body: 'revise\n仍缺可核对事实' })).ok, true)
      return
    }
    assert.equal((await tools.get('edit_node').execute({ body: '已写好的非空正文' })).ok, true)
  } })
  try {
    await execFileAsync('/usr/bin/git', ['init', '-q', root])
    await h.theater.updateSettings({ runMode: 'manual' }, h.agents.parent.id)
    const graph = reviewLoop()
    graph.workflow.maxRounds = 2
    const imported = await h.theater.importOrchestration(graph, '', h.agents.parent.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const finished = await waitFor(async () => {
      const status = await h.theater.workflowStatus(imported.project.id, h.agents.parent.id)
      const state = await h.theater.state(h.agents.parent.id)
      const done = status.workflow?.status === 'exhausted' && state.scheduler.status === 'idle'
      return { done, status, state }
    })
    assert.equal(finished?.status?.workflow?.status, 'exhausted', JSON.stringify({
      workflow: finished?.status?.workflow,
      diagnostics: finished?.status?.diagnostics,
      scheduler: finished?.state?.scheduler,
      nodes: finished?.state?.project?.nodes?.map((node) => ({ id: node.id, status: node.status, error: node.error })),
    }))
    assert.equal(finished.status.workflow.round, 2)
    assert.ok(finished.status.events.some((event) => event.kind === 'workflow.revise'))
    assert.ok(finished.status.events.some((event) => event.kind === 'workflow.exhausted'))
    assert.equal(finished.state.project.nodes.some((node) => node.type === 'video' || node.videoRequestId), false)
    assert.equal(h.controlCalls.length, 0)
    assert.equal(reviews, 2)
  } finally {
    await h.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('a generic writer graph retries an empty approval and repeats without reviews, records, git or start', { timeout: 40000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-generic-writer-'))
  let writes = 0
  let firstChild = ''
  const h = await harness(root, { perform: async ({ tools, child }) => {
    assert.equal(tools.has('git_read'), false)
    writes += 1
    firstChild ||= child.id
    const result = await tools.get('edit_node').execute(child.id === firstChild ? { verdict: 'pass' } : { body: `Round output ${child.ctx.__aitBox.target.project.workflow.round}` })
    assert.equal(result.ok, child.id !== firstChild)
    if (child.id === firstChild) assert.equal(result.error, 'empty-output')
  } })
  try {
    await h.theater.setControls({ autoRetry: 0 }, h.agents.parent.id)
    await h.theater.updateSettings({ runMode: 'manual', skillMode: 'preset', skillAssignments: {} }, h.agents.parent.id)
    const imported = await h.theater.importOrchestration({
      kind: 'theater-orchestration', version: 1,
      nodes: [
        { id: 'writer', type: 'agent', role: 'writer', body: 'Write the requested result.', context: { includeSkills: false } },
        { id: 'result', type: 'record' },
      ],
      edges: [{ from: 'writer', to: 'result', role: 'target' }],
      workflow: { enabled: true, mode: 'loop', maxRounds: 3 },
    }, '', h.agents.parent.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const finished = await waitFor(async () => {
      const status = await h.theater.workflowStatus(imported.project.id, h.agents.parent.id)
      return { done: status.workflow.status === 'complete', status }
    })
    assert.equal(finished?.done, true, JSON.stringify(finished))
    assert.equal(finished.status.workflow.round, 3)
    assert.equal(writes, 5)
    assert.equal(h.controlCalls.length, 0)
    const state = await h.theater.state(h.agents.parent.id)
    const writer = state.project.nodes.find((node) => node.id === 'writer')
    assert.equal(writer.body, 'Write the requested result.')
    assert.deepEqual(writer.runs.map((run) => run.round), [1, 1, 2, 3])
    assert.equal(writer.runs[0].error, 'empty-output')
    assert.ok(writer.runs.slice(1).every((run) => run.status === 'done' && run.workflowId === finished.status.workflow.executionId))
    assert.ok(finished.status.diagnostics.some((diagnostic) => diagnostic.message === 'empty-output' && diagnostic.status === 'resolved'))
    assert.equal(state.project.nodes.find((node) => node.id === 'result').body, 'Round output 3')
  } finally {
    await h.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('a paused import stays idle and a child session cannot import', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-unattended-paused-'))
  const h = await harness(root, { perform: async ({ tools }) => {
    await tools.get('edit_node').execute({ body: '不应启动' })
  } })
  try {
    await h.theater.updateSettings({ runMode: 'manual' }, h.agents.parent.id)
    await h.theater.setControls({ paused: true }, h.agents.parent.id)
    assert.equal((await h.theater.importOrchestration(reviewLoop(), '', h.outsider.id)).error, 'canvas-lead-required')
    const imported = await h.theater.importOrchestration(reviewLoop(), '', h.agents.parent.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const settled = await waitFor(async () => {
      const state = await h.theater.state(h.agents.parent.id)
      return state.scheduler.status === 'idle' ? { done: true, state } : { done: false, state }
    }, 5000)
    assert.equal(settled?.state?.scheduler?.status, 'idle', JSON.stringify(settled?.state?.scheduler))
    assert.equal(settled.state.project.nodes.find((node) => node.id === 'worker').status, 'idle')
    assert.equal(h.agents.children.length, 0)
  } finally {
    await h.close()
    await rm(root, { recursive: true, force: true })
  }
})
