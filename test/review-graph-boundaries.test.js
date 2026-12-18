import assert from 'node:assert/strict'
import test from 'node:test'
import { autoReadyIds, contentStamp, finishedOutput, nodeInputHash, normalizeProject, reviewRun, skillNamesOn, splitAgentNodes, targetInputHash, teamsFor } from '../src/logic.js'
import { registerNodeTypeScoped } from '../src/node-types.js'
import { executeDeclarativeBehavior } from '../src/canvas/declarative-node.js'
import { advanceGraphLoop } from '../src/workflow/graph-loop-runtime.js'
import { compileAgentContext } from '../src/runtime/context.js'
import { exportOrchestration, readOrchestration } from '../src/workflow/orchestration.js'
import { captureRoundFeedback } from '../src/workflow/round-feedback.js'

test('an expanded split producer waits for all child artifacts even on a fresh replay', () => {
  const graph = normalizeProject({ nodes: [{ id: 'parent', type: 'agent', dispatch: 'split' }, { id: 'consumer', type: 'agent' },
    ...['first', 'second', 'result'].map((id) => ({ id, type: 'record' }))], edges: [{ from: 'parent', to: 'first', role: 'target' },
    { from: 'parent', to: 'second', role: 'target' }, { from: 'parent', to: 'consumer', role: 'source' }, { from: 'consumer', to: 'result', role: 'target' }] })
  const split = splitAgentNodes(graph, 'parent').project
  split.nodes[0].status = 'done'
  for (const project of [split, normalizeProject(readOrchestration(exportOrchestration(split)))]) {
    const children = project.nodes.filter((node) => node.templateId === 'parent')
    assert.equal(children.length, 2)
    for (const child of children) {
      assert.equal(autoReadyIds(project).includes('consumer'), false)
      child.status = 'done'
      const target = project.edges.find((edge) => edge.role === 'target' && edge.from === child.id).to
      Object.assign(project.nodes.find((node) => node.id === target), { status: 'done', body: `Written ${target}` })
    }
    assert.equal(autoReadyIds(project).includes('consumer'), true)
    const { packet } = compileAgentContext(project, project.nodes.find((node) => node.id === 'consumer'))
    assert.match(packet, /Written first/)
    assert.match(packet, /Written second/)
  }
})

test('a settled high-priority write in a graph loop releases the next writer', () => {
  const project = normalizeProject({ nodes: [{ id: 'high', type: 'agent' }, { id: 'low', type: 'agent' }, { id: 'shared', type: 'record' }],
    edges: [{ from: 'high', to: 'shared', role: 'target', priority: 10 }, { from: 'low', to: 'shared', role: 'target' }], workflow: { enabled: true, mode: 'loop', status: 'running' } })
  assert.deepEqual(autoReadyIds(project), ['high'])
  const [high, , target] = project.nodes
  Object.assign(high, { status: 'error', error: 'child-fault', resumeAt: new Date(Date.now() + 30000).toISOString() })
  assert.deepEqual(autoReadyIds(project), [])
  Object.assign(target, { status: 'done', body: 'First result' })
  Object.assign(project.edges[0], { verdict: 'revise', selfStamp: contentStamp(target) })
  Object.assign(high, { status: 'done', inputHash: nodeInputHash(project, high).hash })
  project.edges[0].targetHash = targetInputHash(project, high, target.id)
  assert.deepEqual(autoReadyIds(project), ['low'])
  project.workflow.enabled = false
  assert.deepEqual(autoReadyIds(project), ['low'])
})

test('a channel membership link needs no result and frozen targets accept no writer', () => {
  const off = registerNodeTypeScoped({ id: 'team-action', group: 'config', autoRun: true, executor: 'team-action' })
  try {
    const project = normalizeProject({ workflow: { enabled: true, mode: 'loop', status: 'running', maxRounds: 1 }, nodes: [
      { id: 'action', type: 'team-action', status: 'done' }, { id: 'team', type: 'team' }, { id: 'writer', type: 'agent' }, { id: 'fixed', type: 'record', frozen: true, body: 'Immutable' }],
    edges: [{ from: 'action', to: 'team', role: 'source' }, { from: 'writer', to: 'fixed', role: 'target' }] })
    project.nodes[0].inputHash = nodeInputHash(project, project.nodes[0]).hash
    assert.deepEqual(autoReadyIds(project), [])
    assert.equal(advanceGraphLoop(project).transition, 'complete')
  } finally { off() }
})

test('a bound capability exports reusable limits and discards runtime phase', () => {
  const settings = { managed: true, concurrency: 1, retryLimit: 2 }
  const project = normalizeProject({ workflowBinding: { capabilityId: 'custom-policy' }, capabilityState: { ...settings, phase: 'previous-run' } })
  assert.deepEqual(readOrchestration(exportOrchestration(project)).capabilityState, settings)
})

test('a split producer inherits team and skill bindings and releases a reader with a complete frozen sibling', () => {
  const initial = normalizeProject({ nodes: [{ id: 'split', type: 'agent', dispatch: 'split', skillMode: 'preset', collaboration: { skillNames: ['copy-editor'] } },
    { id: 'locked', type: 'record', frozen: true, body: 'Pinned' }, { id: 'work', type: 'record' }, { id: 'team', type: 'team' },
    { id: 'reader', type: 'agent' }, { id: 'end', type: 'record' }], edges: [{ from: 'split', to: 'team', role: 'source' },
    { from: 'split', to: 'locked', role: 'target' }, { from: 'split', to: 'work', role: 'target' },
    { from: 'split', to: 'reader', role: 'source' }, { from: 'reader', to: 'end', role: 'target' }] })
  const split = splitAgentNodes(initial, 'split').project
  for (const project of [split, normalizeProject(readOrchestration(exportOrchestration(split)))]) {
    const children = project.nodes.filter((node) => node.templateId === 'split')
    for (const child of children) {
      assert.deepEqual(teamsFor(project, child.id).map((team) => team.id), ['team'])
      assert.ok(skillNamesOn(project, child).includes('copy-editor'))
      assert.equal(child.skillMode, 'preset')
    }
    const writer = children.find((node) => project.edges.some((edge) => edge.from === node.id && edge.to === 'work'))
    assert.deepEqual(autoReadyIds(project), [writer.id])
    Object.assign(project.nodes.find((node) => node.id === 'work'), { status: 'done', body: 'Completed' })
    writer.status = 'done'
    writer.inputHash = nodeInputHash(project, writer).hash
    assert.ok(autoReadyIds(project).includes('reader'))
    project.nodes.find((node) => node.id === 'locked').body = ''
    assert.ok(!autoReadyIds(project).includes('reader'))
  }
})

test('ordinary priority waits for recoverable attempts within the configured retry allowance', () => {
  const project = normalizeProject({ nodes: [{ id: 'higher', type: 'agent', status: 'error', error: 'child-fault', attempts: 2, resumeAt: '2040-01-01T00:00:00Z' },
    { id: 'lower', type: 'agent' }, { id: 'result', type: 'record' }], edges: [{ from: 'higher', to: 'result', role: 'target', priority: 5 }, { from: 'lower', to: 'result', role: 'target' }] })
  assert.deepEqual(autoReadyIds(project, {}, 2, 0), [])
  assert.deepEqual(autoReadyIds(project, {}, 1, 0), ['lower'])
  assert.deepEqual(autoReadyIds(project, {}, null, Date.parse('2041-01-01')), ['higher'])
})

test('a single available slot goes to the downstream reader after a revised artifact is delivered', () => {
  const mediaType = { id: 'media-clip', group: 'media', executor: 'skill-script', autoRun: true, script: { skill: 'demo', name: 'noop.mjs' } }
  for (const type of ['media-clip', 'record']) {
    const project = normalizeProject({
      nodeTypes: type === 'media-clip' ? [mediaType] : undefined,
      nodes: [{ id: 'author', type: 'agent', status: 'done' }, { id: 'artifact', type, status: 'done',
        ...(type === 'media-clip' ? { media: { kind: 'video', id: 'synthetic-artifact-id' } } : { body: 'Ready' }) },
      { id: 'consumer', type: 'agent' }, { id: 'result', type: 'record' }],
      edges: [{ from: 'author', to: 'artifact', role: 'target', verdict: 'revise' },
        { from: 'artifact', to: 'consumer', role: 'source' }, { from: 'consumer', to: 'result', role: 'target' }],
    })
    const [writer, target] = project.nodes
    project.edges[0].selfStamp = contentStamp(target)
    writer.inputHash = nodeInputHash(project, writer).hash
    project.edges[0].targetHash = targetInputHash(project, writer, target.id)
    for (const graph of [project, normalizeProject(JSON.parse(JSON.stringify(project)))]) {
      assert.deepEqual(autoReadyIds(graph), ['consumer'])
      assert.equal(reviewRun(graph, 'consumer').nodes.at(-1).action, 'stale')
    }
  }
})

test('equal-priority writers serialize on their common target and allow unrelated targets through', () => {
  const project = normalizeProject({ nodes: [{ id: 'first', type: 'agent' }, { id: 'second', type: 'agent' }, { id: 'independent', type: 'agent' },
    { id: 'shared', type: 'record' }, { id: 'side', type: 'record' }], edges: [{ from: 'first', to: 'shared', role: 'target' },
    { from: 'second', to: 'shared', role: 'target' }, { from: 'independent', to: 'side', role: 'target' }] })
  const [first, , , shared] = project.nodes
  assert.deepEqual(autoReadyIds(project), ['first', 'independent'])
  first.status = 'generating'
  assert.deepEqual(autoReadyIds(project), ['independent'])
  Object.assign(shared, { body: 'First artifact', status: 'done' })
  Object.assign(project.edges[0], { selfStamp: contentStamp(shared), verdict: 'revise' })
  Object.assign(first, { status: 'done', inputHash: nodeInputHash(project, first).hash })
  project.edges[0].targetHash = targetInputHash(project, first, shared.id)
  assert.deepEqual(autoReadyIds(project), ['second', 'independent'])
})

test('failed transient targets wait until due and select their runnable writer', () => {
  const due = '2030-01-01T00:00:00Z'
  const mediaType = { id: 'media-clip', group: 'media', executor: 'skill-script', autoRun: true, script: { skill: 'demo', name: 'noop.mjs' } }
  for (const enabled of [false, true]) {
    const project = normalizeProject({
      workflow: { enabled, mode: 'loop', status: 'running' },
      nodeTypes: [mediaType],
      nodes: [
        { id: 'writer', type: 'agent', status: 'done' },
        { id: 'target', type: 'media-clip', status: 'error', prompt: 'Fixture', error: 'temporary-job-failure', attempts: 1, resumeAt: due },
      ],
      edges: [{ from: 'writer', to: 'target', role: 'target', verdict: 'revise' }],
    })
    const [writer, target] = project.nodes
    project.edges[0].selfStamp = contentStamp(target)
    writer.inputHash = nodeInputHash(project, writer).hash
    project.edges[0].readHash = writer.inputHash
    for (const graph of [project, normalizeProject(JSON.parse(JSON.stringify(project)))]) {
      assert.deepEqual(autoReadyIds(graph, {}, null, Date.parse(due) - 1), [])
      assert.deepEqual(autoReadyIds(graph, {}, null, Date.parse(due)), ['writer'])
      assert.equal(reviewRun(graph, 'writer').nodes.at(-1).action, 'stale')
    }
  }
})

test('image collections supply current and previous artifact references to text consumers', () => {
  const images = [{ kind: 'image', id: 'initial-image-reference' }]
  const project = normalizeProject({ workflow: { enabled: true, mode: 'loop', round: 1 }, nodes: [{ id: 'source', type: 'record', frozen: true, images }, { id: 'reader', type: 'agent' }],
    edges: [{ from: 'source', to: 'reader', role: 'source' }, { from: 'source', to: 'reader', role: 'feedback' }] })
  const [source, reader] = project.nodes
  project.workflow.previousRound = captureRoundFeedback(project)
  project.workflow.round = 2
  const hash = nodeInputHash(project, reader).hash
  const stamp = contentStamp(source)
  source.images[0].id = 'changed-image-reference'
  const { packet } = compileAgentContext(project, reader)
  assert.match(packet, /initial-image-reference/)
  assert.match(packet, /changed-image-reference/)
  assert.notEqual(nodeInputHash(project, reader).hash, hash)
  assert.notEqual(contentStamp(source), stamp)
})

test('frozen media references survive a fresh graph while an empty terminal media result stays open', () => {
  for (const kind of ['image', 'video']) {
    const type = `declared-${kind}`
    const project = normalizeProject({
      nodeTypes: [{ id: type, group: 'media', executor: 'skill-script', autoRun: true, script: { skill: 'demo', name: 'noop.mjs' } }],
      workflow: { enabled: true, mode: 'loop', status: 'running', maxRounds: 1 },
      nodes: [{ id: 'fixed', type, frozen: true, media: { kind, id: 'synthetic-local-ref' } }, { id: 'terminal', type, prompt: 'Configured', status: 'done' }],
      edges: [],
    })
    const restored = normalizeProject(readOrchestration(exportOrchestration(project)))
    assert.equal(restored.nodes[0].media.id, 'synthetic-local-ref')
    const terminal = project.nodes[1]
    terminal.inputHash = nodeInputHash(project, terminal).hash
    assert.equal(finishedOutput(terminal, project), false)
    assert.equal(advanceGraphLoop(project).changed, false)
    assert.deepEqual(autoReadyIds(project), ['terminal'])
  }
})

test('static text dependencies require meaningful current input while structural nodes remain open', () => {
  for (const status of ['idle', 'done']) for (const frozen of [false, true]) for (const body of ['', 'Input']) {
    const project = normalizeProject({ nodes: [{ id: 'source', type: 'record', body, status, frozen },
      { id: 'worker', type: 'agent' }, { id: 'result', type: 'record' }],
    edges: [{ from: 'source', to: 'worker', role: 'source' }, { from: 'worker', to: 'result', role: 'target' }] })
    assert.equal(autoReadyIds(project).includes('worker'), Boolean(body))
    project.nodes[0].inputHash = 'outdated'
    assert.equal(autoReadyIds(project).includes('worker'), frozen && Boolean(body))
    project.nodes[0].inputHash = nodeInputHash(project, project.nodes[0]).hash
    assert.equal(autoReadyIds(project).includes('worker'), Boolean(body))
  }
  for (const type of ['lead', 'team', 'folder']) {
    const project = normalizeProject({ nodes: [{ id: 'source', type }, { id: 'worker', type: 'agent' }, { id: 'result', type: 'record' }],
      edges: [{ from: 'source', to: 'worker', role: 'source' }, { from: 'worker', to: 'result', role: 'target' }] })
    assert.ok(autoReadyIds(project).includes('worker'), type)
  }
})

test('custom executable output is meaningful across every supported group', () => {
  for (const group of ['text', 'config', 'agent', 'media']) {
    const off = registerNodeTypeScoped({ id: 'custom-output', group, executor: 'fixture', autoRun: true })
    try {
      for (const output of [{}, { text: 'Result' }]) {
        const project = normalizeProject({ nodes: [{ id: 'source', type: 'custom-output', status: 'done', output },
          { id: 'worker', type: 'agent' }, { id: 'result', type: 'record' }],
        edges: [{ from: 'source', to: 'worker', role: 'source' }, { from: 'worker', to: 'result', role: 'target' }] })
        project.nodes[0].inputHash = nodeInputHash(project, project.nodes[0]).hash
        assert.equal(finishedOutput(project.nodes[0], project), Boolean(output.text), group)
        assert.equal(autoReadyIds(project).includes('worker'), Boolean(output.text), group)
      }
    } finally { off() }
  }
})

test('frozen structured inputs survive export and continue to drive declarative output', async () => {
  const definition = { id: 'structured-reader', group: 'text', autoRun: true,
    behavior: { version: 1, kind: 'text-transform', input: { from: 'sources', path: ['output', 'text'] }, steps: [], outputs: { body: 'result' } } }
  const project = normalizeProject({ nodeTypes: [definition], nodes: [{ id: 'source', type: 'record', frozen: true, output: { text: 'Frozen input' } },
    { id: 'reader', type: definition.id }], edges: [{ from: 'source', to: 'reader', role: 'source' }] })
  const exported = exportOrchestration(project)
  const restored = normalizeProject(readOrchestration(exported))
  assert.deepEqual(restored.nodes[0].output, { text: 'Frozen input' })
  const result = await executeDeclarativeBehavior(definition, { project: restored, node: restored.nodes[1],
    context: { manifest: { sources: [{ id: 'source' }] } }, signal: new AbortController().signal })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.body, 'Frozen input')
  for (const status of ['error', 'generating']) {
    restored.nodes[0].status = status
    for (const frozen of [false, true]) {
      restored.nodes[0].frozen = frozen
      const reader = restored.nodes[1]
      assert.equal(autoReadyIds(restored).includes(reader.id), frozen)
      const answer = await executeDeclarativeBehavior(definition, { project: restored, node: reader, context: compileAgentContext(restored, reader) })
      assert.equal(answer.ok ? answer.body : answer.error, frozen ? 'Frozen input' : 'declarative-source-unready')
    }
  }
  assert.deepEqual(exportOrchestration(restored).nodes, exported.nodes)
  assert.deepEqual(exportOrchestration(restored).edges, exported.edges)
})

test('output-free terminal actions may finish; connected data producers reopen instead', () => {
  const off = registerNodeTypeScoped({ id: 'config-action', group: 'config', executor: 'config-action', autoRun: true })
  try {
    for (const role of [null, 'source', 'feedback']) {
      const project = normalizeProject({ workflow: { enabled: true, mode: 'loop', status: 'running', maxRounds: 1 }, nodes: [
        { id: 'action', type: 'config-action', status: 'done' }, { id: 'reader', type: 'config-action', status: 'done', output: { count: 0 } },
      ], edges: role ? [{ from: 'action', to: 'reader', role }] : [] })
      for (const node of project.nodes) node.inputHash = nodeInputHash(project, node).hash
      assert.equal(advanceGraphLoop(project).changed, !role)
      if (role) assert.deepEqual(autoReadyIds(project), ['action'])
    }
  } finally { off() }
})
