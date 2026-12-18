import { createExtensions } from '../src/extensions.js'
import { autoReadyIds, nodeInputHash, openTargetEdges } from '../src/logic.js'
import { installWorkflowCapabilities } from '../src/workflow/builtins.js'
import { advanceWorkflow, cleanWorkflow } from '../src/workflow/model.js'
import { createWorkflowRuntime } from '../src/workflow/runtime.js'
import { compare, property } from './finite-state.mjs'

export const scenarios = ['pass', 'reject', 'worker-error', 'reviewer-error', 'recorder-error', 'result-error', 'review-error', 'record-error', 'missing-evidence', 'open-diagnostic', 'waiting', 'generating']
const statuses = ['running', 'revising', 'paused', 'complete', 'exhausted']

export function workflowGraph({ round = 1, maxRounds = 3, status = 'running', scenario = 'pass' } = {}) {
  const workflow = cleanWorkflow({ enabled: true, executionId: 'finite-execution', round, maxRounds, status, workerIds: ['worker'], reviewIds: ['review'], recordId: 'record' })
  const nodes = ['worker', 'reviewer', 'recorder', 'result', 'review', 'record'].map((id, index) => ({
    id, type: index < 3 ? 'agent' : 'record', status: 'done', body: id === 'review' ? 'pass' : 'Completed', error: '',
    attempts: 1, inputHash: 'previous-input', liveSessionId: `session-${id}`, ...(index >= 3 ? { output: { previous: true } } : {}),
  }))
  nodes[1].role = 'reviewer'
  const edges = [['worker', 'result'], ['reviewer', 'review'], ['recorder', 'record']].map(([from, to]) => ({ from, to, role: 'target', loopLimit: 1, loopCount: 1, verdict: 'pass' }))
  for (const edge of edges) nodes.find((node) => node.id === edge.from).runs = [{ workflowId: workflow.executionId, round, targetId: edge.to, sessionId: `session-${edge.from}`, status: 'done', tools: edge.from === 'reviewer' ? [{ name: 'git_read', ok: true }] : [] }]
  const project = { id: 'finite-workflow', workflow, nodes, edges, events: [], diagnostics: [] }
  project.edges.push({ from: 'result', to: 'reviewer', role: 'source' }, { from: 'review', to: 'recorder', role: 'source' })
  if (scenario.endsWith('-error')) Object.assign(nodes.find((node) => node.id === scenario.slice(0, -6)), { status: 'error', error: 'ETIMEDOUT', body: '' })
  if (scenario === 'reject') nodes[4].body = 'revise: missing behavior'
  if (scenario === 'missing-evidence') nodes[0].runs = []
  if (scenario === 'open-diagnostic') project.diagnostics.push({ workflowId: workflow.executionId, round, status: 'open', kind: 'execution', message: 'Temporary failure' })
  if (scenario === 'waiting') for (const node of nodes) Object.assign(node, { status: 'idle', body: '', runs: [] })
  if (scenario === 'generating') nodes[0].status = 'generating'
  for (const node of nodes) node.inputHash = nodeInputHash(project, node).hash
  for (const edge of edges.filter((item) => item.role === 'target')) Object.assign(edge, { readHash: nodeInputHash(project, nodes.find((node) => node.id === edge.from)).hash, sourceStamp: 'previous-source', selfStamp: 'previous-self' })
  return project
}

function oracle({ round, maxRounds, status, scenario }) {
  if (['paused', 'complete', 'exhausted'].includes(status) || ['waiting', 'generating'].includes(scenario)) return { round, status }
  if (scenario === 'pass') return { round, status: 'complete' }
  return { round: Math.min(round + 1, maxRounds), status: round < maxRounds ? 'revising' : 'exhausted' }
}

export function checkWorkflowTransitions(advance = (project) => advanceWorkflow(project, {}, { autoRetry: 0 })) {
  const transition = property('workflow-round-transition')
  const pause = property('workflow-local-pause')
  const reset = property('workflow-revise-resets-work')
  const eligibility = property('workflow-revise-restores-eligibility')
  const liveness = property('workflow-repeated-failure-reaches-cap')
  for (let maxRounds = 1; maxRounds <= 3; maxRounds += 1) for (let round = 1; round <= maxRounds; round += 1) for (const status of statuses) for (const scenario of scenarios) {
    const input = { round, maxRounds, status, scenario, autoRetry: 0 }
    const project = workflowGraph(input)
    const before = structuredClone(project)
    advance(project)
    const expected = oracle(input)
    compare(transition, input, expected, { round: project.workflow.round, status: project.workflow.status })
    if (expected.status === 'revising' && expected.round === round + 1) {
      const actors = ['worker', 'reviewer', 'recorder']
      const outputs = ['result', 'review', 'record']
      const clearedNode = { status: 'idle', error: '', inputHash: '', attempts: 0, liveSessionId: '' }
      const clearedEdge = { readHash: '', sourceStamp: '', selfStamp: '', verdict: '', loopCount: 0 }
      const fields = (value, keys) => Object.fromEntries(keys.map((key) => [key, value?.[key]]))
      compare(reset, input, {
        nodes: [...actors, ...outputs].map((id) => ({ id, ...clearedNode })),
        outputs: outputs.map((id) => ({ id, body: '', output: {} })),
        writes: actors.map((from, index) => ({ from, to: outputs[index], loopLimit: 1, ...clearedEdge })),
      }, {
        nodes: project.nodes.map((node) => ({ id: node.id, ...fields(node, Object.keys(clearedNode)) })),
        outputs: project.nodes.filter((node) => outputs.includes(node.id)).map((node) => ({ id: node.id, body: node.body, output: node.output })),
        writes: project.edges.filter((edge) => edge.role === 'target').map((edge) => ({ from: edge.from, to: edge.to, loopLimit: edge.loopLimit, ...fields(edge, Object.keys(clearedEdge)) })),
      })
      compare(eligibility, input, { ready: ['worker'], openWrites: actors.map((from, index) => [from, outputs[index]]) }, {
        ready: autoReadyIds(project, {}, 1).sort(),
        openWrites: actors.flatMap((from) => openTargetEdges(project, project.nodes.find((node) => node.id === from)).map((edge) => [from, edge.to])),
      })
    }
    if (status === 'paused') {
      const observable = ({ workflow, nodes, edges, events, diagnostics }) => ({ workflow, nodes, edges, eventCount: events.length, diagnosticCount: diagnostics.length })
      compare(pause, input, observable(before), observable(project))
    }
  }
  for (let maxRounds = 1; maxRounds <= 3; maxRounds += 1) {
    const project = workflowGraph({ maxRounds, scenario: 'worker-error' })
    const trace = []
    while (project.workflow.status !== 'exhausted' && trace.length <= maxRounds) {
      Object.assign(project.nodes[0], { status: 'error', error: 'ETIMEDOUT' })
      const before = project.workflow.round
      const result = advance(project)
      trace.push({ before, after: project.workflow.round, status: project.workflow.status, changed: result.changed })
    }
    compare(liveness, { maxRounds, autoRetry: 0 }, { round: maxRounds, status: 'exhausted', steps: maxRounds }, { round: project.workflow.round, status: project.workflow.status, steps: trace.length }, trace)
  }
  return { properties: [transition, pause, reset, eligibility, liveness] }
}

export function checkWorkflowRetries(advance = advanceWorkflow) {
  const result = property('workflow-pending-retry-preserves-round')
  for (const autoRetry of [null, 0, 1, 2, 99, 100]) for (const attempts of [1, 2, 3, 99, 100, 101]) for (const maxRounds of [1, 2, 3]) for (const round of [1, maxRounds]) for (const resumeAt of ['', '2099-01-01T00:00:00.000Z']) for (const scope of ['worker', 'output', 'acceptance']) {
    const project = workflowGraph({ round, maxRounds, scenario: scope === 'worker' ? 'worker-error' : 'pass' })
    const projects = {}
    const failed = { status: 'error', error: 'ETIMEDOUT', attempts, resumeAt }
    if (scope === 'worker') Object.assign(project.nodes[0], failed)
    if (scope === 'output') {
      project.nodeTypes = [{ id: 'exec-out', group: 'text', title: 'Exec Out', autoRun: true, executor: 'text' }]
      Object.assign(project.nodes.find((node) => node.id === 'result'), failed, { type: 'exec-out' })
    }
    if (scope === 'acceptance') {
      project.workflow.requireAcceptance = true
      project.workflow.acceptance = { projectId: 'acceptance', nodeIds: ['artifact'] }
      projects.acceptance = {
        id: 'acceptance',
        nodeTypes: [{ id: 'exec-out', group: 'text', title: 'Exec Out', autoRun: true, executor: 'text' }],
        nodes: [{ id: 'artifact', type: 'exec-out', ...failed }],
        edges: [],
      }
    }
    const pending = autoRetry === null || autoRetry > 0 && attempts <= autoRetry
    const expected = pending ? { round, status: 'running' } : { round: Math.min(round + 1, maxRounds), status: round < maxRounds ? 'revising' : 'exhausted' }
    advance(project, projects, { autoRetry })
    compare(result, { autoRetry, attempts, maxRounds, round, resumeAt, scope }, expected, { round: project.workflow.round, status: project.workflow.status })
  }
  return { properties: [result] }
}

export function checkRuntimeHolds() {
  const globalPause = property('global-pause-preserves-review-loop')
  const busy = property('busy-preserves-review-loop')
  const extensions = createExtensions()
  const forbidden = () => { throw new Error('Verification must not execute external work') }
  const options = { extensions, ctx: { get() {} }, store: { dir: '' }, enqueue: forbidden, canvasFor: forbidden, schedule: forbidden, readSkillBody: forbidden, stopProject: forbidden, busy: forbidden, authorize: forbidden }
  const installed = installWorkflowCapabilities(options, { configureWorkflow: forbidden })
  try {
    const runtime = createWorkflowRuntime(options)
    for (let maxRounds = 1; maxRounds <= 3; maxRounds += 1) for (let round = 1; round <= maxRounds; round += 1) for (const status of statuses) for (const scenario of scenarios) for (const canvasPaused of [false, true]) {
      const project = workflowGraph({ round, maxRounds, status, scenario })
      const before = { round, status, outputBodies: project.nodes.slice(3).map((node) => node.body) }
      const projectBusy = !canvasPaused
      const result = runtime.advance(project, canvasPaused || projectBusy, { [project.id]: project })
      compare(canvasPaused ? globalPause : busy, { round, maxRounds, status, scenario, canvasPaused, projectBusy }, { ...before, changed: false }, { round: project.workflow.round, status: project.workflow.status, outputBodies: project.nodes.slice(3).map((node) => node.body), changed: result.changed })
    }
  } finally { installed.dispose() }
  return { properties: [globalPause, busy] }
}
