import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds, blankProject, normalizeProject } from '../src/logic.js'
import { getAgentRole } from '../src/node-types.js'
import { exportOrchestration, nodesWithLead, readOrchestration } from '../src/workflow/orchestration.js'
import { createTemplateController, validateProjectConfig } from '../src/workflow/templates.js'

function workerGraph(role) {
  return { kind: 'theater-orchestration', version: 1,
    nodes: [{ id: 'worker', type: 'agent', role, body: 'Inspect the source file.' }, { id: 'result', type: 'record' }],
    edges: [{ from: 'worker', to: 'result', role: 'target' }] }
}

function harness(graph) {
  const extensions = createExtensions()
  extensions.registerWorkflowTemplate({ id: 'admission-example' }, () => structuredClone(graph))
  const data = { projects: {}, activeProjectId: '' }
  const scheduled = []
  const controller = createTemplateController({ extensions, enqueue: (task) => task(),
    canvasFor: () => ({ snapshot: async () => data, async update(apply) { apply(data); return data } }),
    stateBody: (current) => ({ ok: true, project: current.projects[current.activeProjectId] }),
    makeProject: blankProject, normalizeProject, authorize: () => true, schedule: (...args) => scheduled.push(args) })
  return { extensions, data, scheduled, instantiate: () => controller.instantiateTemplate('admission-example', {}, 'owner') }
}

test('exported custom roles fail admission in a fresh registry without losing their identity', () => {
  const extensions = createExtensions()
  const remove = extensions.registerAgentRole({ id: 'portable-auditor', tools: ['read_file'], instructions: 'Inspect the actual file.' })
  try {
    const exported = exportOrchestration(normalizeProject(workerGraph('portable-auditor')))
    const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { readFileSync } from 'node:fs';
      import { normalizeProject } from './src/logic.js';
      import { readOrchestration } from './src/workflow/orchestration.js';
      import { validateProjectConfig } from './src/workflow/templates.js';
      const parsed = readOrchestration(JSON.parse(readFileSync(0, 'utf8')));
      const normalized = normalizeProject(parsed);
      console.log(JSON.stringify({ checked: validateProjectConfig(parsed, true, []),
        normalizedCheck: validateProjectConfig(normalized, true, []), role: normalized.nodes[0].role }));
    `], { cwd: new URL('../', import.meta.url), input: JSON.stringify(exported), encoding: 'utf8' }))
    for (const checked of [result.checked, result.normalizedCheck]) {
      assert.equal(checked.ok, false)
      assert.equal(checked.error, 'agent-role-unavailable')
      assert.equal(checked.nodeId, 'worker')
      assert.equal(checked.role, 'portable-auditor')
    }
    assert.equal(result.role, 'portable-auditor')
    assert.equal(exported.nodes[0].role, 'portable-auditor')
  } finally { remove() }
})

test('missing and retired roles reject templates before saving and registered roles recover admission', async () => {
  const source = workerGraph('admission-auditor')
  const before = structuredClone(source)
  const instance = harness(source)
  const missing = await instance.instantiate()
  assert.equal(missing.error, 'agent-role-unavailable')
  assert.equal(missing.role, 'admission-auditor')
  assert.deepEqual(instance.data.projects, {})
  assert.deepEqual(instance.scheduled, [])
  const remove = instance.extensions.registerAgentRole({ id: 'admission-auditor', tools: ['read_file'], instructions: 'Read before reviewing.' })
  try {
    const created = await instance.instantiate()
    assert.equal(created.ok, true, JSON.stringify(created))
    const worker = created.project.nodes.find((node) => node.id === 'worker')
    assert.equal(worker.role, source.nodes[0].role)
    assert.deepEqual(getAgentRole(worker.role).tools, ['edit_node', 'read_file'])
    assert.equal(getAgentRole(worker.role).instructions, 'Read before reviewing.')
    assert.deepEqual(autoReadyIds(created.project), ['worker'])
    remove()
    assert.equal((await instance.instantiate()).error, 'agent-role-unavailable')
    assert.equal(Object.keys(instance.data.projects).length, 1)
    assert.equal(instance.scheduled.length, 1)
    assert.deepEqual(source, before)
  } finally { remove() }
})

test('omitted and builtin roles retain their existing admission behavior', () => {
  for (const role of [undefined, '', 'writer', 'planner', 'reviewer', 'runner', 'developer']) {
    const parsed = readOrchestration(workerGraph(role))
    assert.equal(validateProjectConfig(parsed, true, []).ok, true)
    assert.equal(normalizeProject(parsed).nodes[0].role, role || 'writer')
  }
})

test('missing skill sources and unrelated endpoints cannot be restored as leads', async () => {
  const cases = [
    { nodes: [], edges: [{ from: 'missing-skill', to: 'worker', role: 'skill' }] },
    { nodes: [{ id: 'existing-lead', type: 'lead' }], edges: [{ from: 'missing-skill', to: 'existing-lead', role: 'skill' }] },
    { nodes: [], edges: [{ from: 'worker', to: 'missing-target', role: 'skill' }] },
    { nodes: [{ id: 'method', type: 'skill' }], edges: [{ from: 'method', to: 'missing-target', role: 'source' }] },
    { nodes: [{ id: 'method', type: 'skill' }], edges: [{ from: 'method', to: 'missing-target', role: 'skill' }, { from: 'missing-target', to: 'worker', role: 'source' }] },
    { nodes: [{ id: 'existing-lead', type: 'lead' }, { id: 'method', type: 'skill' }], edges: [{ from: 'method', to: 'missing-target', role: 'skill' }] },
  ]
  for (const extra of cases) {
    const source = workerGraph('writer')
    source.nodes.push(...extra.nodes)
    source.edges.push(...extra.edges)
    const parsed = readOrchestration(source)
    assert.equal(validateProjectConfig(parsed, true, []).error, 'edge-node-missing')
    assert.deepEqual(nodesWithLead(parsed.nodes, parsed.edges), parsed.nodes)
    const instance = harness(source)
    assert.equal((await instance.instantiate()).error, 'edge-node-missing')
    assert.deepEqual(instance.data.projects, {})
    assert.deepEqual(instance.scheduled, [])
  }
})

test('exported skill-to-lead relations survive template admission and another export', async () => {
  const original = workerGraph('writer')
  original.nodes.push({ id: 'original-root', type: 'lead' }, { id: 'method', type: 'skill', title: 'custom-method', body: 'Plan carefully.' })
  original.edges.push({ id: 'method-to-root', from: 'method', to: 'original-root', role: 'skill' })
  const exported = exportOrchestration(normalizeProject(original))
  assert.equal(exported.nodes.some((node) => node.type === 'lead'), false)
  const parsed = readOrchestration(exported)
  assert.equal(validateProjectConfig(parsed, true, []).ok, true)
  const restored = nodesWithLead(parsed.nodes, parsed.edges)
  assert.deepEqual(restored.filter((node) => node.type === 'lead').map((node) => node.id), ['original-root'])
  const instance = harness(exported)
  const created = await instance.instantiate()
  assert.equal(created.ok, true, JSON.stringify(created))
  assert.deepEqual(created.project.nodes.filter((node) => node.type === 'lead').map((node) => node.id), ['original-root'])
  assert.deepEqual(exportOrchestration(created.project).edges.find((edge) => edge.id === 'method-to-root'), exported.edges.find((edge) => edge.id === 'method-to-root'))
  assert.equal(instance.scheduled.length, 1)
  assert.equal(parsed.nodes.some((node) => node.type === 'lead'), false)
})
