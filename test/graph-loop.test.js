import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { autoReadyIds, finishedOutput, nodeInputHash, normalizeProject, reviewRun, splitAgentNodes } from '../src/logic.js'
import { resolveNodeType } from '../src/node-types.js'
import { executeDeclarativeBehavior } from '../src/canvas/declarative-node.js'
import { compileAgentContext } from '../src/runtime/context.js'
import { prepareWorkflow } from '../src/workflow/controller.js'
import { graphLoopNodes } from '../src/workflow/graph-loop.js'
import { advanceGraphLoop } from '../src/workflow/graph-loop-runtime.js'
import { appendEvent, cleanWorkflow, resetWorkflowNodes, reviewLoopShape } from '../src/workflow/model.js'
import { exportOrchestration, readOrchestration } from '../src/workflow/orchestration.js'

const template = JSON.parse(await readFile(new URL('../templates/text-loop.orchestration.json', import.meta.url), 'utf8'))

function fixture() {
  const project = normalizeProject(template)
  assert.equal(prepareWorkflow(project, project.workflow).ok, true)
  return project
}

function finish(project, id, body = id) {
  const node = project.nodes.find((item) => item.id === id)
  Object.assign(node, { body, status: 'done', error: '', output: { text: body } })
  node.inputHash = nodeInputHash(project, node).hash
}

test('generic rounds use only the declared graph, reset hashes and retain input configuration', () => {
  const project = fixture()
  assert.equal(reviewLoopShape(project.workflow), false)
  assert.deepEqual(autoReadyIds(project), ['producer'])
  finish(project, 'producer')
  assert.deepEqual(autoReadyIds(project), ['consumer'])
  finish(project, 'consumer')
  Object.assign(project.nodes.find((node) => node.id === 'producer'), { lastRequest: { at: 1 } })
  assert.equal(advanceGraphLoop(project).transition, 'next-round')
  assert.equal(project.workflow.round, 2)
  assert.deepEqual(autoReadyIds(project), ['producer'])
  assert.equal(project.nodes.find((node) => node.id === 'consumer').body, 'consumer')
  assert.equal(project.nodes.find((node) => node.id === 'brief').body, 'Reusable input')
  assert.deepEqual(project.nodes.find((node) => node.id === 'producer').data, { heading: 'Prepared' })
  assert.deepEqual(project.nodes.find((node) => node.id === 'producer').output, {})
  assert.equal(project.nodes.find((node) => node.id === 'producer').lastRequest, null)
  assert.equal(advanceGraphLoop(project).changed, false)
  for (const round of [2, 3]) {
    finish(project, 'producer')
    finish(project, 'consumer')
    assert.equal(advanceGraphLoop(project).transition, round === 3 ? 'complete' : 'next-round')
  }
  assert.equal(project.workflow.round, 3)
  assert.equal(advanceGraphLoop(project).changed, false)
  assert.deepEqual(project.events.filter((event) => event.kind === 'workflow.round-complete').map((event) => event.round), [1, 2, 3])
})

test('extending a completed loop starts the next round without relabeling prior completion', () => {
  const project = normalizeProject({ nodes: [{ id: 'writer', type: 'agent' }, { id: 'result', type: 'record' }],
    edges: [{ from: 'writer', to: 'result', role: 'target' }, { from: 'result', to: 'writer', role: 'feedback' }],
    workflow: { enabled: true, mode: 'loop', maxRounds: 1 } })
  prepareWorkflow(project, project.workflow)
  finish(project, 'result', 'First completed result')
  finish(project, 'writer')
  assert.equal(advanceGraphLoop(project).transition, 'complete')
  const executionId = project.workflow.executionId
  assert.equal(prepareWorkflow(project, { maxRounds: 3 }).ok, true)
  assert.equal(project.workflow.executionId, executionId)
  assert.equal(project.workflow.round, 2)
  assert.equal(project.workflow.status, 'running')
  assert.equal(project.workflow.previousRound.round, 1)
  assert.equal(project.workflow.previousRound.values[0].body, 'First completed result')
  assert.deepEqual(autoReadyIds(project), ['writer'])
  assert.equal(project.nodes.find((node) => node.id === 'result').body, '')
  for (const round of [2, 3]) {
    finish(project, 'result', `Result ${round}`)
    finish(project, 'writer')
    assert.equal(advanceGraphLoop(project).transition, round === 3 ? 'complete' : 'next-round')
  }
  assert.deepEqual(project.events.filter((event) => event.kind === 'workflow.round-complete').map((event) => event.round), [1, 2, 3])
})

test('failures, pauses, draining jobs, stale inputs and unfinished outputs cannot complete a round', () => {
  for (const state of ['error', 'idle', 'generating', 'paused-node', 'paused-flow', 'busy', 'stale']) {
    const project = fixture()
    finish(project, 'producer')
    finish(project, 'consumer')
    const node = project.nodes.find((item) => item.id === 'producer')
    if (['error', 'idle', 'generating'].includes(state)) node.status = state
    if (state === 'error') Object.assign(node, { attempts: 200, resumeAt: '2099-01-01T00:00:00.000Z', error: 'timeout' })
    if (state === 'paused-node') node.paused = true
    if (state === 'paused-flow') project.workflow.status = 'paused'
    if (state === 'stale') project.nodes.find((item) => item.id === 'brief').body = 'new input'
    const before = structuredClone(project)
    assert.deepEqual(advanceGraphLoop(project, state === 'busy'), { changed: false }, state)
    assert.deepEqual(project, before, state)
  }
})

test('agent loops preserve instructions, wait for written outputs, and reset target edges', () => {
  const project = normalizeProject({ nodes: [
    { id: 'writer', type: 'agent', body: 'Write the requested text.', prompt: 'Instruction', data: { keep: true } },
    { id: 'result', type: 'record' },
    { id: 'constant', type: 'record', body: 'Frozen input', frozen: true },
  ], edges: [
    { id: 'target', from: 'writer', to: 'result', role: 'target' },
    { id: 'input', from: 'constant', to: 'writer', role: 'source' },
  ] })
  assert.equal(prepareWorkflow(project, { enabled: true, mode: 'loop', maxRounds: 2 }).ok, true)
  const writer = project.nodes[0]
  writer.status = 'done'
  const edge = project.edges.find((item) => item.role === 'target')
  Object.assign(edge, { verdict: 'revise', readHash: nodeInputHash(project, writer).hash, sourceStamp: 'current', loopCount: 1 })
  assert.equal(advanceGraphLoop(project).changed, false)
  Object.assign(project.nodes[1], { status: 'done', body: 'Written output' })
  writer.inputHash = nodeInputHash(project, writer).hash
  assert.deepEqual(autoReadyIds(project), [])
  assert.equal(advanceGraphLoop(project).transition, 'next-round')
  assert.equal(writer.body, 'Write the requested text.')
  assert.equal(writer.prompt, 'Instruction')
  assert.deepEqual(writer.data, { keep: true })
  assert.equal(project.nodes[1].body, '')
  assert.equal(project.nodes[2].body, 'Frozen input')
  assert.equal(edge.verdict, '')
  assert.equal(edge.loopCount, 0)
  assert.deepEqual(autoReadyIds(project), ['writer'])
})

test('unavailable executable types cannot disappear from a running round', () => {
  const project = fixture()
  finish(project, 'producer')
  finish(project, 'consumer')
  project.nodes.push({ id: 'unavailable', type: 'removed-plugin', status: 'error', error: 'unknown-node-type' })
  assert.equal(advanceGraphLoop(project).changed, false)
  assert.equal(project.workflow.round, 1)
})

test('split writers join the loop through their expanded target edges without a role gate', () => {
  const project = normalizeProject({ nodes: [
    { id: 'writer', type: 'agent', dispatch: 'split', body: 'Write each result.' },
    { id: 'first', type: 'record' }, { id: 'second', type: 'record' },
  ], edges: [
    { from: 'writer', to: 'first', role: 'target' }, { from: 'writer', to: 'second', role: 'target' },
  ] })
  assert.equal(prepareWorkflow(project, { enabled: true, mode: 'loop', maxRounds: 2 }).ok, true)
  const split = splitAgentNodes(project, 'writer')
  assert.equal(graphLoopNodes(split.project).runners.length, 2)
  assert.equal(graphLoopNodes(split.project).outputs.length, 2)
  resetWorkflowNodes(split.project)
  assert.deepEqual(new Set(autoReadyIds(split.project)), new Set(split.created))
})

test('rounds beyond twenty survive normalization, events, export/import and cap extension', () => {
  const project = fixture()
  Object.assign(project.workflow, { round: 1201, maxRounds: 1201 })
  finish(project, 'producer')
  finish(project, 'consumer')
  assert.equal(advanceGraphLoop(project).transition, 'complete')
  appendEvent(project, { kind: 'verification', message: 'High round' })
  project.nodes[1].runs = [{ round: 1201, status: 'done', sessionId: 'completed-child' }]
  const restored = normalizeProject(project)
  assert.equal(restored.workflow.round, 1201)
  assert.equal(restored.workflow.maxRounds, 1201)
  assert.equal(restored.events.at(-1).round, 1201)
  assert.equal(restored.nodes[1].runs[0].round, 1201)
  const exported = exportOrchestration(restored)
  assert.deepEqual(exported.workflow, { enabled: true, mode: 'loop', maxRounds: 1201 })
  const imported = normalizeProject(readOrchestration({ ...exported, workflow: { ...project.workflow } }))
  assert.equal(prepareWorkflow(imported, imported.workflow).ok, true)
  assert.equal(imported.workflow.round, 1)
  assert.equal(imported.workflow.status, 'running')
  assert.notEqual(imported.workflow.executionId, project.workflow.executionId)
  assert.equal(prepareWorkflow(project, { maxRounds: 1202 }).ok, true)
  assert.equal(project.workflow.status, 'running')
  assert.equal(project.workflow.round, 1202)
  assert.deepEqual(autoReadyIds(project), ['producer'])
  assert.equal(advanceGraphLoop(project).changed, false)
  finish(project, 'producer')
  finish(project, 'consumer')
  assert.equal(advanceGraphLoop(project).transition, 'complete')
  assert.deepEqual(project.events.filter((event) => event.kind === 'workflow.round-complete').map((event) => event.round), [1201, 1202])
  const review = cleanWorkflow({ round: 1201, maxRounds: 1202 })
  assert.deepEqual([review.round, review.maxRounds], [1201, 1202])
})

test('switching a built-in bound workflow to a graph loop starts fresh and preserves pause intent', () => {
  const project = fixture()
  const previousId = project.workflow.executionId
  project.workflow = { ...project.workflow, mode: undefined, enabled: false }
  project.workflowBinding = { capabilityId: 'review-loop', templateId: 'older-template' }
  assert.equal(prepareWorkflow(project, { enabled: true, mode: 'loop', status: 'paused' }).ok, true)
  assert.equal(project.workflowBinding.capabilityId, 'graph-loop')
  assert.equal(project.workflow.status, 'paused')
  assert.notEqual(project.workflow.executionId, previousId)
  assert.equal(prepareWorkflow(project, { status: 'running' }).ok, true)
  assert.equal(project.workflow.status, 'running')
})

test('configuring and restoring graph loops clears legacy drafts without clearing explicit pause or completion', () => {
  const project = fixture()
  project.templateDraft = true
  project.autoRun = false
  assert.equal(prepareWorkflow(project, { status: 'paused' }).ok, true)
  assert.equal(project.templateDraft, false)
  assert.equal(project.autoRun, true)
  for (const status of ['running', 'paused', 'complete']) {
    const restored = normalizeProject({ ...project, templateDraft: true, autoRun: false, workflow: { ...project.workflow, status } })
    assert.equal(restored.templateDraft, false)
    assert.equal(restored.autoRun, true)
    assert.equal(restored.workflow.status, status)
    assert.equal(restored.workflow.executionId, project.workflow.executionId)
  }
  const disabled = normalizeProject({ ...project, templateDraft: true, autoRun: false, workflow: { ...project.workflow, enabled: false } })
  assert.equal(disabled.templateDraft, true)
  assert.equal(disabled.autoRun, false)
})

test('a declarative empty result cannot finish a round or release its consumer and remains recoverable', async () => {
  const project = fixture()
  project.nodeTypes[0].behavior.template = '{{text}}'
  project.nodeTypes[0].behavior.steps = [{ op: 'replace', find: 'Input', with: '', all: true }, { op: 'trim' }]
  project.nodes.find((node) => node.id === 'brief').body = 'Input'
  for (const id of ['producer', 'consumer']) {
    const node = project.nodes.find((item) => item.id === id)
    const result = await executeDeclarativeBehavior(resolveNodeType(node.type, project), { node, project, context: compileAgentContext(project, node) })
    assert.equal(result.ok, true)
    assert.equal(result.body, '')
    assert.deepEqual(result.data, { text: '' })
    Object.assign(node, { status: 'done', body: result.body, output: result.data })
    node.inputHash = nodeInputHash(project, node).hash
    assert.equal(finishedOutput(node, project), false)
  }
  assert.equal(advanceGraphLoop(project).changed, false)
  assert.equal(project.workflow.round, 1)
  assert.deepEqual(autoReadyIds(project), ['producer'])
})

test('a restored done-empty writer reopens execution as well as scheduler selection', () => {
  const project = normalizeProject({ workflow: { enabled: true, mode: 'loop', status: 'running', maxRounds: 1 }, nodes: [
    { id: 'writer', type: 'agent', status: 'done', body: 'Write output' },
    { id: 'result', type: 'record', status: 'done', output: { text: '' } },
  ], edges: [{ from: 'writer', to: 'result', role: 'target', verdict: 'pass' }] })
  project.nodes[0].inputHash = nodeInputHash(project, project.nodes[0]).hash
  assert.deepEqual(autoReadyIds(project), ['writer'])
  assert.equal(reviewRun(project, 'writer').nodes.find((node) => node.id === 'writer').action, 'stale')
  assert.equal(advanceGraphLoop(project).changed, false)
})
