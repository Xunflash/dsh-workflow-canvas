import assert from 'node:assert/strict'
import test from 'node:test'
import { getNodeType, listNodeTypes } from '../src/node-types.js'
import { applyOrchestrationNodeTypes } from '../src/workflow/node-type-template.js'
import { readOrchestration } from '../src/workflow/orchestration.js'

const sceneCard = {
  id: 'scene-card',
  group: 'text',
  title: '卡',
  skills: ['scene-note'],
}

function template(extra = {}) {
  return { kind: 'theater-orchestration', version: 1, templateId: 'field-assign', ...extra }
}

function typeCount() {
  return listNodeTypes().length
}

test('a template type can name its skills', () => {
  const before = typeCount()
  const read = readOrchestration(template({ nodeTypes: [sceneCard] }))
  assert.deepEqual(read, {
    ok: true,
    templateId: 'field-assign',
    input: {},
    nodeTypes: [sceneCard],
  })
  assert.deepEqual(read.nodeTypes[0].skills, ['scene-note'])
  assert.equal(getNodeType('scene-card'), undefined)

  const emptySkills = { id: 'scene-card', group: 'text', title: '卡', skills: [] }
  const empty = readOrchestration(template({ nodeTypes: [emptySkills] }))
  assert.deepEqual(empty, {
    ok: true,
    templateId: 'field-assign',
    input: {},
    nodeTypes: [emptySkills],
  })
  assert.deepEqual(empty.nodeTypes[0].skills, [])

  const omitted = { id: 'scene-card', group: 'text', title: '卡' }
  const plain = readOrchestration(template({ nodeTypes: [omitted] }))
  assert.deepEqual(plain, {
    ok: true,
    templateId: 'field-assign',
    input: {},
    nodeTypes: [omitted],
  })
  assert.equal(Object.hasOwn(plain.nodeTypes[0], 'skills'), false)
  assert.equal(typeCount(), before)
  assert.equal(getNodeType('scene-card'), undefined)
})

test('a template type still rejects an unexpected key and a bad skill list', () => {
  const before = typeCount()
  const unexpected = readOrchestration(template({
    nodeTypes: [{ ...sceneCard, unexpected: true }],
  }))
  assert.equal(unexpected.ok, false)
  assert.equal(unexpected.error, 'bad-node-type')
  assert.match(unexpected.detail, /unexpected/)
  assert.equal(Object.hasOwn(unexpected, 'nodeTypes'), false)

  const nine = ['scene-1', 'scene-2', 'scene-3', 'scene-4', 'scene-5', 'scene-6', 'scene-7', 'scene-8', 'scene-9']
  const cases = [
    { skills: { name: 'scene-note' } },
    { skills: 1 },
    { skills: ['scene-note', 'scene-note'] },
    { skills: nine },
    { skills: [''] },
    { skills: ['../evil.js'] },
  ]
  for (const item of cases) {
    const read = readOrchestration(template({
      nodeTypes: [{ id: 'scene-card', group: 'text', title: '卡', ...item }],
    }))
    assert.equal(read.ok, false, JSON.stringify(item))
    assert.equal(read.error, 'bad-node-type', JSON.stringify(item))
    assert.match(read.detail, /skills|nodeTypes/, JSON.stringify(item))
    assert.equal(Object.hasOwn(read, 'nodeTypes'), false)
  }

  let invoked = false
  const host = { id: 'scene-card', group: 'text', title: '卡' }
  Object.defineProperty(host, 'skills', {
    enumerable: true,
    get() {
      invoked = true
      return ['scene-note']
    },
  })
  const hidden = readOrchestration(template({ nodeTypes: [host] }))
  assert.equal(hidden.ok, false)
  assert.equal(hidden.error, 'bad-node-type')
  assert.match(hidden.detail, /accessor/)
  assert.equal(Object.hasOwn(hidden, 'nodeTypes'), false)
  assert.equal(invoked, false)
  assert.equal(typeCount(), before)
  assert.equal(getNodeType('scene-card'), undefined)
})

test('registration of a template type that names its skills still succeeds', () => {
  const before = typeCount()
  const applied = applyOrchestrationNodeTypes([sceneCard])
  assert.deepEqual(applied.errors, [])
  assert.deepEqual(applied.registered, ['scene-card'])
  assert.deepEqual(applied.types.find((item) => item.id === 'scene-card').skills, ['scene-note'])
  assert.deepEqual(sceneCard.skills, ['scene-note'])
  assert.equal(getNodeType('scene-card').id, 'scene-card')
  assert.equal(typeCount(), before + 1)
})
