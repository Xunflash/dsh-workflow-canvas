import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { autoReadyIds, connectNodes, nodeInputHash, normalizeProject } from '../src/logic.js'
import { getAgentRole, listAgentRoles } from '../src/node-types.js'
import { layoutGraph, nodeSize, separateNodes } from '../src/canvas/layout.js'
import { validateGraphTypes } from '../src/canvas/graph-types.js'
import { normalizeDeclarativeSpec } from '../src/canvas/declarative-node.js'
import { compileAgentContext } from '../src/runtime/context.js'
import { activityPreview, updateStreamPreview } from '../src/runtime/stream-preview.js'
import { validateProjectConfig } from '../src/workflow/templates.js'
import { exportOrchestration, readOrchestration } from '../src/workflow/orchestration.js'

const template = JSON.parse(readFileSync(new URL('../templates/html-delivery.orchestration.json', import.meta.url), 'utf8'))

function disjoint(nodes, definitions = []) {
  const visible = nodes.filter((node) => !node.templateId)
  for (const [index, left] of visible.entries()) for (const right of visible.slice(index + 1)) {
    const first = nodeSize(left, definitions)
    const second = nodeSize(right, definitions)
    assert.ok(left.x + first.width + 31 <= right.x || right.x + second.width + 31 <= left.x
      || left.y + first.height + 31 <= right.y || right.y + second.height + 31 <= left.y, `${left.id} overlaps ${right.id}`)
  }
}

test('layout is deterministic, idempotent and nonoverlapping across bounded DAGs with feedback, folders and video cards', () => {
  for (let mask = 0; mask < 64; mask += 1) {
    const nodes = Array.from({ length: 7 }, (_, index) => ({ id: `node${index}`, type: index % 3 ? 'agent' : 'custom-video', x: index * 7, y: 0, folderId: index % 2 ? 'folder' : '' }))
    nodes.push({ id: 'folder', type: 'folder' })
    const edges = Array.from({ length: 6 }, (_, index) => mask & 1 << index ? { from: `node${index}`, to: `node${index + 1}`, role: index % 2 ? 'source' : 'target' } : null).filter(Boolean)
    edges.push({ from: 'node6', to: 'node0', role: 'feedback' })
    const definitions = [{ id: 'custom-video', group: 'media', executor: 'video' }]
    const layout = layoutGraph(nodes, edges, definitions)
    disjoint(layout, definitions)
    assert.deepEqual(layoutGraph(layout, edges, definitions), layout)
    const reverse = new Map(layoutGraph([...nodes].reverse(), [...edges].reverse(), definitions).map((node) => [node.id, node]))
    for (const node of layout) assert.deepEqual(reverse.get(node.id), node)
    const byId = new Map(layout.map((node) => [node.id, node]))
    for (const edge of edges.filter((edge) => edge.role !== 'feedback')) assert.ok(byId.get(edge.to).x > byId.get(edge.from).x)
  }
})

test('layout keeps writer/output input backlinks finite and separates manual collisions without resetting distant positions', () => {
  const nodes = [{ id: 'agent', type: 'agent', x: 50, y: 50 }, { id: 'output', type: 'video', x: 50, y: 50 }, { id: 'distant', type: 'record', x: -800, y: -500 }]
  separateNodes(nodes)
  disjoint(nodes)
  assert.deepEqual([nodes[2].x, nodes[2].y], [-800, -500])
  const laid = layoutGraph(nodes, [{ from: 'agent', to: 'output', role: 'target' }, { from: 'output', to: 'agent', role: 'source' }])
  assert.ok(laid[1].x > laid[0].x)
  disjoint(laid)
})

test('portable authoring template retains rich cards, typed edges and scoped roles through normalization and export/import', () => {
  const read = readOrchestration(template)
  assert.equal(read.ok, true)
  assert.equal(validateProjectConfig(read).ok, true)
  const project = normalizeProject(read, [], { layoutMissing: true })
  assert.equal(project.edges.find((edge) => edge.type === 'deliver').role, 'target')
  assert.equal(project.edges.find((edge) => edge.type === 'improve').role, 'feedback')
  disjoint(project.nodes, project.nodeTypes)
  const role = getAgentRole('experience-auditor', project)
  assert.ok(role.tools.includes('read_image'))
  assert.equal(role.tools.includes('write_file'), false)
  assert.equal(getAgentRole('experience-auditor'), undefined)
  assert.ok(listAgentRoles(project).some((item) => item.id === 'html-builder'))
  const restored = normalizeProject(readOrchestration(exportOrchestration(project)), [])
  for (const key of ['edgeTypes', 'agentRoles']) assert.deepEqual(restored[key], project[key])
  const declared = (types) => types.map(({ admitted, ...type }) => type)
  assert.deepEqual(declared(restored.nodeTypes), declared(project.nodeTypes))
  assert.deepEqual(restored.edges.map(({ type, role }) => [type, role]), project.edges.map(({ type, role }) => [type, role]))
  const ready = autoReadyIds(project, { runMode: 'auto', paused: false })
  assert.ok(ready.includes('planner'))
  assert.equal(ready.includes('builder'), false)
  assert.equal(ready.includes('auditor'), false)
  const typed = connectNodes(project, 'plan', 'auditor', undefined, { type: 'design-input' })
  assert.equal(typed.ok, true)
  assert.equal(typed.project.edges.find((edge) => edge.from === 'plan' && edge.to === 'auditor').type, 'design-input')
  assert.equal(connectNodes(project, 'plan', 'auditor', 'target', { type: 'design-input' }).error, 'edge-type-mismatch')
})

test('importing frozen host arguments applies config defaults without mutating the submitted graph', () => {
  const original = structuredClone(template)
  const configurable = original.nodes.find((node) => node.type === original.nodeTypes[0].id)
  configurable.data = { audience: 'Default-open user' }
  const withoutData = original.nodes.find((node) => node.type === 'agent')
  delete withoutData.data
  const before = structuredClone(original)
  const freeze = (value) => {
    if (!value || typeof value !== 'object') return value
    for (const nested of Object.values(value)) freeze(nested)
    return Object.freeze(value)
  }
  const parsed = readOrchestration(freeze(original))
  assert.equal(parsed.ok, true)
  assert.equal(validateProjectConfig(parsed).ok, true)
  assert.deepEqual(original, before)
  assert.equal(Object.hasOwn(withoutData, 'data'), false)
  const normalized = normalizeProject(parsed)
  assert.equal(normalized.nodes.find((node) => node.id === configurable.id).data.audience, 'Default-open user')
  assert.ok(normalized.nodes.every((node) => node.data && typeof node.data === 'object'))
  assert.equal(readOrchestration(exportOrchestration(normalized)).ok, true)
})

test('invalid roles and edge declarations fail admission, and changing scoped instructions invalidates execution hashes', () => {
  for (const mutate of [
    (graph) => { graph.agentRoles[0].tools = ['write_file'] },
    (graph) => { graph.agentRoles[0].base = 'invented' },
    (graph) => { graph.agentRoles[0].id = 'developer' },
    (graph) => { graph.agentRoles[0].id = null },
    (graph) => { graph.edgeTypes[0].id = ['valid-but-not-text'] },
    (graph) => { graph.edgeTypes[0].role = 'hidden-gate' },
    (graph) => { graph.edgeTypes[0].accent = 'url(javascript:alert(1))' },
    (graph) => { graph.edges[0].role = 'target' },
    (graph) => { graph.edges[0].type = 'missing' },
  ]) {
    const invalid = structuredClone(template)
    mutate(invalid)
    assert.equal(readOrchestration(invalid).ok, false)
    assert.equal(validateGraphTypes(invalid, getAgentRole).ok, false)
  }
  const project = normalizeProject(readOrchestration(template))
  const worker = project.nodes.find((node) => node.id === 'builder')
  const before = nodeInputHash(project, worker).hash
  project.agentRoles.find((role) => role.id === worker.role).instructions += ' Require a fresh default-open screenshot.'
  assert.notEqual(nodeInputHash(project, worker).hash, before)
})

test('rich card declarations use safe bounded paths and accept image, mindmap, code and conversation presentations', () => {
  for (const display of ['image', 'mindmap', 'code']) {
    const result = normalizeDeclarativeSpec({ card: { version: 1, layout: 'stack', fields: [{ label: 'Content', path: ['data', 'content'], display }] } })
    assert.equal(result.ok, true)
  }
  assert.equal(normalizeDeclarativeSpec({ card: { version: 1, layout: 'conversation', fields: [] } }).ok, true)
  assert.equal(normalizeDeclarativeSpec({ card: { version: 1, layout: 'conversation', javascript: 'alert(1)', fields: [] } }).ok, false)
})

test('changing inputs retain a byte-identical task/skill prefix, deduplicate methods and bound each source with visible truncation', () => {
  const agent = { id: 'worker', type: 'agent', body: 'Analyze both sources.', context: { maxChars: 16000, maxSourceChars: 2000 } }
  const source = { id: 'large', type: 'record', body: 'large content '.repeat(5000) }
  const project = { nodes: [agent, source, { id: 'small', type: 'record', body: 'Important second source' }], edges: [{ from: 'large', to: 'worker', role: 'source' }, { from: 'small', to: 'worker', role: 'source' }] }
  const method = { name: 'analyze', checksum: 'fixed', body: 'Reusable method '.repeat(40) }
  const first = compileAgentContext(project, agent, [method, method])
  assert.equal(first.manifest.skills.length, 1)
  assert.equal(first.manifest.budget.deduplicatedChars, method.body.length)
  assert.equal(first.manifest.sources[0].truncated, true)
  assert.equal(first.manifest.sources[0].includedChars, 2000)
  assert.match(first.packet, /Important second source/)
  source.body = 'Changed input'
  const second = compileAgentContext(project, agent, [method])
  assert.equal(second.manifest.cache.prefixHash, first.manifest.cache.prefixHash)
  assert.equal(second.packet.slice(0, second.manifest.cache.prefixChars), first.packet.slice(0, first.manifest.cache.prefixChars))
  assert.notEqual(second.manifest.hash, first.manifest.hash)
  assert.ok(first.packet.length < 16000)
})

test('stream previews track visible text only, reset between attempts and never retain abandoned or cancelled chunks', () => {
  const target = { active: true }
  const node = { id: 'worker', status: 'generating' }
  const live = { target, sessionId: 'child' }
  updateStreamPreview(target, { type: 'start', attemptId: 'one' })
  updateStreamPreview(target, { type: 'chunk', attemptId: 'one', chunk: { type: 'reasoning-delta', text: 'private reasoning' } })
  updateStreamPreview(target, { type: 'chunk', attemptId: 'one', chunk: { type: 'text-delta', text: 'Visible ' } })
  updateStreamPreview(target, { type: 'chunk', attemptId: 'one', chunk: { type: 'text-delta', text: 'reply' } })
  assert.deepEqual(activityPreview(node, live), { id: 'worker', status: 'generating', sessionId: 'child', text: 'Visible reply', streaming: true })
  updateStreamPreview(target, { type: 'start', attemptId: 'two' })
  updateStreamPreview(target, { type: 'chunk', attemptId: 'one', chunk: { type: 'text-delta', text: 'stale' } })
  updateStreamPreview(target, { type: 'chunk', attemptId: 'two', chunk: { type: 'text-delta', text: 'x'.repeat(5000) } })
  assert.equal(activityPreview(node, live).text.length, 2400)
  updateStreamPreview(target, { type: 'end', attemptId: 'two', outcome: { kind: 'abandoned' } })
  assert.equal(activityPreview(node, live).text, '')
  target.active = false
  updateStreamPreview(target, { type: 'chunk', attemptId: 'two', chunk: { type: 'text-delta', text: 'late' } })
  assert.equal(activityPreview(node, live, [{ role: 'assistant', text: 'Durable reply' }]).text, 'Durable reply')
})

test('large identical output and body strings share a source-local reference without removing dependency provenance', () => {
  const body = 'Evidence text '.repeat(300)
  const source = { id: 'source', type: 'record', body, output: { summary: body } }
  const agent = { id: 'worker', type: 'agent', body: 'Read evidence' }
  const project = { nodes: [source, agent], edges: [{ from: source.id, to: agent.id, role: 'source' }] }
  const compiled = compileAgentContext(project, agent)
  assert.equal(compiled.packet.split(body).length - 1, 1)
  assert.match(compiled.packet, /"\$contextRef":"\$\.slots\[0\]\.text"/)
  assert.ok(compiled.manifest.budget.deduplicatedChars > 3800)
  assert.equal(compiled.manifest.sources[0].id, source.id)
  assert.equal(compiled.manifest.sources[0].truncated, false)
  assert.equal(source.output.summary, body)
})
