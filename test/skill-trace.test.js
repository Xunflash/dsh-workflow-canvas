import assert from 'node:assert/strict'
import test from 'node:test'
import { blankNode, blankProject, normalizeNode, recordSkillTrace } from '../src/logic.js'

test('recordSkillTrace lists each skill once in source order and drops a bad source', () => {
  const project = blankProject('skill trace')
  const writer = blankNode('agent')
  writer.role = 'writer'
  writer.title = '编剧'
  writer.body = 'do not clear'
  writer.collaboration.skillNames = ['scene-craft', 'dialogue', 'blocking']
  project.nodes.push(writer)
  assert.deepEqual(blankNode('record').skillTrace, [])
  assert.deepEqual(writer.skillTrace, [])

  const trace = recordSkillTrace(project, writer, {
    type: ['scene-craft', 'not-on-writer', 'scene-craft'],
    assignment: ['dialogue', 'scene-craft'],
    edge: ['blocking', 'dialogue', 'not-on-writer'],
    carried: ['blocking', 'scene-craft'],
  })

  assert.deepEqual(trace, [
    { name: 'scene-craft', source: 'type' },
    { name: 'dialogue', source: 'assignment' },
    { name: 'blocking', source: 'edge' },
  ])
  assert.deepEqual(writer.skillTrace, trace)
  assert.equal(writer.body, 'do not clear')
  assert.deepEqual(writer.collaboration.skillNames, ['scene-craft', 'dialogue', 'blocking'])
  assert.deepEqual(project.edges, [])
  assert.equal(project.nodes.length, 1)

  const normalized = normalizeNode({
    id: writer.id,
    type: 'agent',
    role: 'writer',
    body: writer.body,
    skillTrace: [
      { name: 'scene-craft', source: 'type', extra: true },
      { name: 'dialogue', source: 'invented' },
      { name: 'blocking', source: 'edge' },
      'blocking',
      { name: '', source: 'carried' },
      { source: 'type' },
    ],
  })
  assert.deepEqual(normalized.skillTrace, [
    { name: 'scene-craft', source: 'type' },
    { name: 'blocking', source: 'edge' },
  ])
  assert.equal(normalized.body, 'do not clear')
  assert.deepEqual(normalizeNode({ type: 'agent' }).skillTrace, [])

  const overflow = Array.from({ length: 14 }, (_, index) => ({
    name: `skill-${index}`,
    source: index === 3 ? 'nope' : 'carried',
  }))
  const capped = normalizeNode({ type: 'record', skillTrace: overflow })
  assert.equal(capped.skillTrace.length, 12)
  assert.equal(capped.skillTrace.some((item) => item.name === 'skill-3' || item.source !== 'carried'), false)
  assert.equal(capped.skillTrace.at(-1).name, 'skill-12')
})
