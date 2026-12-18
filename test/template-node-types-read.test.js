import assert from 'node:assert/strict'
import test from 'node:test'
import { getNodeType, listNodeTypes } from '../src/node-types.js'
import { readOrchestration } from '../src/workflow/orchestration.js'
import { applyOrchestrationNodeTypes } from '../src/workflow/node-type-template.js'

const fieldNote = {
  id: 'field-note',
  group: 'text',
  title: '场记',
  executor: 'join-sources',
  autoRun: true,
}

const shotNote = {
  id: 'shot-note',
  group: 'text',
  title: '分镜备注',
  labelKey: '分镜备注',
  menu: { fields: ['body', 'takes'], actions: ['generate', 'preview'] },
  defaults: { data: { takes: 3 } },
  configFields: [{ key: 'takes', label: '条数', kind: 'number' }],
  autoRun: false,
  executor: 'text',
  appearance: { accent: '#1A2B3C' },
}

function template(extra = {}) {
  return { kind: 'theater-orchestration', version: 1, templateId: 'field-assign', ...extra }
}

function typeCount() {
  return listNodeTypes().length
}

test('a template orchestration file keeps a valid nodeTypes array', () => {
  const before = typeCount()
  const input = { scene: 'door' }
  const nodeTypes = [fieldNote, shotNote]
  const read = readOrchestration(template({ input, nodeTypes, skillAssignments: { script: ['scene-craft'] } }))
  assert.deepEqual(read, {
    ok: true,
    templateId: 'field-assign',
    input,
    skillAssignments: { script: ['scene-craft'] },
    nodeTypes,
  })
  assert.equal(Object.hasOwn(read, 'nodes'), false)
  assert.equal(Object.hasOwn(read, 'edges'), false)
  assert.equal(getNodeType('field-note'), undefined)
  assert.equal(getNodeType('shot-note'), undefined)

  const missingInput = readOrchestration(template({ nodeTypes: [fieldNote] }))
  assert.deepEqual(missingInput, { ok: true, templateId: 'field-assign', input: {}, nodeTypes: [fieldNote] })

  const empty = readOrchestration(template({ nodeTypes: [] }))
  assert.deepEqual(empty, { ok: true, templateId: 'field-assign', input: {}, nodeTypes: [] })

  const fromText = readOrchestration(JSON.stringify(template({ input, nodeTypes })))
  assert.equal(fromText.ok, true)
  assert.deepEqual(fromText.nodeTypes, nodeTypes)
  assert.deepEqual(fromText.input, input)

  const withGraph = readOrchestration(template({
    nodes: [{ id: 'brief', type: 'record' }],
    edges: [],
    nodeTypes: [fieldNote],
  }))
  assert.equal(withGraph.ok, true)
  assert.deepEqual(withGraph.nodes, [{ id: 'brief', type: 'record' }])
  assert.deepEqual(withGraph.edges, [])
  assert.equal(Object.hasOwn(withGraph, 'templateId'), false)
  assert.deepEqual(withGraph.nodeTypes, [fieldNote])
  assert.equal(readOrchestration(template({ nodes: [], nodeTypes: [fieldNote] })).error, 'orchestration-graph-required')

  const media = { id: 'missing-engine', group: 'media', executor: 'not-registered', autoRun: true }
  const named = readOrchestration(template({ nodeTypes: [media, { id: 'up-note', group: 'text', executor: 'upstream-text' }] }))
  assert.equal(named.ok, true)
  assert.deepEqual(named.nodeTypes, [media, { id: 'up-note', group: 'text', executor: 'upstream-text' }])
  assert.equal(getNodeType('missing-engine'), undefined)
  assert.equal(typeCount(), before)
})

test('a template orchestration file without nodeTypes does not invent types', () => {
  const before = typeCount()
  const read = readOrchestration(template({ input: { scene: 'door' } }))
  assert.deepEqual(read, { ok: true, templateId: 'field-assign', input: { scene: 'door' } })
  assert.equal(Object.hasOwn(read, 'nodeTypes'), false)
  assert.equal(typeCount(), before)
})

test('a malformed nodeTypes array on a template file fails closed', () => {
  const before = typeCount()
  const cases = [
    [{ id: 'short-drama', group: 'drama' }, 'bad-node-group'],
    [{ group: 'text' }, 'bad-node-type'],
    [{ id: 'Shot-Note', group: 'text' }, 'bad-node-type'],
    [{ id: 'record', group: 'text' }, 'builtin-node-type'],
    [{ id: 'hook-note', group: 'text', defaults: { run: () => 1 } }, 'bad-defaults'],
    [{ id: 'hook-note', group: 'text', defaults: [] }, 'bad-defaults'],
    [{ id: 'hook-note', group: 'text', defaults: { data: [] } }, 'bad-defaults'],
    [{ id: 'payload-note', group: 'text', executor: 'function(){return 1}' }, 'bad-executor'],
    [{ id: 'file-note', group: 'media', executor: '../evil.js' }, 'bad-executor'],
    [{ id: 'up-note', group: 'media', executor: 'upstream-text' }, 'bad-executor'],
    [{ id: 'up-note', group: 'agent', executor: 'upstream-text' }, 'bad-executor'],
    [{ id: 'accent-note', group: 'text', appearance: { accent: 'red' } }, 'bad-appearance'],
    [{ id: 'accent-note', group: 'text', appearance: { accent: '#112233', extra: 1 } }, 'bad-appearance'],
    [{ id: 'menu-note', group: 'text', menu: { fields: ['body', 'body'] } }, 'bad-menu'],
    [{ id: 'menu-note', group: 'text', menu: { actions: ['explode'] } }, 'bad-menu'],
    [{ id: 'menu-note', group: 'text', menu: { fields: ['constructor'] } }, 'bad-menu'],
    [{ id: 'menu-note', group: 'text', menu: null }, 'bad-menu'],
    [{ id: 'cfg-note', group: 'text', configFields: [{ key: 'body', label: 'Body', kind: 'string' }] }, 'bad-config'],
    [{ id: 'cfg-note', group: 'text', configFields: [{ key: 'takes', label: '条数', kind: 'number' }], defaults: { data: { takes: '3' } } }, 'bad-config'],
    [{ id: 'odd-note', group: 'text', unexpected: true }, 'bad-node-type'],
    [null, 'bad-node-type'],
    [{ id: 'flag-note', group: 'text', autoRun: 1 }, 'bad-node-type'],
    [{ id: 'dirty-note', group: 'text', title: 'bad\nname' }, 'bad-node-type'],
  ]
  for (const [item, error] of cases) {
    const applied = applyOrchestrationNodeTypes([item])
    assert.equal(applied.registered.length, 0, error)
    assert.equal(applied.errors[0].error, error, JSON.stringify(item))
    const read = readOrchestration(template({ nodeTypes: [shotNote, item] }))
    assert.equal(read.ok, false, JSON.stringify(item))
    assert.equal(read.error, error, JSON.stringify(item))
    assert.equal(typeof read.detail, 'string', JSON.stringify(item))
    assert.ok(read.detail, JSON.stringify(item))
    assert.equal(Object.hasOwn(read, 'nodeTypes'), false)
    assert.equal(Object.hasOwn(read, 'templateId'), false)
  }
  for (const nodeTypes of [{ id: 'shot-note' }, null, 'shot-note']) {
    const read = readOrchestration(template({ nodeTypes }))
    assert.equal(read.ok, false)
    assert.equal(read.error, 'bad-node-type')
    assert.equal(typeof read.detail, 'string')
  }
  const partials = [
    [shotNote, { id: 'payload-note', group: 'text', executor: 'function(){return 1}' }],
    [{ id: 'payload-note', group: 'text', executor: 'function(){return 1}' }, shotNote],
    [fieldNote, fieldNote],
  ]
  for (const [nodeTypes, error] of [[partials[0], 'bad-executor'], [partials[1], 'bad-executor'], [partials[2], 'duplicate-node-type']]) {
    const read = readOrchestration(template({ nodeTypes }))
    assert.equal(read.ok, false)
    assert.equal(read.error, error)
    assert.equal(typeof read.detail, 'string')
  }
  const forty = Array.from({ length: 40 }, (_, index) => ({ id: 'n' + index, group: 'text' }))
  const kept = readOrchestration(template({ nodeTypes: forty }))
  assert.equal(kept.ok, true)
  assert.equal(kept.nodeTypes.length, 40)
  assert.equal(kept.nodeTypes[0].id, 'n0')
  assert.equal(kept.nodeTypes[39].id, 'n39')
  const overflow = readOrchestration(template({ nodeTypes: [...forty, { id: 'n40', group: 'text' }] }))
  assert.equal(overflow.ok, false)
  assert.equal(overflow.error, 'too-many-node-types')
  assert.match(overflow.detail, /40/)
  assert.equal(getNodeType('shot-note'), undefined)
  assert.equal(getNodeType('field-note'), undefined)
  assert.equal(getNodeType('n0'), undefined)
  assert.equal(getNodeType('kept-note'), undefined)
  const assignments = readOrchestration(template({ skillAssignments: [], nodeTypes: [{ id: 'nope' }] }))
  assert.equal(assignments.ok, false)
  assert.equal(assignments.error, 'bad-skill-assignments')
  assert.match(assignments.detail, /not an array/)
  assert.equal(typeCount(), before)
})

test('a raw graph read still returns nodeTypes without template validation', () => {
  const before = typeCount()
  const graph = { kind: 'theater-orchestration', version: 1, nodes: [], edges: [] }
  const kept = readOrchestration({ ...graph, nodeTypes: [{ id: 'shot-note', unexpected: true }] })
  assert.equal(kept.ok, true)
  assert.equal(kept.nodeTypes[0].unexpected, true)
  const oddGroup = readOrchestration({ ...graph, nodeTypes: [{ id: 'shot-note', group: 'drama' }] })
  assert.equal(oddGroup.ok, true)
  assert.equal(oddGroup.nodeTypes[0].group, 'drama')
  const ignored = readOrchestration({ ...graph, nodeTypes: { id: 'shot-note' } })
  assert.equal(ignored.ok, true)
  assert.equal(Object.hasOwn(ignored, 'nodeTypes'), false)
  assert.equal(readOrchestration({ kind: 'theater-orchestration', version: 1, nodeTypes: [shotNote] }).error, 'orchestration-graph-required')
  assert.equal(readOrchestration({ kind: 'theater-orchestration', version: 1, templateId: '', nodeTypes: [shotNote] }).error, 'orchestration-graph-required')
  assert.equal(typeCount(), before)
})
