import assert from 'node:assert/strict'
import test from 'node:test'
import { attemptsStillOpen, autoReadyIds, normalizeProject } from '../src/logic.js'

function projectWith(agent) {
  return normalizeProject({
    id: 'project-0001',
    nodes: [
      agent,
      { id: 'scriptnode01', type: 'record', title: '目标', body: '第一场', status: 'idle' },
      { id: 'imagenode001', type: 'image', title: '下游', prompt: '定妆', status: 'idle', media: null, images: [] },
    ],
    edges: [
      { id: 'edgetarget1', from: 'agentnode001', to: 'scriptnode01', role: 'target' },
      { id: 'edgesource1', from: 'agentnode001', to: 'imagenode001', role: 'source' },
    ],
  })
}

test('a spent upstream agent holds its downstream without an artifact', () => {
  const spent = projectWith({
    id: 'agentnode001',
    type: 'agent',
    title: '上游',
    status: 'error',
    error: 'gateway timeout',
    attempts: 2,
    body: '已写',
  })
  const spentAgent = spent.nodes.find((node) => node.id === 'agentnode001')
  const image = spent.nodes.find((node) => node.id === 'imagenode001')
  assert.equal(attemptsStillOpen(spentAgent.attempts, 1), false)
  assert.equal(image.status, 'idle')
  assert.equal(String(image.prompt || '').trim().length > 0, true)
  const released = autoReadyIds(spent, {}, 1)
  assert.equal(released.includes(image.id), false)
  assert.equal(released.includes(spentAgent.id), false)
  assert.equal(released.includes('scriptnode01'), false)

  spentAgent.attempts = 1
  assert.equal(attemptsStillOpen(spentAgent.attempts, 1), true)
  const held = autoReadyIds(spent, {}, 1)
  assert.equal(held.includes(image.id), false)
  assert.equal(held.includes(spentAgent.id), true)

  spentAgent.status = 'generating'
  spentAgent.attempts = 2
  spentAgent.error = ''
  const generating = autoReadyIds(spent, {}, 1)
  assert.equal(generating.includes(image.id), false)
  assert.equal(generating.includes(spentAgent.id), false)
})
