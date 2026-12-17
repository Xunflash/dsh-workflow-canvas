import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeDeclarativeSpec } from '../src/canvas/declarative-node.js'
import { validateGraphTypes } from '../src/canvas/graph-types.js'
import { layoutGraph, nodeSize, separateNodes } from '../src/canvas/layout.js'
import { validateGraphTopology } from '../src/workflow/graph-admission.js'
import { applyOrchestrationNodeTypes, validateOrchestrationNodeTypes } from '../src/workflow/node-type-template.js'
import { readOrchestration } from '../src/workflow/orchestration.js'

const orchestration = (extra) => ({ kind: 'theater-orchestration', version: 1, ...extra })

test('reserved config keys, skill maps and skill files name the failing field', () => {
  const reserved = normalizeDeclarativeSpec({ configFields: [{ key: 'model', label: 'Model', kind: 'string' }] })
  assert.equal(reserved.error, 'bad-config')
  assert.match(reserved.detail, /Config field key "model" is reserved/)
  const imported = readOrchestration(orchestration({
    templateId: 'diagnostics',
    nodeTypes: [{ id: 'shot-note', group: 'text', configFields: [{ key: 'model', label: 'Model', kind: 'string' }] }],
  }))
  assert.equal(imported.error, 'bad-config')
  assert.match(imported.detail, /nodeTypes\[0\] "shot-note"/)
  assert.match(imported.detail, /"model"/)
  const assigned = readOrchestration(orchestration({ nodes: [], edges: [], skillAssignments: ['scene-craft'] }))
  assert.equal(assigned.error, 'bad-skill-assignments')
  assert.match(assigned.detail, /not an array/)
  const selector = readOrchestration(orchestration({ nodes: [], edges: [], skillAssignments: { 'Bad Key': ['scene-craft'] } }))
  assert.equal(selector.error, 'bad-skill-assignments')
  assert.match(selector.detail, /Bad Key/)
  const files = readOrchestration(orchestration({ nodes: [], edges: [], skillFiles: [{ name: 'scene-craft', body: 'ok', extra: true }] }))
  assert.equal(files.error, 'bad-skill-files')
  assert.match(files.detail, /skillFiles\[0\].*extra/)
})

test('orchestration envelope and graph type failures explain the expected shape', () => {
  const kind = readOrchestration({ kind: 'nope', version: 1, nodes: [], edges: [] })
  assert.equal(kind.error, 'orchestration-kind')
  assert.match(kind.detail, /kind: "theater-orchestration", version: 1/)
  const graph = readOrchestration(orchestration({ nodes: {} }))
  assert.equal(graph.error, 'orchestration-graph-required')
  assert.match(graph.detail, /nodes and edges must both be arrays/)
  const edges = validateGraphTypes({ edgeTypes: [{ id: 'source', label: 'Source', role: 'source' }] }, () => ({ tools: [] }))
  assert.equal(edges.error, 'bad-edgeTypes')
  assert.match(edges.detail, /edgeTypes\[0\] "source"/)
  assert.match(edges.detail, /reserved role id/)
  const roles = validateGraphTypes({ agentRoles: [{ id: 'custom-reviewer', label: 'Reviewer', base: 'reviewer', instructions: 'Look', tools: ['write_file'] }] }, () => ({ tools: ['read_file'] }))
  assert.equal(roles.error, 'bad-agentRoles')
  assert.match(roles.detail, /write_file/)
  assert.match(roles.detail, /reviewer/)
  const mismatch = validateGraphTypes({
    edgeTypes: [{ id: 'deliver', label: 'Deliver', role: 'target' }],
    edges: [{ id: 'edge-1', from: 'a', to: 'b', role: 'source', type: 'deliver' }],
  }, () => ({ tools: [] }))
  assert.equal(mismatch.error, 'edge-type-mismatch')
  assert.match(mismatch.detail, /edge-1/)
  assert.match(mismatch.detail, /deliver/)
})

test('node type admission names the index, builtin, duplicate and limit', () => {
  const builtin = validateOrchestrationNodeTypes([{ id: 'record', group: 'text' }])
  assert.equal(builtin.errors[0].error, 'builtin-node-type')
  assert.match(builtin.errors[0].detail, /record/)
  const duplicate = applyOrchestrationNodeTypes([
    { id: 'note-a', group: 'text' },
    { id: 'note-a', group: 'text' },
  ], { atomic: true })
  assert.equal(duplicate.errors[0].error, 'duplicate-node-type')
  assert.match(duplicate.errors[0].detail, /note-a/)
  const limited = validateOrchestrationNodeTypes(Array.from({ length: 41 }, (_, index) => ({ id: `limit-note-${index}`, group: 'text' })))
  assert.equal(limited.errors.at(-1).error, 'too-many-node-types')
  assert.match(limited.errors.at(-1).detail, /40/)
  const menu = validateOrchestrationNodeTypes([{ id: 'menu-note', group: 'text', menu: { actions: ['explode'] } }])
  assert.equal(menu.errors[0].error, 'bad-menu')
  assert.match(menu.errors[0].detail, /explode/)
})

test('topology details name the missing endpoint and the cycle members', () => {
  const missingFrom = validateGraphTopology({ nodes: [{ id: 'page', type: 'record' }], edges: [{ from: 'ghost', to: 'page' }] })
  assert.equal(missingFrom.error, 'edge-node-missing')
  assert.match(missingFrom.detail, /missing endpoint from/)
  const missingTo = validateGraphTopology({ nodes: [{ id: 'page', type: 'record' }], edges: [{ from: 'page', to: 'ghost' }] })
  assert.equal(missingTo.error, 'edge-node-missing')
  assert.match(missingTo.detail, /missing endpoint to/)
  const cycle = validateGraphTopology({
    nodes: [{ id: 'draft', type: 'record' }, { id: 'plan', type: 'record' }],
    edges: [{ from: 'draft', to: 'plan' }, { from: 'plan', to: 'draft' }],
  })
  assert.equal(cycle.error, 'cycle')
  assert.match(cycle.detail, /draft/)
  assert.match(cycle.detail, /plan/)
  assert.match(cycle.detail, /feedback/)
})

test('unparented roots sit beside later consumers and target columns use the tighter gap', () => {
  const width = nodeSize({ type: 'record' }).width
  const pulled = layoutGraph([
    { id: 'source', type: 'record' },
    { id: 'draft', type: 'record' },
    { id: 'planner', type: 'agent' },
    { id: 'brief', type: 'record' },
  ], [
    { from: 'source', to: 'draft' },
    { from: 'draft', to: 'planner' },
    { from: 'brief', to: 'planner' },
  ])
  const byId = new Map(pulled.map((node) => [node.id, node]))
  assert.equal(byId.get('brief').x, byId.get('draft').x)
  assert.ok(byId.get('brief').x > byId.get('source').x)
  assert.ok(byId.get('planner').x > byId.get('brief').x)
  const target = layoutGraph([
    { id: 'agent', type: 'agent' },
    { id: 'output', type: 'record' },
  ], [{ from: 'agent', to: 'output', role: 'target' }])
  const targetById = new Map(target.map((node) => [node.id, node]))
  assert.equal(targetById.get('output').x - targetById.get('agent').x, width + 72)
  const stage = layoutGraph([
    { id: 'script', type: 'record' },
    { id: 'image', type: 'record' },
  ], [{ from: 'script', to: 'image' }])
  const stageById = new Map(stage.map((node) => [node.id, node]))
  assert.equal(stageById.get('image').x - stageById.get('script').x, width + 120)
  assert.equal(stageById.get('script').y, stageById.get('image').y)
  const mixed = layoutGraph([
    { id: 'agent', type: 'agent' },
    { id: 'script', type: 'record' },
    { id: 'note', type: 'record' },
  ], [
    { from: 'agent', to: 'note', role: 'target' },
    { from: 'script', to: 'note' },
  ])
  const mixedById = new Map(mixed.map((node) => [node.id, node]))
  assert.equal(mixedById.get('note').x - mixedById.get('agent').x, width + 120)
  const stacked = [{ id: 'a', type: 'record', x: 10, y: 10 }, { id: 'b', type: 'record', x: 10, y: 10 }]
  separateNodes(stacked)
  assert.ok(stacked[1].y >= stacked[0].y + nodeSize(stacked[0]).height + 32)
})
