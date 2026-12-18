import assert from 'node:assert/strict'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { blankProject, normalizeProject } from '../src/logic.js'
import { createSerialQueue } from '../src/runtime/serial-queue.js'
import { createWorkflowRuntime } from '../src/workflow/runtime.js'
import { createTemplateController } from '../src/workflow/templates.js'

function harness(extra = {}) {
  const data = { activeProjectId: '', projects: {} }
  const extensions = createExtensions()
  const scheduled = []
  const options = { extensions, enqueue: createSerialQueue(),
    canvasFor: () => ({ cwd: '/isolated/test', snapshot: async () => data, async update(apply) { await apply(data); return data } }),
    schedule: (sessionId, projectId) => { extra.onSchedule?.(sessionId, projectId); scheduled.push({ sessionId, projectId }) }, authorize: (sessionId) => sessionId !== 'child',
    runtimeStatus: () => ({}), makeProject: blankProject, normalizeProject,
    stateBody: async (data) => ({ ok: true, project: data.projects[data.activeProjectId] }),
  }
  return { ...options, data, scheduled, templates: createTemplateController(options), runtime: createWorkflowRuntime(options) }
}

test('retry policies distinguish an unlimited override from inherited and explicit capability limits', () => {
  const h = harness()
  h.extensions.registerWorkflowCapability({ id: 'retry-policy' }, {
    status: () => ({ status: 'running', controls: [] }), control: () => ({ ok: true }),
    policy: (project) => project.capabilityState,
  })
  const project = normalizeProject({ workflowBinding: { capabilityId: 'retry-policy' } })
  for (const [rules, fallback, expected] of [[{}, 3, 3], [{ retryLimit: null }, 0, null], [{ retryLimit: 1 }, null, 1]]) {
    project.capabilityState = rules
    assert.equal(h.runtime.retryLimit(project, fallback), expected)
    assert.equal(Object.hasOwn(h.runtime.publicStatus(project), 'retryLimit'), Object.hasOwn(rules, 'retryLimit'))
    if (Object.hasOwn(rules, 'retryLimit')) assert.equal(h.runtime.publicStatus(project).retryLimit, expected)
  }
})

test('plain templates need no skill-evolution state and never overwrite an existing project identity', async () => {
  const h = harness()
  h.data.projects.existing = { id: 'existing', title: 'User project', nodes: [] }
  h.extensions.registerWorkflowTemplate({ id: 'plain-test', title: 'Summarization' }, () => ({ id: 'existing', nodes: [{ id: 'input', type: 'record', body: 'Source text' }], edges: [] }))
  const result = await h.templates.instantiateTemplate('plain-test', {}, 'lead')
  assert.equal(result.ok, true)
  assert.notEqual(result.project.id, 'existing')
  assert.equal(result.project.executionSessionId, 'lead')
  assert.equal(result.project.evolution, undefined)
  assert.equal(h.data.projects.existing.title, 'User project')
  assert.equal(result.project.templateDraft, false)
  assert.equal(result.project.autoRun, true)
  assert.notEqual(result.project.workflow.status, 'paused')
  assert.equal(h.runtime.allowed(result.project), true)
  assert.deepEqual(h.scheduled, [{ sessionId: 'lead', projectId: result.project.id }])
})

test('capability teardown fails closed but preserves its graph, settings and state', async () => {
  const h = harness()
  const off = h.extensions.registerWorkflowCapability({ id: 'optional-method', title: 'Optional method' }, {
    status: () => ({ status: 'running', controls: [] }), control: async () => ({ ok: true }),
  })
  h.extensions.registerWorkflowTemplate({ id: 'optional-template', capabilityId: 'optional-method' }, () => ({
    nodes: [{ id: 'worker', type: 'agent', body: 'Only the designated task.' }], edges: [], capabilityState: { phase: 'collecting' },
  }))
  const { project } = await h.templates.instantiateTemplate('optional-template', {}, 'lead')
  off()
  assert.equal(h.runtime.allowed(project), false)
  assert.equal(h.runtime.publicStatus(project).status, 'blocked')
  assert.equal(project.nodes.find((node) => node.id === 'worker').body, 'Only the designated task.')
  assert.equal(project.capabilityState.phase, 'collecting')
  assert.equal((await h.runtime.api.workflowControl(project.id, 'start', { confirmed: true }, 'lead')).error, 'workflow-capability-unavailable')
  assert.equal((await h.templates.instantiateTemplate('optional-template', {}, 'lead')).error, 'workflow-capability-unavailable')
})

test('declared custom controls enforce server-side confirmation and cannot run concurrently', async () => {
  const h = harness()
  let release
  let count = 0
  h.extensions.registerWorkflowCapability({ id: 'batch-method', title: 'Batch method' }, {
    status: () => ({ status: 'ready', controls: [{ action: 'approve-batch', confirmation: { message: 'Confirm the batch.' } }] }),
    control: async () => { count += 1; await new Promise((resolve) => { release = resolve }); return { ok: true } },
  })
  const project = normalizeProject({ ...blankProject('Batch'), workflowBinding: { capabilityId: 'batch-method' } })
  h.data.projects[project.id] = project
  assert.equal((await h.runtime.api.workflowControl(project.id, 'approve-batch', {}, 'lead')).error, 'workflow-confirmation-required')
  assert.equal((await h.runtime.api.workflowControl(project.id, 'unregistered-operation', { confirmed: true }, 'lead')).error, 'workflow-action-unsupported')
  const pending = h.runtime.api.workflowControl(project.id, 'approve-batch', { confirmed: true }, 'lead')
  for (let i = 0; i < 10 && !release; i += 1) await new Promise((resolve) => setImmediate(resolve))
  assert.equal((await h.runtime.api.workflowControl(project.id, 'approve-batch', { confirmed: true }, 'lead')).error, 'workflow-control-busy')
  release()
  assert.equal((await pending).ok, true)
  assert.equal(count, 1)
  assert.equal((await h.runtime.api.workflowControl(project.id, 'approve-batch', { confirmed: true }, 'child')).error, 'canvas-lead-required')
})

test('custom control inputs reach their capability and unavailable actions return the current alternatives', async () => {
  const h = harness()
  const descriptor = { action: 'extend-time', inputSchema: { type: 'object', required: ['additionalMinutes'] }, confirmation: { message: 'Confirm additional runtime.' } }
  const inputs = []
  h.extensions.registerWorkflowCapability({ id: 'timed-method' }, {
    status: () => ({ status: 'blocked', reason: 'Runtime exhausted.', controls: [descriptor] }),
    async control(_id, _action, options, sessionId) { inputs.push({ options, sessionId }); return { ok: true } },
  })
  const project = normalizeProject({ ...blankProject('Timed experiment'), workflowBinding: { capabilityId: 'timed-method' } })
  h.data.projects[project.id] = project
  const unavailable = await h.runtime.api.workflowControl(project.id, 'resume', {}, 'lead')
  assert.equal(unavailable.error, 'workflow-action-unsupported')
  assert.deepEqual(unavailable.execution.controls, [descriptor])
  const options = { confirmed: true, input: { additionalMinutes: 120 } }
  assert.equal((await h.runtime.api.workflowControl(project.id, 'extend-time', options, 'lead')).ok, true)
  assert.deepEqual(inputs, [{ options, sessionId: 'lead' }])
})

test('a capability template is armed when saved, and a failed start does not submit work', async () => {
  for (const throws of [false, true]) {
    const h = harness()
    let controls = 0
    h.extensions.registerWorkflowCapability({ id: 'failure-method' }, {
      status: () => ({ status: 'ready', controls: [{ action: 'start', confirmation: {} }] }),
      async control() {
        controls += 1
        if (throws) throw new Error('model-unavailable')
        return { ok: false, error: 'model-unavailable' }
      },
    })
    h.extensions.registerWorkflowTemplate({ id: 'failure-template', capabilityId: 'failure-method' }, () => ({
      nodes: [{ id: 'shot', type: 'record', prompt: 'do not submit' }],
      edges: [],
      capabilityState: { id: 'failure-method', status: 'ready' },
    }))
    const { project } = await h.templates.instantiateTemplate('failure-template', {}, 'lead')
    assert.equal(project.templateDraft, false)
    assert.equal(project.autoRun, true)
    assert.notEqual(project.workflow.status, 'paused')
    assert.equal(project.capabilityState.status, 'ready')
    assert.equal(project.nodes.some((node) => node.status === 'generating'), false)
    assert.equal(controls, 0)
    assert.deepEqual(h.scheduled, [{ sessionId: 'lead', projectId: project.id }])
    assert.equal((await h.runtime.api.workflowControl(project.id, 'start', { confirmed: true }, 'lead')).ok, false)
    assert.equal(project.capabilityState.status, 'ready')
    assert.equal(project.nodes.some((node) => node.status === 'generating'), false)
    assert.deepEqual(h.scheduled, [{ sessionId: 'lead', projectId: project.id }])
  }
})

test('beforeSchedule runs after the save and only then schedule runs once', async () => {
  const order = []
  const h = harness({ onSchedule: () => order.push('schedule') })
  h.extensions.registerWorkflowTemplate({ id: 'hook-template', title: 'Hook' }, () => ({
    nodes: [{ id: 'writer', type: 'agent', body: 'Write the scene.' }], edges: [],
  }))
  const result = await h.templates.instantiateTemplate('hook-template', {}, 'lead', async (saved) => {
    order.push('hook')
    assert.equal(h.scheduled.length, 0)
    assert.equal(saved.ok, true)
    assert.equal(h.data.projects[saved.project.id].templateDraft, false)
    return { ok: true }
  })
  assert.equal(result.ok, true)
  assert.equal(result.project.templateDraft, false)
  assert.deepEqual(order, ['hook', 'schedule'])
  assert.deepEqual(h.scheduled, [{ sessionId: 'lead', projectId: result.project.id }])
})

test('a failed beforeSchedule is returned and schedule is not called', async () => {
  const order = []
  const h = harness({ onSchedule: () => order.push('schedule') })
  h.extensions.registerWorkflowTemplate({ id: 'hook-fail', title: 'Hook fail' }, () => ({
    nodes: [{ id: 'writer', type: 'agent', body: 'Write the scene.' }], edges: [],
  }))
  const result = await h.templates.instantiateTemplate('hook-fail', {}, 'lead', async (saved) => {
    order.push('hook')
    assert.equal(h.data.projects[saved.project.id].id, saved.project.id)
    return { ok: false, error: 'skill-assignment-failed' }
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, 'skill-assignment-failed')
  assert.equal(result.project, undefined)
  assert.deepEqual(order, ['hook'])
  assert.deepEqual(h.scheduled, [])
})
