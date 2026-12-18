import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeProject } from '../src/logic.js'
import { getNodeType, resolveNodeType } from '../src/node-types.js'
import { applyOrchestrationNodeTypes, exportableNodeTypes } from '../src/workflow/node-type-template.js'

test('a node type rejects skill values that are not unique names', () => {
  const nine = ['scene-1', 'scene-2', 'scene-3', 'scene-4', 'scene-5', 'scene-6', 'scene-7', 'scene-8', 'scene-9']
  const cases = [
    { skills: { name: 'scene-note' } },
    { skills: 1 },
    { skills: ['scene-note', 2] },
    { skills: ['scene-note', 'scene-note'] },
    { skills: [''] },
    { skills: ['   '] },
    { skills: nine },
    { skills: ['function(){ globalThis.__theaterSkillRan = true }'] },
    { skills: ['../evil.js'] },
    { skills: ['scene_note'] },
    { skills: ['n' + 'a'.repeat(64)] },
    { skills: [() => { globalThis.__theaterSkillRan = true }] },
  ]
  globalThis.__theaterSkillRan = false
  cases.forEach((item, index) => {
    const id = 'skill-bad-' + index
    const result = applyOrchestrationNodeTypes([{ id, group: 'text', title: '坏', executor: 'upstream-text', ...item }])
    assert.equal(result.registered.length, 0)
    assert.equal(result.types.length, 0)
    assert.equal(result.errors[0].error, 'bad-node-type')
    assert.equal(result.errors[0].id, id)
    assert.equal(getNodeType(id), undefined)
  })
  assert.equal(globalThis.__theaterSkillRan, false)
  delete globalThis.__theaterSkillRan

  let read = false
  const host = { id: 'skill-getter', group: 'text', title: '取值', executor: 'upstream-text' }
  Object.defineProperty(host, 'skills', {
    enumerable: true,
    get() {
      read = true
      return ['scene-note']
    },
  })
  const hidden = applyOrchestrationNodeTypes([host])
  assert.equal(hidden.registered.length, 0)
  assert.equal(hidden.errors[0].error, 'bad-node-type')
  assert.equal(read, false)
  assert.equal(getNodeType('skill-getter'), undefined)

  let itemRead = false
  const skills = ['scene-note']
  Object.defineProperty(skills, '0', {
    enumerable: true,
    get() {
      itemRead = true
      return 'scene-note'
    },
  })
  const coded = applyOrchestrationNodeTypes([{ id: 'skill-item-getter', group: 'text', title: '取值', executor: 'upstream-text', skills }])
  assert.equal(coded.registered.length, 0)
  assert.equal(coded.errors[0].error, 'bad-node-type')
  assert.equal(itemRead, false)
  assert.equal(getNodeType('skill-item-getter'), undefined)
})

test('an upstream-text type keeps scene-note through save, export, and replay', () => {
  const declared = {
    id: 'scene-card',
    group: 'text',
    title: '场记',
    executor: 'upstream-text',
    autoRun: true,
    skills: ['scene-note'],
  }
  const applied = applyOrchestrationNodeTypes([declared], { executors: ['upstream-text'] })
  assert.deepEqual(applied.errors, [])
  assert.deepEqual(applied.registered, ['scene-card'])
  const saved = applied.types.find((item) => item.id === 'scene-card')
  assert.equal(saved.executor, 'upstream-text')
  assert.equal(saved.admitted, true)
  assert.deepEqual(saved.skills, ['scene-note'])
  assert.deepEqual(declared.skills, ['scene-note'])
  assert.equal(getNodeType('scene-card').executor, 'upstream-text')

  const eight = ['scene-note', 'skill-a', 'skill-b', 'skill-c', 'skill-d', 'skill-e', 'skill-f', 'skill-g']
  const packed = applyOrchestrationNodeTypes([{
    id: 'scene-pack',
    group: 'text',
    title: '八个',
    executor: 'upstream-text',
    skills: eight,
  }])
  assert.deepEqual(packed.errors, [])
  assert.deepEqual(packed.types.find((item) => item.id === 'scene-pack').skills, eight)
  const longName = 'n' + 'a'.repeat(63)
  const longSkill = applyOrchestrationNodeTypes([{
    id: 'scene-long-skill',
    group: 'text',
    title: '长名',
    skills: [longName],
  }])
  assert.deepEqual(longSkill.errors, [])
  assert.deepEqual(longSkill.types[0].skills, [longName])

  const empty = applyOrchestrationNodeTypes([{ id: 'scene-empty-skills', group: 'text', title: '空', skills: [] }])
  assert.deepEqual(empty.errors, [])
  assert.equal(Object.hasOwn(empty.types[0], 'skills'), false)
  const plain = applyOrchestrationNodeTypes([{ id: 'scene-no-skills', group: 'text', title: '无' }])
  assert.equal(Object.hasOwn(plain.types[0], 'skills'), false)

  const project = normalizeProject({
    id: 'projectskills1',
    title: '场记',
    nodeTypes: applied.types,
    nodes: [{ id: 'note-1', type: 'scene-card', title: '一场' }],
    edges: [],
  })
  assert.deepEqual(project.nodeTypes.find((item) => item.id === 'scene-card').skills, ['scene-note'])
  const exported = exportableNodeTypes(project).find((item) => item.id === 'scene-card')
  assert.deepEqual(exported.skills, ['scene-note'])
  assert.equal(exported.executor, 'upstream-text')
  const roundTrip = applyOrchestrationNodeTypes([exported])
  assert.deepEqual(roundTrip.errors, [])
  assert.deepEqual(roundTrip.types.find((item) => item.id === 'scene-card').skills, ['scene-note'])

  for (const ownership of [{}, { nodeTypes: [] }]) {
    const unowned = {
      title: '场记',
      ...ownership,
      nodes: [{ id: 'note-1', type: 'scene-card', title: '一场' }],
      edges: [],
    }
    assert.equal(resolveNodeType('scene-card', unowned), undefined)
    assert.deepEqual(exportableNodeTypes(unowned), [])
    const restored = normalizeProject(unowned)
    assert.equal(Object.hasOwn(restored, 'nodeTypes'), Object.hasOwn(ownership, 'nodeTypes'))
    if (Object.hasOwn(ownership, 'nodeTypes')) assert.deepEqual(restored.nodeTypes, [])
    assert.equal(restored.nodes[0].type, 'scene-card')
    assert.equal(resolveNodeType(restored.nodes[0].type, restored), undefined)
    assert.deepEqual(exportableNodeTypes(restored), [])
  }

  const replay = applyOrchestrationNodeTypes([{
    id: 'scene-card',
    group: 'text',
    title: '场记',
    executor: 'upstream-text',
    autoRun: true,
  }])
  assert.deepEqual(replay.errors, [])
  assert.equal(replay.types.find((item) => item.id === 'scene-card').executor, 'upstream-text')
  assert.equal(replay.types.find((item) => item.id === 'scene-card').admitted, true)
  assert.deepEqual(replay.types.find((item) => item.id === 'scene-card').skills, ['scene-note'])
})
