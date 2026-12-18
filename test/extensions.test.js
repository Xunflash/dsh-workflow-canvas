import assert from 'node:assert/strict'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds, blankNode, contentStamp, executionPlan, getAgentRole, getNodeType, keepServerGeneration, nodeInputHash, normalizeNode, normalizeProject, openTargetEdges, parseNodeDraft, readersOf, sourceStampOf, splitAgentNodes } from '../src/logic.js'
import { resolveNodeType } from '../src/node-types.js'

test('custom node defaults and data survive normalization and plugin retirement', () => {
  const extensions = createExtensions()
  const remove = extensions.registerNodeType({ id: 'ext-narration', group: 'text', defaults: { prompt: 'Narrate', data: { voice: 'calm' } } })
  try {
    const node = normalizeNode({ id: 'narration-node', type: 'ext-narration' })
    assert.equal(node.prompt, 'Narrate')
    assert.deepEqual(node.data, { voice: 'calm' })
    assert.equal(node.context.session, 'fresh')
    assert.equal(getNodeType(node.type).executor, 'text')
    assert.deepEqual(parseNodeDraft('{"body":"Narration"}', node.type), { body: 'Narration', verdict: 'revise' })
    remove()
    assert.equal(getNodeType(node.type).addable, false)
    assert.deepEqual(normalizeNode(node).data, { voice: 'calm' })
  } finally { remove() }
})

test('a missing plugin does not change the node type or its structured data', () => {
  const node = normalizeNode({ id: 'missing-plugin', type: 'unloaded-transform', data: { result: [1, { valid: true }] } })
  assert.equal(node.type, 'unloaded-transform')
  assert.deepEqual(node.data, { result: [1, { valid: true }] })
  const project = { nodes: [node], edges: [] }
  assert.deepEqual(executionPlan(project, node.id), { ok: false, error: 'unknown-node-type', detail: 'unloaded-transform' })
  assert.deepEqual(autoReadyIds(project), [])
  assert.equal(createExtensions().nodeExecutor(node.type, project), null)
  assert.equal(node.type, 'unloaded-transform')
  assert.deepEqual(node.data, { result: [1, { valid: true }] })
})

test('plugin disposal blocks a project without declarations instead of selecting its generic text handler', () => {
  const extensions = createExtensions()
  const id = 'ext-disposed-text'
  const defaults = { prompt: 'Keep installed defaults', data: { voice: 'original' } }
  const removeType = extensions.registerNodeType({ id, group: 'text', autoRun: true, defaults })
  const original = () => ({ ok: true, body: 'Installed behavior' })
  const generic = () => { assert.fail('A retired plugin must not select generic text behavior') }
  const removeOriginal = extensions.registerNodeExecutor(id, original)
  const removeGeneric = extensions.registerNodeExecutor('text', generic)
  try {
    const project = normalizeProject({ nodes: [{ id: 'source', type: id }] })
    assert.equal(project.nodeTypes, undefined)
    assert.equal(extensions.nodeExecutor(id, project), original)
    assert.deepEqual(autoReadyIds(project), ['source'])
    removeOriginal()
    removeType()
    assert.equal(getNodeType(id).addable, false)
    assert.deepEqual(getNodeType(id).defaults, defaults)
    assert.deepEqual(normalizeNode({ type: id }).data, defaults.data)
    assert.equal(normalizeNode({ type: id }).prompt, defaults.prompt)
    assert.equal(resolveNodeType(id, project), undefined)
    assert.equal(extensions.nodeExecutor(id, project), null)
    assert.deepEqual(executionPlan(project, 'source'), { ok: false, error: 'unknown-node-type', detail: id })
    assert.deepEqual(autoReadyIds(project), [])
    assert.deepEqual(project.nodes[0].data, defaults.data)
    assert.equal(extensions.nodeExecutor('record'), generic)
  } finally { removeGeneric(); removeOriginal(); removeType() }
})

test('registered text nodes participate in planning and automatic execution', () => {
  const extensions = createExtensions()
  const remove = extensions.registerNodeType({ id: 'ext-summary', group: 'text' })
  try {
    const project = normalizeProject({ nodes: [{ id: 'summary', type: 'ext-summary', prompt: 'Summarize' }] })
    assert.deepEqual(executionPlan(project, 'summary').nodes.map((node) => node.id), ['summary'])
    assert.deepEqual(autoReadyIds(project), ['summary'])
    project.nodes[0].inputHash = nodeInputHash(project, project.nodes[0]).hash
    assert.deepEqual(autoReadyIds(project), [])
  } finally { remove() }
})

test('builtin groups and roles cannot be replaced with broader capabilities', () => {
  const extensions = createExtensions()
  assert.throws(() => extensions.registerNodeType({ id: 'agent', group: 'text' }), /builtin-node-group/)
  assert.throws(() => extensions.registerAgentRole({ id: 'writer', tools: ['write_file'] }), /builtin-agent-role/)
  assert.equal(getNodeType('agent').group, 'agent')
  assert.deepEqual(getAgentRole('writer').tools, ['edit_node'])
})

test('custom roles allow only bounded worker tools and preserve checked commands', () => {
  const extensions = createExtensions()
  const remove = extensions.registerAgentRole({ id: 'ext-checker', tools: ['run_check', 'bash', 'spawn_teammate', 'run_check'], instructions: 'Inspect checks.' })
  try {
    assert.deepEqual(getAgentRole('ext-checker').tools, ['edit_node', 'run_check'])
    const node = normalizeNode({ id: 'checker', type: 'agent', role: 'ext-checker', checks: ['node --test', 'rm -rf /'] })
    assert.equal(node.role, 'ext-checker')
    assert.deepEqual(node.checks, ['node --test'])
    assert.equal(extensions.describe().agentRoles.find((role) => role.id === node.role).instructions, 'Inspect checks.')
  } finally { remove() }
})

test('executor and registry cleanup can run out of registration order', () => {
  const extensions = createExtensions()
  const offTypeA = extensions.registerNodeType({ id: 'ext-cleanup', group: 'media', executable: true, executor: 'ext-engine' })
  const offTypeB = extensions.registerNodeType({ id: 'ext-cleanup', group: 'media', executable: true, executor: 'ext-engine' })
  const first = () => 'first'
  const second = () => 'second'
  const offFirst = extensions.registerNodeExecutor('ext-engine', first)
  const offSecond = extensions.registerNodeExecutor('ext-engine', second)
  assert.equal(extensions.nodeExecutor('ext-cleanup'), second)
  assert.doesNotThrow(() => JSON.stringify(extensions.describe()))
  assert.equal(JSON.stringify(extensions.describe()).includes('=>'), false)
  offTypeA()
  offFirst()
  offTypeB()
  offSecond()
  assert.equal(getNodeType('ext-cleanup').addable, false)
  assert.equal(extensions.nodeExecutor('ext-cleanup'), null)
})

test('workflow capabilities are discoverable, composable and safely retire without deleting persisted definitions', () => {
  const extensions = createExtensions()
  const runtime = { status: (project) => ({ status: project.status }), control: () => ({ ok: true }) }
  const removeA = extensions.registerWorkflowCapability({ id: 'test-review-flow', title: 'Review flow', skill: 'review-flow' }, runtime)
  const removeB = extensions.registerWorkflowCapability({ id: 'test-review-flow', title: 'Replacement review flow', skill: 'review-flow' }, runtime)
  assert.deepEqual(extensions.listWorkflowCapabilities(), [{ id: 'test-review-flow', title: 'Replacement review flow', skill: 'review-flow' }])
  assert.equal(extensions.capabilityFor({ workflowBinding: { capabilityId: 'test-review-flow' } }), runtime)
  removeA()
  assert.equal(extensions.workflowCapability('test-review-flow'), runtime)
  removeB()
  assert.equal(extensions.workflowCapability('test-review-flow'), null)
})

test('explicit context ignores hidden edits and detects selected structured data', () => {
  const project = normalizeProject({
    nodes: [
      { id: 'chosen', type: 'record', body: 'Use this', data: { count: 1 } },
      { id: 'hidden', type: 'record', body: 'Ignore this' },
      { id: 'writer', type: 'agent', body: 'Write', context: { mode: 'explicit', nodeIds: ['chosen'] } },
      { id: 'output', type: 'record' },
    ],
    edges: [{ from: 'hidden', to: 'writer', role: 'source' }, { from: 'writer', to: 'output', role: 'target' }],
  })
  const writer = project.nodes.find((node) => node.id === 'writer')
  const before = nodeInputHash(project, writer).hash
  project.nodes.find((node) => node.id === 'hidden').body = 'Changed but hidden'
  assert.equal(nodeInputHash(project, writer).hash, before)
  assert.deepEqual(readersOf(project, 'hidden'), [])
  assert.deepEqual(readersOf(project, 'chosen').map((node) => node.id), ['writer'])
  project.nodes.find((node) => node.id === 'chosen').data.count = 2
  assert.notEqual(nodeInputHash(project, writer).hash, before)
})

test('self writes stay stable but new selected context reopens a settled writer', () => {
  const project = normalizeProject({
    nodes: [
      { id: 'source', type: 'record', body: 'Version 1' },
      { id: 'hidden', type: 'record', body: 'Not selected' },
      { id: 'writer', type: 'agent', body: 'Write', context: { mode: 'explicit', nodeIds: ['source', 'output'] } },
      { id: 'output', type: 'record', body: 'My output', status: 'done' },
    ],
    edges: [{ from: 'writer', to: 'output', role: 'target' }, { from: 'hidden', to: 'writer', role: 'source' }],
  })
  const writer = project.nodes.find((node) => node.id === 'writer')
  const edge = project.edges[0]
  edge.verdict = 'pass'
  edge.selfStamp = contentStamp(project.nodes.find((node) => node.id === 'output'))
  edge.sourceStamp = sourceStampOf(project, writer.id)
  edge.readHash = nodeInputHash(project, writer).hash
  assert.deepEqual(openTargetEdges(project, writer), [])
  project.nodes.find((node) => node.id === 'hidden').body = 'Hidden changed'
  assert.deepEqual(openTargetEdges(project, writer), [])
  project.nodes.find((node) => node.id === 'source').body = 'Version 2'
  assert.equal(openTargetEdges(project, writer).length, 1)
})

test('a settled self write cannot hide subsequent target input configuration changes', () => {
  for (const includeTarget of [false, true]) {
    const project = normalizeProject({ nodes: [
      { id: 'writer', type: 'agent', body: 'Write using target configuration', context: { includeTarget } },
      { id: 'result', type: 'record', body: 'Generated output', data: { format: 'json' }, status: 'done' },
    ], edges: [{ from: 'writer', to: 'result', role: 'target' }] })
    const [writer, output] = project.nodes
    project.edges[0].selfStamp = contentStamp(output)
    const before = nodeInputHash(project, writer).hash
    output.data.format = 'text'
    assert.notEqual(nodeInputHash(project, writer).hash, before)
  }
})

test('custom media configuration data invalidates input hashes', () => {
  const project = normalizeProject({
    nodeTypes: [
      { id: 'custom-image', group: 'media', executor: 'skill-script', script: { skill: 'demo', name: 'run.mjs' } },
      { id: 'custom-video', group: 'media', executor: 'skill-script', script: { skill: 'demo', name: 'run.mjs' } },
    ],
    nodes: [
      { id: 'image', type: 'custom-image', prompt: 'Generate image', data: { n: 1, quality: 'high' } },
      { id: 'video', type: 'custom-video', prompt: 'Generate video', data: { referenceAudios: ['https://example.invalid/voice-a.mp3'] } },
    ],
  })
  const [image, video] = project.nodes
  let before = nodeInputHash(project, image).hash
  image.data.n = 2
  assert.notEqual(nodeInputHash(project, image).hash, before)
  before = nodeInputHash(project, image).hash
  image.data.quality = 'low'
  assert.notEqual(nodeInputHash(project, image).hash, before)
  before = nodeInputHash(project, video).hash
  video.data.referenceAudios = ['https://example.invalid/voice-b.mp3']
  assert.notEqual(nodeInputHash(project, video).hash, before)
})

test('split workers copy tasks, context, role and independent custom data', () => {
  const project = normalizeProject({ nodes: [
    { id: 'template', type: 'agent', body: 'Keep this task', role: 'developer', checks: ['node --test'], dispatch: 'split', context: { mode: 'none' }, data: { nested: { value: 1 } } },
    { id: 'output-a', type: 'record' }, { id: 'output-b', type: 'record' },
  ], edges: [{ from: 'template', to: 'output-a', role: 'target' }, { from: 'template', to: 'output-b', role: 'target' }] })
  const result = splitAgentNodes(project, 'template')
  const workers = result.project.nodes.filter((node) => node.templateId === 'template')
  assert.equal(workers.length, 2)
  assert.equal(workers[0].body, 'Keep this task')
  assert.equal(workers[0].context.mode, 'none')
  assert.equal(workers[0].role, 'developer')
  assert.deepEqual(workers[0].checks, ['node --test'])
  workers[0].data.nested.value = 2
  assert.equal(workers[1].data.nested.value, 1)
})

test('workflow execution history survives project normalization', () => {
  const project = normalizeProject({ workflow: { enabled: true, maxRounds: 4 }, events: [{ id: 'event', kind: 'run', message: 'started' }], diagnostics: [{ id: 'issue', message: 'tool failed' }] })
  assert.equal(project.workflow.enabled, true)
  assert.equal(project.workflow.maxRounds, 4)
  assert.equal(project.events[0].message, 'started')
  assert.equal(project.diagnostics[0].message, 'tool failed')
  assert.equal(blankNode('record').context.includeTarget, false)
})

test('structured outputs roundtrip, remain server-owned, and invalidate only downstream inputs', () => {
  const project = normalizeProject({ nodes: [
    { id: 'producer', type: 'unloaded-json', prompt: 'Produce JSON', data: { input: 1 }, output: { answer: 42 }, context: { includeTarget: true } },
    { id: 'consumer', type: 'agent', body: 'Consume JSON' },
  ], edges: [{ from: 'producer', to: 'consumer', role: 'source' }] })
  const producer = project.nodes[0]
  const consumer = project.nodes[1]
  assert.deepEqual(normalizeNode(producer).output, { answer: 42 })
  assert.deepEqual(normalizeNode({ ...producer, output: [{ answer: 42 }] }).output, [{ answer: 42 }])
  const ownHash = nodeInputHash(project, producer).hash
  const downstreamHash = nodeInputHash(project, consumer).hash
  producer.output.answer = 43
  assert.equal(nodeInputHash(project, producer).hash, ownHash)
  assert.notEqual(nodeInputHash(project, consumer).hash, downstreamHash)
  const incoming = normalizeProject({ ...project, nodes: [{ ...producer, output: { stale: true }, data: { input: 2 } }] })
  keepServerGeneration(project, incoming)
  assert.deepEqual(incoming.nodes[0].output, { answer: 43 })
  assert.deepEqual(incoming.nodes[0].data, { input: 2 })
})

test('upstream media artifacts participate in downstream input hashes when upstream is enabled', () => {
  const project = normalizeProject({
    nodeTypes: [
      { id: 'custom-image', group: 'media', executor: 'skill-script', script: { skill: 'demo', name: 'run.mjs' } },
      { id: 'custom-video', group: 'media', executor: 'skill-script', script: { skill: 'demo', name: 'run.mjs' } },
    ],
    nodes: [
      { id: 'reference', type: 'record', prompt: 'Same caption', status: 'done', media: { id: 'reference-image-0001', kind: 'image' } },
      { id: 'picture', type: 'custom-image', prompt: 'Edit the image', useUpstream: true },
      { id: 'video', type: 'custom-video', prompt: 'Animate the image', useUpstream: true },
      { id: 'independent', type: 'custom-image', prompt: 'Ignore references', useUpstream: false },
    ],
    edges: ['picture', 'video', 'independent'].map((id) => ({ from: 'reference', to: id, role: 'source' })),
  })
  const hashes = project.nodes.map((node) => nodeInputHash(project, node).hash)
  project.nodes[0].media.id = 'reference-image-0002'
  assert.notEqual(nodeInputHash(project, project.nodes[1]).hash, hashes[1])
  assert.notEqual(nodeInputHash(project, project.nodes[2]).hash, hashes[2])
  assert.equal(nodeInputHash(project, project.nodes[3]).hash, hashes[3])
})

test('explicit context adds execution dependencies and waits for selected in-flight sources', () => {
  const project = normalizeProject({ nodes: [
    { id: 'source', type: 'record', body: 'In-flight input', status: 'generating' },
    { id: 'worker', type: 'agent', body: 'Wait for selected input', context: { mode: 'explicit', nodeIds: ['source'] } },
    { id: 'result', type: 'record' },
  ], edges: [{ from: 'worker', to: 'result', role: 'target' }] })
  assert.deepEqual(executionPlan(project, 'worker').nodes.map((node) => node.id), ['source', 'worker'])
  assert.deepEqual(autoReadyIds(project), [])
  project.nodes[0].status = 'done'
  assert.deepEqual(autoReadyIds(project), ['worker'])
  project.nodes[1].context = { mode: 'none' }
  project.edges.push({ from: 'source', to: 'worker', role: 'source' })
  assert.deepEqual(executionPlan(project, 'worker').nodes.map((node) => node.id), ['source', 'worker'])
})

test('missing explicit sources and implicit context cycles fail planning', () => {
  const project = normalizeProject({ nodes: [
    { id: 'first', type: 'agent', context: { mode: 'explicit', nodeIds: ['missing'] } },
    { id: 'second', type: 'agent', context: { mode: 'explicit', nodeIds: ['first'] } },
  ] })
  assert.equal(executionPlan(project, 'first').error, 'no-node-context')
  project.nodes[0].context.nodeIds = ['second']
  assert.equal(executionPlan(project, 'first').error, 'cycle')
  project.nodes[0].context.excludeNodeIds = ['second']
  assert.equal(executionPlan(project, 'first').ok, true)
})

test('session evidence and context manifests survive normalization without requiring messages', () => {
  const node = normalizeNode({ type: 'agent', runs: [
    { sessionId: 'failed-session', error: 'Tool failed', status: 'error', contextManifest: { hash: 'selected-context', sources: [{ id: 'source' }] }, errors: [{ name: 'write_file', message: 'Rejected' }], messages: [] },
    { sessionId: 'long-session', messages: [{ role: 'assistant', text: 'x'.repeat(20000) }] },
  ] })
  assert.equal(node.runs.length, 2)
  assert.equal(node.runs[0].contextManifest.hash, 'selected-context')
  assert.equal(node.runs[0].error, 'Tool failed')
  assert.equal(node.runs[0].errors[0].name, 'write_file')
  assert.equal(node.runs[1].messages[0].text.length, 16000)
})
