import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { autoReadyIds, executionPlan, nodeInputHash, normalizeProject, reviewRun } from '../src/logic.js'
import { getNodeType, getNodeTypeReference, isImageNode, isVideoNode, registerNodeTypeScoped, resolveNodeType } from '../src/node-types.js'
import { createStore } from '../src/store.js'
import { executeDeclarativeBehavior } from '../src/canvas/declarative-node.js'
import { compileAgentContext } from '../src/runtime/context.js'
import { retryBlocked, retryDeadline, retryPending } from '../src/runtime/retry-policy.js'

test('changed skill checksums hold consumers until executable sources and target writers produce current output', () => {
  for (const route of ['source', 'writer', 'writer-output']) {
    const project = normalizeProject({ nodeTypes: [{ id: 'fresh-text', group: 'text', autoRun: true }], nodes: [
      { id: 'consumer', type: 'agent', body: 'Read source' }, { id: 'result', type: 'record' },
      { id: 'producer', type: route === 'source' ? 'fresh-text' : 'agent', status: 'done', body: 'Previous output', collaboration: { skillNames: ['method'] } },
      { id: 'produced', type: 'record', body: 'Previous target', status: 'done' },
    ], edges: [
      { from: 'producer', to: 'produced', role: 'target' },
      { from: route === 'writer-output' ? 'produced' : 'producer', to: 'consumer', role: 'source' },
      { from: 'consumer', to: 'result', role: 'target' },
    ].filter((edge) => route !== 'source' || edge.to !== 'produced') })
    const producer = project.nodes.find((node) => node.id === 'producer')
    producer.inputHash = nodeInputHash(project, producer, { method: 'before' }).hash
    assert.equal(autoReadyIds(project, { method: 'after' }).includes('consumer'), false, route)
    producer.inputHash = nodeInputHash(project, producer, { method: 'after' }).hash
    assert.equal(autoReadyIds(project, { method: 'after' }).includes('consumer'), true, route)
    producer.inputHash = ''
    producer.status = 'idle'
    assert.equal(autoReadyIds(project, { method: 'after' }).includes('consumer'), false, route)
    producer.status = 'done'
    producer.frozen = true
    assert.equal(autoReadyIds(project, { method: 'changed-again' }).includes('consumer'), true, route)
  }
})

function portable(path = ['body']) {
  return normalizeProject({
    id: 'hash-boundary',
    nodeTypes: [{ id: 'bounded-text', group: 'text', autoRun: true, behavior: { version: 1, kind: 'text-transform', input: { from: 'sources', path, join: '\n' }, steps: [], template: '{{text}}', outputs: { body: 'result', output: {} } } }],
    nodes: [{ id: 'first', type: 'record', status: 'done', body: 'a'.repeat(1000) + 'OLD', prompt: 'a'.repeat(1000) + 'OLD', data: { text: 'a'.repeat(1000) + 'OLD' }, output: { text: 'a'.repeat(1000) + 'OLD' } }, { id: 'second', type: 'record', body: 'Second', status: 'done' }, { id: 'consumer', type: 'bounded-text', status: 'done', body: 'Old output', context: { maxChars: 512 } }],
    edges: [{ from: 'first', to: 'consumer', role: 'source' }, { from: 'second', to: 'consumer', role: 'source' }],
  })
}

test('missing and empty declaration lists preserve project isolation through normalization and store reopening', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-empty-declarations-'))
  const previousProfile = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const foreignType = 'empty-scope-foreign'
  const installedText = 'empty-scope-installed-text'
  const installedImage = 'empty-scope-installed-image'
  const offText = registerNodeTypeScoped({ id: installedText, group: 'text', executor: 'text', autoRun: true })
  const offImage = registerNodeTypeScoped({ id: installedImage, group: 'media', executor: 'image', autoRun: false })
  try {
    const other = normalizeProject({ id: 'declaration-owner', nodeTypes: [{ id: foreignType, group: 'text', autoRun: true, defaults: { body: 'Foreign default' } }], nodes: [], edges: [] })
    assert.equal(getNodeType(foreignType).group, 'text')
    assert.equal(resolveNodeType(foreignType, other).group, 'text')
    const originals = [false, true].map((explicit) => normalizeProject({
      id: explicit ? 'explicit-empty-project' : 'missing-list-project',
      ...(explicit ? { nodeTypes: [] } : {}),
      nodes: [
        { id: 'source', type: 'record', status: 'done', body: 'Static source' },
        { id: 'ready', type: installedText },
        { id: 'foreign', type: foreignType },
        { id: 'blocked', type: installedText },
        { id: 'frame', type: installedImage, status: 'done', media: { kind: 'image', id: 'empty-scope-frame-0001' } },
      ],
      edges: [{ from: 'source', to: 'ready', role: 'source' }, { from: 'foreign', to: 'blocked', role: 'source' }],
    }))
    const hashes = new Map(originals.map((project) => [project.id, project.nodes.map((node) => nodeInputHash(project, node).hash)]))
    const check = (project) => {
      const explicit = project.id === 'explicit-empty-project'
      assert.equal(Object.hasOwn(project, 'nodeTypes'), explicit)
      if (explicit) assert.deepEqual(project.nodeTypes, [])
      assert.equal(resolveNodeType(foreignType, project), undefined)
      assert.equal(project.nodes.find((node) => node.id === 'foreign').body, '')
      assert.equal(executionPlan(project, 'blocked').error, 'unknown-node-type')
      assert.equal(resolveNodeType(installedText, project).executor, 'text')
      assert.equal(resolveNodeType(installedImage, project).executor, 'image')
      assert.deepEqual(autoReadyIds(project), ['ready'])
      assert.equal(isImageNode(project.nodes.find((node) => node.id === 'frame'), project), true)
      assert.equal(isImageNode(project.nodes.find((node) => node.id === 'foreign'), project), false)
      assert.equal(isVideoNode(project.nodes.find((node) => node.id === 'foreign'), project), false)
      assert.deepEqual(project.nodes.map((node) => nodeInputHash(project, node).hash), hashes.get(project.id))
    }
    for (const registerNodeTypes of [false, true]) {
      let projects = structuredClone(originals)
      for (let cycle = 0; cycle < 3; cycle += 1) {
        projects = projects.map((project) => normalizeProject(JSON.parse(JSON.stringify(project)), undefined, { registerNodeTypes }))
        projects.forEach(check)
      }
    }
    const store = createStore({ apiKey: '', baseUrl: 'http://127.0.0.1:9' })
    await store.update((data) => {
      data.projects = Object.fromEntries(originals.map((project) => [project.id, project]))
      data.activeProjectId = originals[1].id
    })
    for (let cycle = 0; cycle < 3; cycle += 1) {
      const reopened = createStore({ apiKey: '', baseUrl: 'http://127.0.0.1:9' })
      const data = await reopened.snapshot()
      assert.equal(data.activeProjectId, originals[1].id)
      Object.values(data.projects).forEach(check)
      await reopened.update(() => {})
    }
  } finally {
    offImage()
    offText()
    if (previousProfile === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previousProfile
    await rm(root, { recursive: true, force: true })
  }
})

for (const path of [['body'], ['prompt'], ['data', 'text'], ['output', 'text']]) {
  test(`full consumed ${path.join('.')} invalidates portable execution beyond the prompt budget`, async () => {
    const project = portable(path)
    project.edges = project.edges.slice(0, 1)
    const source = project.nodes.find((node) => node.id === 'first')
    const node = project.nodes.find((item) => item.id === 'consumer')
    const run = () => executeDeclarativeBehavior(project.nodeTypes[0], { node, project, context: compileAgentContext(project, node) })
    const before = await run()
    assert.equal(before.ok, true, JSON.stringify(before))
    const contextHash = compileAgentContext(project, node).manifest.hash
    node.inputHash = nodeInputHash(project, node).hash
    const owner = path.length === 1 ? source : source[path[0]]
    owner[path.at(-1)] = 'a'.repeat(1000) + 'NEW'
    assert.equal(compileAgentContext(project, node).manifest.hash, contextHash)
    assert.notEqual((await run()).body, before.body)
    assert.notEqual(nodeInputHash(project, node).hash, node.inputHash)
    assert.equal(reviewRun(project, node.id).nodes.find((item) => item.id === node.id).action, 'stale')
    assert.ok(autoReadyIds(project).includes(node.id))
  })
}

test('portable source hashes follow consumed edge order and context exclusions, ignoring presentation', () => {
  const project = portable()
  const node = project.nodes.find((item) => item.id === 'consumer')
  const hash = () => nodeInputHash(project, node).hash
  const original = hash()
  project.edges.reverse()
  assert.notEqual(hash(), original)
  node.context = { mode: 'explicit', nodeIds: ['first', 'second'], excludeNodeIds: ['first'], maxChars: 512 }
  const allowed = hash()
  project.nodes.find((item) => item.id === 'first').body = 'excluded change'
  assert.equal(hash(), allowed)
  for (const source of project.nodes) { source.title = 'Presentation'; source.x = 50 }
  project.nodeTypes[0].title = 'Presentation type'
  assert.equal(hash(), allowed)
})

test('completed config values release readers, unfinished writer-owned settings do not', () => {
  const project = normalizeProject({
    nodeTypes: [
      { id: 'cfg-spec', group: 'config' },
      { id: 'reader-step', group: 'text', autoRun: true },
    ],
    nodes: [
      { id: 'writer', type: 'agent', status: 'done' },
      { id: 'spec', type: 'cfg-spec', status: 'done', output: { aspectRatio: '9:16' } },
      { id: 'reader', type: 'reader-step', prompt: 'Read settings' },
    ],
    edges: [{ from: 'writer', to: 'spec', role: 'target' }, { from: 'spec', to: 'reader', role: 'source' }],
  })
  assert.ok(autoReadyIds(project).includes('reader'))
  for (const status of ['idle', 'generating', 'error']) {
    project.nodes.find((node) => node.id === 'spec').status = status
    assert.equal(autoReadyIds(project).includes('reader'), false, status)
  }
})

test('a current writer gates retained text and config output while frozen inputs remain readable', () => {
  for (const type of ['record', 'cfg-spec']) {
    const project = normalizeProject({
      nodeTypes: [
        { id: 'cfg-spec', group: 'config' },
        { id: 'reader-step', group: 'text', autoRun: true },
      ],
      nodes: [
        { id: 'writer', type: 'agent', status: 'generating' },
        { id: 'source', type, status: 'done', body: type === 'record' ? 'Retained output' : '', output: type === 'cfg-spec' ? { aspectRatio: '9:16' } : {} },
        { id: 'reader', type: 'reader-step', prompt: 'Read output' },
      ],
      edges: [{ from: 'writer', to: 'source', role: 'target' }, { from: 'source', to: 'reader', role: 'source' }],
    })
    const source = project.nodes.find((node) => node.id === 'source')
    assert.equal(autoReadyIds(project).includes('reader'), false, type)
    source.frozen = true
    assert.equal(autoReadyIds(project).includes('reader'), true, type)
    source.frozen = false
    project.nodes.find((node) => node.id === 'writer').status = 'done'
    assert.equal(autoReadyIds(project).includes('reader'), true, type)
  }
})

test('writer dependencies follow target edges regardless of context filters, feedback, frozen inputs and cycles', () => {
  const make = (context = {}) => normalizeProject({ nodes: [{ id: 'producer', type: 'agent', status: 'generating' }, { id: 'required', type: 'record', status: 'idle' }, { id: 'consumer', type: 'agent', context }, { id: 'output', type: 'record' }], edges: [{ from: 'producer', to: 'required', role: 'target' }, { from: 'required', to: 'output', role: 'source' }, { from: 'consumer', to: 'output', role: 'target' }] })
  for (const context of [{}, { mode: 'explicit', nodeIds: ['required'] }, { mode: 'none' }, { mode: 'explicit', nodeIds: [] }, { excludeNodeIds: ['required', 'output'] }]) {
    const project = make(context)
    const consumer = project.nodes.find((node) => node.id === 'consumer')
    const output = project.nodes.find((node) => node.id === 'output')
    const includesSource = context.mode !== 'none' && (context.mode !== 'explicit' || context.nodeIds.includes('required')) && !context.excludeNodeIds?.includes('required')
    assert.equal(compileAgentContext(project, consumer, [], output).manifest.sources.some((node) => node.id === 'required' && node.included), includesSource)
    assert.deepEqual(executionPlan(project, 'consumer').nodes.map((node) => node.id), ['required', 'consumer'])
    assert.equal(autoReadyIds(project).includes('consumer'), false)
    const required = project.nodes.find((node) => node.id === 'required')
    Object.assign(required, { status: 'done', body: 'Prior source output' })
    assert.equal(autoReadyIds(project).includes('consumer'), false)
    required.frozen = true
    assert.equal(autoReadyIds(project).includes('consumer'), true)
    required.frozen = false
    project.nodes.find((node) => node.id === 'producer').status = 'done'
    assert.equal(autoReadyIds(project).includes('consumer'), true)
    project.edges.push({ from: 'consumer', to: 'required', role: 'source' })
    assert.equal(executionPlan(project, 'consumer').error, 'cycle')
  }
  const feedback = make({ mode: 'explicit', nodeIds: ['output'] })
  feedback.nodes.find((node) => node.id === 'output').body = 'Prior draft'
  assert.deepEqual(executionPlan(feedback, 'consumer').nodes.map((node) => node.id), ['required', 'consumer'])
  assert.equal(autoReadyIds(feedback).includes('consumer'), false)
  feedback.nodes.find((node) => node.id === 'consumer').context.nodeIds.push('required')
  assert.deepEqual(executionPlan(feedback, 'consumer').nodes.map((node) => node.id), ['required', 'consumer'])
  assert.equal(autoReadyIds(feedback).includes('consumer'), false)
  feedback.nodes.find((node) => node.id === 'required').frozen = true
  feedback.nodes.find((node) => node.id === 'required').body = 'Frozen source'
  assert.ok(autoReadyIds(feedback).includes('consumer'))
  feedback.nodes.find((node) => node.id === 'required').frozen = false
  feedback.edges.push({ from: 'consumer', to: 'required', role: 'source' })
  assert.equal(executionPlan(feedback, 'consumer').error, 'cycle')
  const linkedFeedback = make()
  linkedFeedback.edges.push({ from: 'output', to: 'consumer', role: 'source' })
  assert.deepEqual(executionPlan(linkedFeedback, 'consumer').nodes.map((node) => node.id), ['required', 'consumer'])
  assert.equal(autoReadyIds(linkedFeedback).includes('consumer'), false)
})

test('child-consumed target and source titles invalidate the execution fingerprint', () => {
  const project = normalizeProject({ nodes: [{ id: 'source', type: 'record', title: 'Source', body: 'Evidence', status: 'done' }, { id: 'writer', type: 'agent', title: 'Writer' }, { id: 'target', type: 'record', title: 'Initial target' }], edges: [{ from: 'source', to: 'writer', role: 'source' }, { from: 'writer', to: 'target', role: 'target' }] })
  const writer = project.nodes.find((node) => node.id === 'writer')
  const target = project.nodes.find((node) => node.id === 'target')
  const before = nodeInputHash(project, writer).hash
  const packet = compileAgentContext(project, writer, [], target).packet
  target.title = 'Changed task title'
  assert.notEqual(compileAgentContext(project, writer, [], target).packet, packet)
  assert.notEqual(nodeInputHash(project, writer).hash, before)
  const afterTarget = nodeInputHash(project, writer).hash
  project.nodes.find((node) => node.id === 'source').title = 'Changed evidence title'
  assert.notEqual(nodeInputHash(project, writer).hash, afterTarget)
})

test('finished config readiness belongs to its project despite another project declaring the same id as an agent', () => {
  const project = normalizeProject({ nodeTypes: [{ id: 'local-ready-config', group: 'config' }, { id: 'local-ready-reader', group: 'text', autoRun: true }], nodes: [{ id: 'writer', type: 'agent', status: 'done' }, { id: 'source', type: 'local-ready-config', status: 'done', output: { aspect: '9:16' } }, { id: 'reader', type: 'local-ready-reader', prompt: 'Read configuration' }], edges: [{ from: 'writer', to: 'source', role: 'target' }, { from: 'source', to: 'reader', role: 'source' }] })
  assert.ok(autoReadyIds(project).includes('reader'))
  normalizeProject({ nodeTypes: [{ id: 'local-ready-config', group: 'agent', executor: 'agent' }], nodes: [], edges: [] })
  assert.ok(autoReadyIds(project).includes('reader'))
})

test('repairing a rejected installed descriptor clears its obsolete run fingerprint and requires production again', () => {
  const offOriginal = registerNodeTypeScoped({ id: 'repair-reference-text', group: 'text', autoRun: true, executor: 'text' })
  let offUpgrade = () => {}
  try {
    const project = normalizeProject({ nodeTypes: [getNodeTypeReference('repair-reference-text'), { id: 'repair-reference-reader', group: 'text', autoRun: true }], nodes: [{ id: 'source', type: 'repair-reference-text', status: 'done', body: 'Prior artifact' }, { id: 'reader', type: 'repair-reference-reader', prompt: 'Read producer' }], edges: [{ from: 'source', to: 'reader', role: 'source' }] })
    const source = project.nodes.find((node) => node.id === 'source')
    source.inputHash = nodeInputHash(project, source).hash
    source.attempts = 4
    source.resumeAt = new Date(Date.now() + 60000).toISOString()
    offUpgrade = registerNodeTypeScoped({ id: 'repair-reference-text', group: 'text', autoRun: true, executor: 'text', defaults: { prompt: 'Incompatible replacement' } })
    const blocked = normalizeProject(project)
    assert.deepEqual(blocked.nodeTypes.find((item) => item.id === source.type), project.nodeTypes.find((item) => item.id === source.type))
    assert.equal(blocked.nodes.find((node) => node.id === 'source').type, 'repair-reference-text')
    assert.equal(blocked.nodes.find((node) => node.id === 'source').error, 'unknown-node-type')
    assert.deepEqual(autoReadyIds(blocked), [])
    offUpgrade()
    const repaired = normalizeProject(blocked)
    const ready = repaired.nodes.find((node) => node.id === 'source')
    assert.equal(ready.status, 'idle')
    assert.equal(ready.error, '')
    assert.equal(ready.body, 'Prior artifact')
    assert.equal(ready.inputHash, '')
    assert.equal(ready.attempts, 0)
    assert.equal(ready.resumeAt, '')
    assert.deepEqual(autoReadyIds(repaired), ['source'])
    assert.equal(repaired.diagnostics.find((item) => item.kind === 'node-type').status, 'resolved')
  } finally { offUpgrade(); offOriginal() }
})

test('retryable errors obey backoff deadlines and explicit caps while blocked errors stop retrying', () => {
  const project = normalizeProject({
    nodeTypes: [{ id: 'auto-step', group: 'text', autoRun: true }],
    nodes: [
      { id: 'step', type: 'auto-step', prompt: 'Fixture', status: 'error', error: 'gateway timeout', attempts: 5, resumeAt: retryDeadline(5, 1000) },
      { id: 'reader', type: 'auto-step', prompt: 'Dependent' },
    ],
    edges: [{ from: 'step', to: 'reader', role: 'source' }],
  })
  const node = project.nodes.find((item) => item.id === 'step')
  const due = Date.parse(node.resumeAt)
  assert.equal(retryBlocked(node), false)
  assert.equal(retryPending(node), true)
  assert.deepEqual(autoReadyIds(project, {}, null, due - 1), [])
  assert.deepEqual(autoReadyIds(project, {}, null, due), ['step'])
  assert.deepEqual(autoReadyIds(project, {}, 4, due), [])
  node.error = 'media-unplayable'
  assert.equal(retryBlocked(node), true)
  assert.deepEqual(autoReadyIds(project, {}, null, due), [])
})
