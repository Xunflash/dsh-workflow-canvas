import assert from 'node:assert/strict'
import test from 'node:test'
import { registerAgentRoleScoped } from '../src/node-types.js'
import { advanceWorkflow, cleanWorkflow, reportDiagnostic, resetWorkflowNodes, reviewVerdict, validateWorkflow, workflowSummary } from '../src/workflow/model.js'
import { exportOrchestration, readOrchestration } from '../src/workflow/orchestration.js'
import { prepareWorkflow } from '../src/workflow/controller.js'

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
      node('result', 'record', 'Implemented'), node('review', 'record', 'pass'), node('record', 'record', 'Evidence')],
    edges: [{ from: 'implement', to: 'result', role: 'target', loopCount: 1 },
      { from: 'reviewer', to: 'review', role: 'target', loopCount: 1 }, { from: 'recorder', to: 'record', role: 'target', loopCount: 1 }],
    workflow: cleanWorkflow({ enabled: true, executionId: 'execution-one', workerIds: ['implement'], reviewIds: ['review'], recordId: 'record', requireAcceptance: true, ...overrides }),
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

function assertMissingAcceptanceDoesNotStop(project) {
  const status = project.workflow.status
  const before = workerOutput(project)
  const first = advanceWorkflow(project)
  assert.equal(first.changed, false)
  assert.notEqual(first.transition, 'complete')
  assert.equal(project.workflow.status, status)
  assert.notEqual(project.workflow.status, 'complete')
  assert.deepEqual(workerOutput(project), before)
  const second = advanceWorkflow(project)
  assert.equal(second.changed, false)
  assert.notEqual(second.transition, 'complete')
  assert.equal(project.workflow.status, status)
  assert.notEqual(project.workflow.status, 'complete')
  assert.deepEqual(workerOutput(project), before)
}

test('workflow requires independent explicit IDs, not titles', () => {
  const project = fixture()
  assert.equal(validateWorkflow(project, project.workflow), '')
  assert.equal(validateWorkflow(project, { ...project.workflow, executionId: '' }), 'workflow-execution-required')
  project.workflow.reviewIds = ['missing']
  assert.equal(validateWorkflow(project, project.workflow), 'workflow-review-output-required')
  assert.equal(reviewVerdict({ body: 'passable' }), 'revise')
  assert.equal(reviewVerdict({ body: 'pass\nNo findings' }), 'pass')
})

test('a fresh review template preserves the linked acceptance project and resets session evidence', () => {
  const projects = { approval: { id: 'approval', nodes: [{ id: 'result', type: 'record' }] } }
  const project = fixture({ acceptance: { projectId: 'approval', nodeIds: ['result'] } })
  const imported = readOrchestration(exportOrchestration(project))
  assert.equal(prepareWorkflow(imported, imported.workflow, projects).ok, true)
  assert.deepEqual(imported.workflow.acceptance, project.workflow.acceptance)
  assert.notEqual(imported.workflow.executionId, project.workflow.executionId)
  assert.equal(imported.nodes.some((node) => node.runs?.length), false)
})

test('a revision retains its acceptance binding and validates a video alias using the artifact', () => {
  const binding = { projectId: 'approval', nodeIds: ['clip'] }
  const project = fixture({ acceptance: binding })
  const clip = { id: 'clip', type: 'approval-clip', status: 'done', body: 'Only a caption' }
  const projects = { approval: { id: 'approval', nodes: [clip], nodeTypes: [{ id: 'approval-clip', group: 'media', executor: 'skill-script', autoRun: true }] } }
  project.nodes.find((node) => node.id === 'review').body = 'revise'
  assert.equal(advanceWorkflow(project, projects).transition, 'revise')
  assert.deepEqual(project.workflow.acceptance, binding)
  for (const id of ['result', 'review', 'record']) Object.assign(project.nodes.find((node) => node.id === id), { status: 'done', body: 'pass' })
  completeSessions(project)
  assert.equal(advanceWorkflow(project, projects).changed, false)
  clip.media = { id: 'fake-video-reference', kind: 'video' }
  clip.body = ''
  assert.equal(advanceWorkflow(project, projects).transition, 'complete')
})

test('multi-target split templates must expand before joining a workflow', () => {
  for (const id of ['implement', 'reviewer', 'recorder']) {
    const project = fixture()
    const agent = project.nodes.find((node) => node.id === id)
    agent.dispatch = 'split'
    assert.equal(validateWorkflow(project, project.workflow), '')
    project.nodes.push({ id: 'extra', type: 'record' })
    project.edges.push({ from: id, to: 'extra', role: 'target' })
    assert.equal(validateWorkflow(project, project.workflow), 'workflow-split-template-expand-first')
    agent.dispatch = 'shared'
    assert.equal(validateWorkflow(project, project.workflow), '')
    agent.dispatch = 'split'
    project.workflow.enabled = false
    assert.equal(validateWorkflow(project, project.workflow), '')
  }
})

test('review pass is not acceptance; only real completed media passes', () => {
  const project = fixture()
  assertMissingAcceptanceDoesNotStop(project)
  const acceptance = { id: 'acceptance', nodeTypes: [{ id: 'video-clip', group: 'media' }], nodes: [1, 2, 3].map((n) => ({ id: `video${n}`, type: 'video-clip', status: 'done' })) }
  project.workflow.acceptance = { projectId: acceptance.id, nodeIds: acceptance.nodes.map((node) => node.id) }
  assert.equal(advanceWorkflow(project, { acceptance }).changed, false)
  assert.equal(project.workflow.status, 'idle')
  for (const node of acceptance.nodes) node.media = { id: 'real-output' }
  assert.equal(advanceWorkflow(project, { acceptance }).transition, 'complete')
})

test('revise resets workers, reviewers and recorder and retains bounded feedback', () => {
  const project = fixture({ maxRounds: 2 })
  project.nodes.find((node) => node.id === 'review').body = 'revise\nMissing coverage'
  assert.equal(advanceWorkflow(project).transition, 'revise')
  assert.equal(project.workflow.round, 2)
  assert.match(project.nodes[0].body, /Missing coverage/)
  assert.equal(project.nodes.find((node) => node.id === 'record').status, 'idle')
  assert.equal(project.nodes.find((node) => node.id === 'recorder').status, 'idle')
  assert.ok(project.edges.every((edge) => edge.loopCount === 0))
  assert.equal(advanceWorkflow(project).changed, false)
  for (const node of project.nodes) node.status = 'done'
  completeSessions(project)
  project.nodes.find((node) => node.id === 'result').body = 'New implementation'
  project.nodes.find((node) => node.id === 'review').body = 'revise'
  project.nodes.find((node) => node.id === 'record').body = 'Round two'
  assert.equal(advanceWorkflow(project).transition, 'exhausted')
  assert.equal(advanceWorkflow(project).changed, false)
})

test('session and tool errors trigger feedback even when all reviews say pass', () => {
  const project = fixture({ requireAcceptance: false })
  reportDiagnostic(project, { kind: 'tool', sessionId: 'child', nodeId: 'implement', message: 'run_check rejected' })
  reportDiagnostic(project, { kind: 'tool', sessionId: 'child', nodeId: 'implement', message: 'run_check rejected' })
  assert.equal(project.diagnostics.length, 1)
  assert.equal(advanceWorkflow(project).transition, 'revise')
  assert.match(project.workflow.lastFeedback, /run_check rejected/)
  assert.equal(project.diagnostics[0].round, 1)
  assert.equal(project.diagnostics[0].workflowId, 'execution-one')
})

test('new workflow executions retain but do not consume the old executions diagnostics', () => {
  const project = fixture({ requireAcceptance: false })
  const message = { kind: 'tool', sessionId: 'child', nodeId: 'implement', message: 'old failure' }
  const old = reportDiagnostic(project, message)
  project.workflow.executionId = 'execution-two'
  completeSessions(project)
  assert.equal(advanceWorkflow(project).transition, 'complete')
  assert.equal(old.status, 'open')
  assert.equal(project.diagnostics.length, 1)
  const summary = workflowSummary(project)
  assert.equal(summary.diagnostics[0].workflowId, 'execution-one')
  assert.equal(summary.events.find((event) => event.kind === 'workflow.complete').workflowId, 'execution-two')
  project.workflow.status = 'running'
  reportDiagnostic(project, { ...message, workflowId: 'spoofed-old-execution', round: 20 })
  assert.equal(project.diagnostics.length, 2)
  assert.equal(project.diagnostics[1].workflowId, 'execution-two')
  assert.equal(project.diagnostics[1].round, 1)
  assert.equal(advanceWorkflow(project).transition, 'revise')
  assert.equal(project.diagnostics[0].status, 'open')
})

test('a completed recovered child run retains failure history without failing the review round', () => {
  const project = fixture({ requireAcceptance: false, maxRounds: 1 })
  const worker = project.nodes.find((node) => node.id === 'implement')
  worker.runs[0].tools = [{ name: 'run_check', ok: false, error: 'First attempt failed' }, { name: 'run_check', ok: true }]
  project.diagnostics = [{ nodeId: worker.id, kind: 'tool', message: 'First attempt failed', status: 'resolved', round: 1, workflowId: project.workflow.executionId }]
  assert.equal(advanceWorkflow(project).transition, 'complete')
  assert.equal(worker.runs[0].tools[0].ok, false)
})

test('node failures wait within the round until the explicit retry cap is spent', () => {
  const project = fixture()
  project.nodes[0].status = 'error'
  project.nodes[0].error = 'write rejected'
  project.nodes.find((node) => node.id === 'record').status = 'idle'
  assert.equal(advanceWorkflow(project).changed, false)
  assert.equal(project.workflow.round, 1)
  assert.equal(advanceWorkflow(project, {}, { autoRetry: 0 }).transition, 'revise')
})

test('paused and disabled workflows never mutate task outputs', () => {
  const project = fixture({ status: 'paused' })
  assert.equal(advanceWorkflow(project).changed, false)
  project.workflow.enabled = false
  assert.equal(advanceWorkflow(project).changed, false)
  assert.equal(project.nodes[0].body, 'Build feature')
})

test('pre-filled reviews cannot pass with idle workers or missing reviewers', () => {
  const project = fixture({ requireAcceptance: false })
  project.nodes[0].status = 'idle'
  assert.equal(advanceWorkflow(project).changed, false)
  project.edges = project.edges.filter((edge) => edge.to !== 'review')
  assert.equal(validateWorkflow(project, project.workflow), 'workflow-reviewer-required')
})

test('pre-filled review and record outputs cannot replace their idle agents', () => {
  const project = fixture({ requireAcceptance: false })
  for (const id of ['reviewer', 'recorder']) {
    const agent = project.nodes.find((node) => node.id === id)
    agent.status = 'idle'
    agent.runs = []
  }
  assert.equal(advanceWorkflow(project).changed, false)
  assert.notEqual(project.workflow.status, 'complete')
})

test('pre-filled done agents cannot pass without runtime session evidence', () => {
  for (const id of ['implement', 'reviewer', 'recorder']) {
    const project = fixture({ requireAcceptance: false })
    project.nodes.find((node) => node.id === id).runs = []
    assert.equal(advanceWorkflow(project).transition, 'revise')
    assert.match(project.workflow.lastFeedback, new RegExp(id))
    assert.equal(project.diagnostics[0].kind, 'workflow-evidence')
  }
})

test('only the current workflow execution and round can supply evidence', () => {
  for (const patch of [{ workflowId: 'old-execution' }, { round: 0 }, { round: 2 }, { sessionId: '' }, { status: 'error' }, { error: 'failed' }]) {
    const project = fixture({ requireAcceptance: false })
    Object.assign(project.nodes.find((node) => node.id === 'reviewer').runs[0], patch)
    assert.equal(advanceWorkflow(project).transition, 'revise')
    assert.match(project.workflow.lastFeedback, /successful session/)
  }
  const project = fixture({ requireAcceptance: false })
  assert.equal(advanceWorkflow(project).transition, 'complete')
})

test('workflow review agents remain read-only without requiring Git for a non-Git task', () => {
  const project = fixture({ requireAcceptance: false })
  const reviewer = project.nodes.find((node) => node.id === 'reviewer')
  for (const role of ['writer', 'developer', 'runner']) {
    reviewer.role = role
    assert.equal(validateWorkflow(project, project.workflow), 'workflow-readonly-reviewer-required')
  }
  reviewer.role = 'reviewer'
  reviewer.runs[0].tools = [{ name: 'read_file', ok: true }]
  assert.equal(advanceWorkflow(project).transition, 'complete')
})

test('custom review roles retain independent read-only review capabilities', () => {
  const remove = registerAgentRoleScoped({ id: 'workflow-auditor', tools: ['git_read', 'read_file'] })
  try {
    const project = fixture({ requireAcceptance: false })
    project.nodes.find((node) => node.id === 'reviewer').role = 'workflow-auditor'
    assert.equal(validateWorkflow(project, project.workflow), '')
    assert.equal(advanceWorkflow(project).transition, 'complete')
  } finally { remove() }
})

test('task prompts cannot stand in for completed worker outputs', () => {
  const project = fixture({ requireAcceptance: false })
  Object.assign(project.nodes.find((node) => node.id === 'result'), { body: '', prompt: 'Implement and test this requirement' })
  assert.equal(advanceWorkflow(project).transition, 'revise')
  assert.match(project.workflow.lastFeedback, /completed output/)
})

test('completed review or recorder agents cannot leave the gate waiting on empty outputs', () => {
  for (const id of ['review', 'record']) {
    const project = fixture({ requireAcceptance: false })
    project.nodes.find((node) => node.id === id).body = ''
    assert.equal(advanceWorkflow(project).transition, 'revise')
    assert.match(project.workflow.lastFeedback, new RegExp(id))
  }
})

test('starting or revising a round preserves text task prompts and input data', () => {
  const project = fixture({ requireAcceptance: false })
  const result = project.nodes.find((node) => node.id === 'result')
  Object.assign(result, { prompt: 'Keep this acceptance requirement', data: { setting: 42 }, output: { old: true } })
  project.nodes.find((node) => node.id === 'review').prompt = 'Review actual changes and tests'
  project.nodes.find((node) => node.id === 'review').body = 'revise\nFix validation'
  assert.equal(advanceWorkflow(project).transition, 'revise')
  assert.equal(result.prompt, 'Keep this acceptance requirement')
  assert.deepEqual(result.data, { setting: 42 })
  assert.deepEqual(result.output, {})
  assert.equal(result.body, '')
  assert.equal(project.nodes.find((node) => node.id === 'review').prompt, 'Review actual changes and tests')
  assert.equal(advanceWorkflow(project).changed, false)
  for (const node of project.nodes) node.status = 'done'
  result.body = 'Only the result was refreshed'
  project.nodes.find((node) => node.id === 'review').body = 'pass'
  project.nodes.find((node) => node.id === 'record').body = 'Recorded'
  assert.equal(advanceWorkflow(project).transition, 'revise')
  assert.match(project.workflow.lastFeedback, /round 2/)
  resetWorkflowNodes(project)
  assert.equal(result.prompt, 'Keep this acceptance requirement')
})

test('an unrelated error cannot exhaust every round before workers run', () => {
  const project = fixture()
  project.nodes.push({ id: 'extra', type: 'record', status: 'error', error: 'outside task' })
  assert.equal(advanceWorkflow(project).changed, false)
  assert.equal(advanceWorkflow(project).changed, false)
  assert.equal(project.workflow.round, 1)
})

test('a revise round does not deadlock after a worker fails before downstream workers run', () => {
  const project = fixture()
  project.nodes.push({ id: 'test-worker', type: 'agent', status: 'idle' }, { id: 'test-output', type: 'record', status: 'idle' })
  project.edges.push({ from: 'test-worker', to: 'test-output', role: 'target' })
  project.workflow.workerIds.push('test-worker')
  project.workflow.status = 'revising'
  project.workflow.round = 2
  project.nodes[0].status = 'error'
  project.nodes[0].error = 'implementation failed'
  assert.equal(advanceWorkflow(project).changed, false)
  assert.equal(project.workflow.round, 2)
  assert.equal(advanceWorkflow(project, {}, { autoRetry: 0 }).transition, 'revise')
  assert.equal(project.workflow.round, 3)
  assert.match(project.workflow.lastFeedback, /implementation failed/)
})

test('custom data-only outputs count as evidence without consuming input configuration', () => {
  const project = fixture({ requireAcceptance: false })
  const result = project.nodes.find((node) => node.id === 'result')
  Object.assign(result, { body: '', data: { input: 'preserve' }, output: { result: 42 } })
  assert.equal(advanceWorkflow(project).transition, 'complete')
  project.workflow.status = 'running'
  project.nodes.find((node) => node.id === 'review').body = 'revise'
  assert.equal(advanceWorkflow(project).transition, 'revise')
  assert.deepEqual(result.output, {})
  assert.deepEqual(result.data, { input: 'preserve' })
})

test('acceptance rejects empty media pointers and accepts custom structured output', () => {
  const project = fixture()
  const acceptance = { id: 'acceptance', nodeTypes: [{ id: 'video-clip', group: 'media' }], nodes: [{ id: 'result', type: 'video-clip', status: 'done', media: {} }] }
  project.workflow.acceptance = { projectId: 'acceptance', nodeIds: ['result'] }
  assert.equal(advanceWorkflow(project, { acceptance }).changed, false)
  acceptance.nodes[0] = { id: 'result', type: 'custom-test', status: 'done', output: { passed: true } }
  assert.equal(advanceWorkflow(project, { acceptance }).transition, 'complete')
})

test('open diagnostics not yet bound to an execution still block acceptance', () => {
  const unbound = (message, extra = {}) => ({ id: message, kind: 'tool', nodeId: 'implement', sessionId: 'child', workflowId: '', round: 1, status: 'open', message, ...extra })
  const passing = fixture()
  passing.diagnostics = [unbound('checks-not-completed'), { ...unbound('foreign diagnostic', { id: 'foreign', sessionId: 'other' }), workflowId: 'execution-other' }]
  assert.equal(advanceWorkflow(passing).transition, 'revise')
  assert.equal(passing.workflow.status, 'revising')
  assert.match(passing.workflow.lastFeedback, /checks-not-completed/)
  assert.doesNotMatch(passing.workflow.lastFeedback, /foreign diagnostic/)

  const limited = fixture({ maxRounds: 1 })
  limited.diagnostics = [unbound('workflow-busy')]
  assert.equal(advanceWorkflow(limited).transition, 'exhausted')
  assert.equal(limited.workflow.round, 1)
  assert.equal(limited.workflow.status, 'exhausted')
  assert.match(limited.workflow.lastFeedback, /workflow-busy/)

  const otherExecution = fixture()
  otherExecution.diagnostics = [{ ...unbound('old execution'), workflowId: 'execution-other' }]
  assertMissingAcceptanceDoesNotStop(otherExecution)
  const resolved = fixture()
  resolved.diagnostics = [unbound('already fixed', { status: 'resolved' })]
  assertMissingAcceptanceDoesNotStop(resolved)
  const otherRound = fixture()
  otherRound.diagnostics = [unbound('previous round', { round: 2 })]
  assertMissingAcceptanceDoesNotStop(otherRound)
})

test('a shared reviewer does not pause a running review loop', () => {
  const project = fixture({ status: 'running' })
  const status = project.workflow.status
  const before = workerOutput(project)
  project.nodes.push({ id: 'review-b', type: 'record', body: 'pass', prompt: '', status: 'done', error: '' })
  project.edges.push({ from: 'reviewer', to: 'review-b', role: 'target' })
  project.workflow.reviewIds = ['review', 'review-b']
  assert.equal(project.workflow.workerIds.includes('reviewer'), false)
  assert.equal(validateWorkflow(project, project.workflow), 'workflow-reviewer-not-independent')
  assert.deepEqual(advanceWorkflow(project), { changed: false })
  assert.equal(project.workflow.status, status)
  assert.notEqual(project.workflow.status, 'paused')
  assert.deepEqual(workerOutput(project), before)

  const limited = fixture({ round: 2, maxRounds: 1 })
  assert.equal(validateWorkflow(limited, limited.workflow), 'workflow-round-limit')
  assert.equal(advanceWorkflow(limited).transition, 'paused')
  assert.equal(limited.workflow.status, 'paused')
})

test('a missing execution id does not pause a running review loop', () => {
  const project = fixture({ status: 'running' })
  const status = project.workflow.status
  const before = workerOutput(project)
  project.workflow.executionId = ''
  assert.equal(validateWorkflow(project, project.workflow), 'workflow-execution-required')
  assert.deepEqual(advanceWorkflow(project), { changed: false })
  assert.equal(project.workflow.status, status)
  assert.equal(project.workflow.status, 'running')
  assert.notEqual(project.workflow.status, 'paused')
  assert.deepEqual(workerOutput(project), before)
})

test('an overlapping output does not pause a running review loop', () => {
  const project = fixture({ status: 'running' })
  const status = project.workflow.status
  const before = workerOutput(project)
  project.workflow.reviewIds = ['review', project.workflow.recordId]
  assert.equal(validateWorkflow(project, project.workflow), 'workflow-overlapping-output')
  assert.deepEqual(advanceWorkflow(project), { changed: false })
  assert.equal(project.workflow.status, status)
  assert.equal(project.workflow.status, 'running')
  assert.notEqual(project.workflow.status, 'paused')
  assert.deepEqual(workerOutput(project), before)
})
