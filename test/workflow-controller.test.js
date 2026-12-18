import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeProject } from '../src/logic.js'
import { createSerialQueue } from '../src/runtime/serial-queue.js'
import { createWorkflowController, prepareWorkflow } from '../src/workflow/controller.js'
import { advanceWorkflow } from '../src/workflow/model.js'

function fixture() {
  const project = normalizeProject({ id: 'development', nodes: [
    { id: 'worker', type: 'agent' },
    { id: 'result', type: 'record', body: 'Previous result', status: 'done' },
    { id: 'reviewer', type: 'agent', role: 'reviewer' },
    { id: 'review', type: 'record' },
    { id: 'recorder', type: 'agent' },
    { id: 'record', type: 'record' },
  ], edges: [
    { from: 'worker', to: 'result', role: 'target' },
    { from: 'reviewer', to: 'review', role: 'target' },
    { from: 'recorder', to: 'record', role: 'target' },
  ] })
  const workflow = { enabled: true, workerIds: ['worker'], reviewIds: ['review'], recordId: 'record', requireAcceptance: false }
  return { project, workflow }
}

test('a new workflow honors an explicit pause while initializing its execution and outputs', () => {
  const { project, workflow } = fixture()
  const prepared = prepareWorkflow(project, { ...workflow, status: 'paused' })
  assert.equal(prepared.ok, true)
  assert.equal(prepared.workflow.status, 'paused')
  assert.equal(project.workflow.status, 'paused')
  assert.ok(project.workflow.executionId)
  assert.equal(project.workflow.round, 1)
  const output = project.nodes.find((node) => node.id === 'result')
  assert.equal(output.status, 'idle')
  assert.equal(output.body, '')
  assert.deepEqual(advanceWorkflow(project), { changed: false })

  const executionId = project.workflow.executionId
  output.body = 'Preserve work across resume'
  assert.equal(prepareWorkflow(project, { status: 'running' }).ok, true)
  assert.equal(project.workflow.status, 'running')
  assert.equal(project.workflow.executionId, executionId)
  assert.equal(output.body, 'Preserve work across resume')
})

test('new workflows still default to running unless explicitly paused', () => {
  for (const status of [undefined, 'running']) {
    const { project, workflow } = fixture()
    const prepared = prepareWorkflow(project, { ...workflow, ...(status ? { status } : {}) })
    assert.equal(prepared.ok, true)
    assert.equal(project.workflow.status, 'running')
  }
})

test('the controller persists and reports a paused first configuration before scheduling', async () => {
  const { project, workflow } = fixture()
  const data = { activeProjectId: project.id, projects: { [project.id]: project } }
  const scheduled = []
  let updates = 0
  const controller = createWorkflowController({
    enqueue: createSerialQueue(),
    canvasFor: () => ({
      snapshot: async () => data,
      async update(apply) { await apply(data); updates += 1 },
    }),
    schedule(sessionId, projectId) { scheduled.push({ sessionId, projectId, status: project.workflow.status, updates }) },
  })
  const configured = await controller.configureWorkflow(project.id, { ...workflow, status: 'paused' }, 'session-main')
  assert.equal(configured.ok, true)
  assert.equal(configured.workflow.status, 'paused')
  assert.deepEqual(scheduled, [{ sessionId: 'session-main', projectId: project.id, status: 'paused', updates: 1 }])
  assert.equal((await controller.workflowStatus(project.id, 'session-main')).workflow.status, 'paused')
})
