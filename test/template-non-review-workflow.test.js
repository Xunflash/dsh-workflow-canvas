import assert from 'node:assert/strict'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds, blankProject, normalizeProject } from '../src/logic.js'
import { createSerialQueue } from '../src/runtime/serial-queue.js'
import { createTemplateController } from '../src/workflow/templates.js'

function harness() {
  const data = { activeProjectId: '', projects: {} }
  const extensions = createExtensions()
  const scheduled = []
  const options = {
    extensions,
    enqueue: createSerialQueue(),
    canvasFor: () => ({
      cwd: '/isolated/test',
      snapshot: async () => data,
      async update(apply) { await apply(data); return data },
    }),
    schedule: (sessionId, projectId) => { scheduled.push({ sessionId, projectId }) },
    authorize: (sessionId) => sessionId !== 'child',
    makeProject: blankProject,
    normalizeProject,
    stateBody: async (snapshot) => ({ ok: true, project: snapshot.projects[snapshot.activeProjectId] }),
  }
  return { ...options, data, scheduled, templates: createTemplateController(options) }
}

test('an enabled template with empty member lists is saved', async () => {
  const h = harness()
  h.extensions.registerWorkflowTemplate({ id: 'plain-enabled', title: 'Plain enabled' }, () => ({
    nodes: [{ id: 'note', type: 'record', body: 'Source text' }],
    edges: [],
    workflow: { enabled: true, workerIds: [], reviewIds: [], recordId: '' },
  }))
  const result = await h.templates.instantiateTemplate('plain-enabled', {}, 'lead')
  assert.equal(result.ok, true)
  assert.equal(result.project.evolution, undefined)
  assert.equal(result.project.workflow.enabled, true)
  assert.deepEqual(result.project.workflow.workerIds, [])
  assert.deepEqual(result.project.workflow.reviewIds, [])
  assert.equal(result.project.workflow.recordId, '')
  assert.equal(result.project.workflow.executionId, '')
  assert.equal(result.project.workflow.status, 'idle')
  assert.equal(h.data.activeProjectId, result.project.id)
  assert.equal(h.data.projects[result.project.id], result.project)
  assert.equal(h.data.projects[result.project.id].nodes.some((node) => node.id === 'note' && node.body === 'Source text'), true)
  assert.deepEqual(h.scheduled, [{ sessionId: 'lead', projectId: result.project.id }])
})

test('a review-loop template that uses a writer as reviewer is saved and selected by its edges', async () => {
  const h = harness()
  h.extensions.registerWorkflowTemplate({ id: 'writer-reviewer', title: 'Writer reviewer' }, () => ({
    nodes: [
      { id: 'implement', type: 'agent', role: 'developer', body: 'Build the change' },
      { id: 'result', type: 'record', body: 'Implemented' },
      { id: 'reviewer', type: 'agent', role: 'writer', body: 'Review the change' },
      { id: 'review', type: 'record', body: 'pass' },
      { id: 'recorder', type: 'agent', role: 'writer', body: 'Record the round' },
      { id: 'record', type: 'record', body: 'Evidence' },
    ],
    edges: [
      { from: 'implement', to: 'result', role: 'target' },
      { from: 'reviewer', to: 'review', role: 'target' },
      { from: 'recorder', to: 'record', role: 'target' },
    ],
    workflow: { enabled: true, workerIds: ['implement'], reviewIds: ['review'], recordId: 'record' },
  }))
  const result = await h.templates.instantiateTemplate('writer-reviewer', {}, 'lead')
  assert.equal(result.ok, true, JSON.stringify({ ok: result.ok, error: result.error }))
  assert.notEqual(result.error, 'workflow-readonly-reviewer-required')
  assert.equal(result.project.evolution, undefined)
  assert.equal(result.project.workflow.enabled, true)
  assert.deepEqual(result.project.workflow.workerIds, ['implement'])
  assert.deepEqual(result.project.workflow.reviewIds, ['review'])
  assert.equal(result.project.workflow.recordId, 'record')
  assert.notEqual(result.project.workflow.status, 'paused')
  assert.equal(h.data.activeProjectId, result.project.id)
  assert.equal(h.data.projects[result.project.id], result.project)
  const edge = result.project.edges.find((item) => item.from === 'reviewer' && item.to === 'review')
  assert.equal(edge.role, 'target')
  const ready = autoReadyIds(result.project)
  assert.equal(ready.includes('reviewer'), true, JSON.stringify(ready))
  assert.equal(ready.includes('implement'), true, JSON.stringify(ready))
  assert.equal(ready.includes('review'), false, JSON.stringify(ready))
  assert.equal(ready.includes('result'), false, JSON.stringify(ready))
  assert.deepEqual(h.scheduled, [{ sessionId: 'lead', projectId: result.project.id }])
})
