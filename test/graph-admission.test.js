import assert from 'node:assert/strict'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds, blankProject, contentStamp, nodeInputHash, normalizeProject, targetInputHash, targetWriteReady } from '../src/logic.js'
import { validateGraphTopology } from '../src/workflow/graph-admission.js'
import { createTemplateController } from '../src/workflow/templates.js'
import { exportOrchestration, readOrchestration } from '../src/workflow/orchestration.js'

function graph(extraEdges = []) {
  return { nodes: [{ id: 'first', type: 'agent' }, { id: 'second', type: 'agent' }, { id: 'first-result', type: 'record' }, { id: 'second-result', type: 'record' }],
    edges: [{ from: 'first', to: 'first-result', role: 'target' }, { from: 'second', to: 'second-result', role: 'target' }, ...extraEdges],
    workflow: { enabled: true, mode: 'loop', maxRounds: 2 } }
}

function sharedOutputGraph() {
  return { nodes: [{ id: 'writer', type: 'agent' }, { id: 'refiner', type: 'agent' }, { id: 'first', type: 'record' }, { id: 'second', type: 'record' }],
    edges: [{ from: 'writer', to: 'first', role: 'target' }, { from: 'writer', to: 'second', role: 'target' },
      { from: 'refiner', to: 'first', role: 'target' }, { from: 'first', to: 'second', role: 'source' }, { from: 'second', to: 'refiner', role: 'source' }],
    workflow: { enabled: true, mode: 'loop', maxRounds: 2 } }
}

function explicitOutputGraph() {
  return { nodes: [{ id: 'writer', type: 'agent', dispatch: 'shared', context: { mode: 'explicit', nodeIds: ['first', 'second'] } },
    { id: 'first', type: 'record' }, { id: 'second', type: 'record' }],
  edges: [{ from: 'writer', to: 'first', role: 'target' }, { from: 'writer', to: 'second', role: 'target' }],
  workflow: { enabled: true, mode: 'loop', maxRounds: 1 } }
}

function completeWrite(project, agentId, targetId, status = 'done') {
  const writer = project.nodes.find((node) => node.id === agentId)
  const target = project.nodes.find((node) => node.id === targetId)
  const edge = project.edges.find((edge) => edge.from === agentId && edge.to === targetId && edge.role === 'target')
  Object.assign(target, { status: 'done', body: `${agentId} completed ${targetId}` })
  Object.assign(edge, { verdict: 'revise', selfStamp: contentStamp(target) })
  edge.targetHash = targetInputHash(project, writer, targetId)
  Object.assign(writer, { status, inputHash: nodeInputHash(project, writer).hash })
  edge.readHash = writer.inputHash
  target.inputHash = nodeInputHash(project, target).hash
}

test('template admission rejects missing endpoints and direct or producer-output cycles without saving or scheduling', async () => {
  for (const proposal of [
    graph([{ from: 'missing', to: 'first', role: 'source' }]),
    graph([{ from: 'first', to: 'second', role: 'source' }, { from: 'second', to: 'first', role: 'source' }]),
    graph([{ from: 'first-result', to: 'second', role: 'source' }, { from: 'second-result', to: 'first', role: 'source' }]),
    sharedOutputGraph(),
    explicitOutputGraph(),
  ]) {
    const extensions = createExtensions()
    const off = extensions.registerWorkflowTemplate({ id: 'invalid-graph' }, () => proposal)
    let writes = 0
    let schedules = 0
    const controller = createTemplateController({ extensions, enqueue: (run) => run(), canvasFor: () => ({ snapshot: async () => ({ projects: {} }), update: async () => { writes += 1 } }),
      stateBody: () => ({ ok: true }), makeProject: blankProject, normalizeProject, authorize: () => true, schedule: () => { schedules += 1 } })
    try {
      const result = await controller.instantiateTemplate('invalid-graph', {}, 'owner')
      assert.equal(result.ok, false)
      assert.equal(result.error, proposal.edges.some((edge) => edge.from === 'missing') ? 'edge-node-missing' : 'cycle')
      assert.deepEqual([writes, schedules], [0, 0])
    } finally { off() }
  }
})

test('shared output cycles remain rejected after normalization, edge reordering and export/import', () => {
  for (const proposal of [sharedOutputGraph(), explicitOutputGraph()]) {
    const project = normalizeProject(proposal)
    const reversed = { ...project, edges: [...project.edges].reverse() }
    const restored = normalizeProject(readOrchestration(exportOrchestration(project)))
    for (const candidate of [proposal, project, reversed, restored]) assert.equal(validateGraphTopology(candidate).error, 'cycle')
  }
})

test('explicit sibling outputs cannot leave both target writes waiting without an admission error', () => {
  const project = normalizeProject(explicitOutputGraph())
  assert.deepEqual(autoReadyIds(project), [])
  for (const targetId of ['first', 'second']) assert.equal(targetWriteReady(project, 'writer', targetId, {}, ['first', 'second']), false)
  assert.equal(validateGraphTopology(project).error, 'cycle')
})

test('explicit output selection and exclusion permit ordered target batches', () => {
  for (const context of [
    { mode: 'explicit', nodeIds: ['first'] },
    { mode: 'explicit', nodeIds: ['first', 'second'], excludeNodeIds: ['second'] },
  ]) {
    const proposal = explicitOutputGraph()
    proposal.nodes[0].context = context
    const project = normalizeProject(readOrchestration(exportOrchestration(normalizeProject(proposal))))
    assert.equal(validateGraphTopology(project).ok, true)
    assert.deepEqual(autoReadyIds(project), ['writer'])
    assert.equal(targetWriteReady(project, 'writer', 'first', {}, ['first', 'second']), true)
    assert.equal(targetWriteReady(project, 'writer', 'second', {}, ['first', 'second']), false)
    completeWrite(project, 'writer', 'first', 'generating')
    assert.equal(targetWriteReady(project, 'writer', 'second', {}, ['second']), true)
    completeWrite(project, 'writer', 'second')
    assert.deepEqual(autoReadyIds(project), [])
  }
})

test('explicit sibling context honors feedback unless a current input also requires that output', () => {
  for (const feedbackToTargets of [false, true]) {
    const proposal = explicitOutputGraph()
    proposal.edges.push(...['first', 'second'].map((source) => ({ from: source,
      to: feedbackToTargets ? source === 'first' ? 'second' : 'first' : 'writer', role: 'feedback' })))
    const project = normalizeProject(proposal)
    assert.equal(validateGraphTopology(project).ok, true)
    assert.deepEqual(autoReadyIds(project), ['writer'])
    for (const targetId of ['first', 'second']) assert.equal(targetWriteReady(project, 'writer', targetId, {}, ['first', 'second']), true)
    project.edges.push(...['first', 'second'].map((source) => ({ from: source, to: 'writer', role: 'source' })))
    assert.deepEqual(autoReadyIds(project), [])
    assert.equal(validateGraphTopology(project).error, 'cycle')
  }
})

test('a single writer can complete dependent targets in separate batches', () => {
  const proposal = sharedOutputGraph()
  proposal.nodes = proposal.nodes.filter((node) => node.id !== 'refiner')
  proposal.edges = proposal.edges.filter((edge) => edge.from !== 'refiner' && edge.to !== 'refiner')
  const project = normalizeProject(proposal)
  assert.equal(validateGraphTopology(project).ok, true)
  assert.deepEqual(autoReadyIds(project), ['writer'])
  assert.equal(targetWriteReady(project, 'writer', 'first', {}, ['first', 'second']), true)
  assert.equal(targetWriteReady(project, 'writer', 'second', {}, ['first', 'second']), false)
  completeWrite(project, 'writer', 'first', 'generating')
  assert.equal(targetWriteReady(project, 'writer', 'second', {}, ['second']), true)
  completeWrite(project, 'writer', 'second')
  assert.deepEqual(autoReadyIds(project), [])
})

test('removing the shared output back edge admits interleaved writers and dependent targets', () => {
  const proposal = sharedOutputGraph()
  proposal.edges = proposal.edges.filter((edge) => !(edge.from === 'second' && edge.to === 'refiner'))
  const project = normalizeProject(proposal)
  assert.equal(validateGraphTopology(project).ok, true)
  assert.deepEqual(autoReadyIds(project), ['writer'])
  completeWrite(project, 'writer', 'first', 'idle')
  assert.deepEqual(autoReadyIds(project), ['refiner'])
  completeWrite(project, 'refiner', 'first')
  assert.deepEqual(autoReadyIds(project), ['writer'])
  assert.equal(targetWriteReady(project, 'writer', 'second'), true)
  completeWrite(project, 'writer', 'second')
  assert.deepEqual(autoReadyIds(project), [])
})

test('a writer can read its own outputs and receive previous-round feedback without creating a cycle', () => {
  const project = normalizeProject({ nodes: [{ id: 'writer', type: 'agent' }, { id: 'first', type: 'record' }, { id: 'second', type: 'record' }],
    edges: ['first', 'second'].flatMap((targetId) => [{ from: 'writer', to: targetId, role: 'target' },
      { from: targetId, to: 'writer', role: 'source' }, { from: targetId, to: 'writer', role: 'feedback' }]),
    workflow: { enabled: true, mode: 'loop', maxRounds: 2 } })
  assert.equal(validateGraphTopology(project).ok, true)
  assert.deepEqual(autoReadyIds(project), ['writer'])
  for (const targetId of ['first', 'second']) assert.equal(targetWriteReady(project, 'writer', targetId, {}, ['first', 'second']), true)
})

test('shared-target refiners retain self inputs while independent writers can run in parallel', () => {
  const project = normalizeProject({ nodes: [{ id: 'first', type: 'agent' }, { id: 'second', type: 'agent' }, { id: 'independent', type: 'agent' },
    { id: 'shared', type: 'record' }, { id: 'separate', type: 'record' }],
  edges: [{ from: 'first', to: 'shared', role: 'target' }, { from: 'second', to: 'shared', role: 'target' },
    { from: 'independent', to: 'separate', role: 'target' }, { from: 'first', to: 'second', role: 'source' },
    { from: 'shared', to: 'first', role: 'source' }, { from: 'shared', to: 'second', role: 'source' }] })
  assert.equal(validateGraphTopology(project).ok, true)
  assert.deepEqual(autoReadyIds(project), ['first', 'independent'])
  completeWrite(project, 'first', 'shared')
  assert.deepEqual(autoReadyIds(project), ['second', 'independent'])
  completeWrite(project, 'second', 'shared')
  completeWrite(project, 'independent', 'separate')
  assert.deepEqual(autoReadyIds(project), [])
})

test('feedback and shared-target refinement remain valid while explicit inputs become visible portable edges', () => {
  assert.equal(validateGraphTopology(graph([{ from: 'first-result', to: 'second', role: 'source' }, { from: 'second-result', to: 'first', role: 'feedback' }])).ok, true)
  const shared = graph([{ from: 'first', to: 'second', role: 'source' }])
  shared.edges[1].to = 'first-result'
  assert.equal(validateGraphTopology(shared).ok, true)
  const project = graph()
  project.nodes[1].context = { mode: 'explicit', nodeIds: ['first-result'] }
  const normalized = normalizeProject(project)
  assert.ok(normalized.edges.some((edge) => edge.from === 'first-result' && edge.to === 'second' && edge.role === 'source'))
  assert.equal(autoReadyIds(normalized).includes('second'), false)
  const restored = normalizeProject(readOrchestration(exportOrchestration(normalized)))
  assert.ok(restored.edges.some((edge) => edge.from === 'first-result' && edge.to === 'second' && edge.role === 'source'))
})

test('invalid node identities and missing explicit inputs fail before normalization can change the graph', () => {
  const invalid = graph()
  invalid.nodes[0].id = 'bad producer'
  invalid.edges[0].from = 'bad producer'
  invalid.edges.push({ from: 'bad producer', to: 'second', role: 'source' })
  assert.equal(validateGraphTopology(invalid).error, 'bad-node-id')
  const missing = graph()
  missing.nodes[1].context = { mode: 'explicit', nodeIds: ['typo-input'] }
  assert.equal(validateGraphTopology(missing).error, 'no-node-context')
})
