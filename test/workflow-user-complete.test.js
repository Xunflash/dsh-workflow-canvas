import assert from 'node:assert/strict'
import test from 'node:test'
import { advanceWorkflow, cleanWorkflow } from '../src/workflow/model.js'

function completeSessions(project) {
  for (const agent of project.nodes.filter((node) => node.type === 'agent')) {
    agent.status = 'done'
    for (const edge of project.edges.filter((item) => item.role === 'target' && item.from === agent.id)) {
      agent.runs ||= []
      agent.runs.push({ workflowId: project.workflow.executionId, round: project.workflow.round,
        targetId: edge.to, sessionId: `session-${agent.id}-${project.workflow.round}`, status: 'done',
        tools: agent.role === 'reviewer' ? [{ name: 'git_read', ok: true }] : [] })
    }
  }
}

function fixture(overrides = {}) {
  const node = (id, type, body = '') => ({ id, type, body, prompt: '', status: 'done', error: '' })
  const project = {
    id: 'development', nodes: [node('implement', 'agent', 'Build feature'), node('reviewer', 'agent'), node('recorder', 'agent'),
      node('result', 'outline', 'Implemented'), node('review', 'outline', 'pass'), node('record', 'record', 'Evidence')],
    edges: [{ from: 'implement', to: 'result', role: 'target', loopCount: 1 },
      { from: 'reviewer', to: 'review', role: 'target', loopCount: 1 }, { from: 'recorder', to: 'record', role: 'target', loopCount: 1 }],
    workflow: cleanWorkflow({ enabled: true, executionId: 'execution-one', workerIds: ['implement'], reviewIds: ['review'], recordId: 'record', ...overrides }),
  }
  project.nodes.find((item) => item.id === 'reviewer').role = 'reviewer'
  completeSessions(project)
  return project
}

function workerOutput(project) {
  return {
    worker: project.nodes.find((node) => node.id === 'implement').body,
    output: project.nodes.find((node) => node.id === 'result').body,
  }
}

test('a review loop with acceptance omitted or false completes and keeps the worker output', () => {
  const setups = [
    () => {
      const project = fixture()
      delete project.workflow.requireAcceptance
      return project
    },
    () => fixture({ requireAcceptance: false }),
  ]
  for (const setup of setups) {
    const project = setup()
    const before = workerOutput(project)
    const result = advanceWorkflow(project)
    assert.equal(result.transition, 'complete')
    assert.equal(project.workflow.status, 'complete')
    assert.deepEqual(workerOutput(project), before)
    assert.equal((project.events || []).some((event) => event.kind === 'workflow.awaiting-acceptance'), false)
  }
})

test('explicit acceptance does not stop when no acceptance project is attached', () => {
  const project = fixture({ requireAcceptance: true })
  const before = workerOutput(project)
  const status = project.workflow.status
  const first = advanceWorkflow(project)
  assert.equal(first.changed, false)
  assert.notEqual(first.transition, 'complete')
  assert.equal(project.workflow.status, status)
  assert.notEqual(project.workflow.status, 'complete')
  assert.deepEqual(workerOutput(project), before)
  const second = advanceWorkflow(project)
  assert.equal(second.changed, false)
  assert.equal(project.workflow.status, status)
  assert.notEqual(second.transition, 'complete')
  assert.notEqual(project.workflow.status, 'complete')
  assert.deepEqual(workerOutput(project), before)
  const acceptance = { id: 'acceptance', nodes: [{ id: 'video', type: 'video', status: 'done', media: { id: 'real-output' } }] }
  project.workflow.acceptance = { projectId: acceptance.id, nodeIds: ['video'] }
  assert.equal(advanceWorkflow(project, { acceptance }).transition, 'complete')
  assert.deepEqual(workerOutput(project), before)
})
