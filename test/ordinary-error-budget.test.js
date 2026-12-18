import assert from 'node:assert/strict'
import test from 'node:test'
import { attemptsStillOpen, autoReadyIds, getNodeType, nodeInputHash, normalizeProject, openTargetEdges, registerNodeType, reviewRun } from '../src/logic.js'

const TEXT = 'budget-note'

registerNodeType({
  id: TEXT,
  group: 'text',
  autoRun: true,
  executable: true,
  labelKey: 'typeRecord',
})

function seal(project, node) {
  node.inputHash = nodeInputHash(project, node).hash
  return node
}

function actionOf(project, id) {
  return reviewRun(project, id).nodes.find((node) => node.id === id).action
}

test('an ordinary error stays selectable until its budget is spent', () => {
  assert.equal(getNodeType('record').autoRun, false)
  assert.equal(getNodeType(TEXT).autoRun, true)

  const project = normalizeProject({
    id: 'project-0001',
    nodes: [{
      id: 'budgetnote01',
      type: TEXT,
      title: '普通',
      body: '第一场',
      status: 'error',
      error: 'gateway timeout',
      attempts: 1,
    }],
    edges: [],
  })
  const node = project.nodes.find((item) => item.id === 'budgetnote01')
  seal(project, node)
  assert.equal(node.inputHash, nodeInputHash(project, node).hash)
  assert.equal(attemptsStillOpen(1, 3), true)
  assert.equal(actionOf(project, node.id), 'stale')
  assert.equal(autoReadyIds(project, {}, 3).includes(node.id), true)

  node.attempts = 4
  seal(project, node)
  assert.equal(node.inputHash, nodeInputHash(project, node).hash)
  assert.equal(attemptsStillOpen(4, 3), false)
  assert.equal(actionOf(project, node.id), 'stale')
  assert.equal(autoReadyIds(project, {}, 3).includes(node.id), false)
})

test('an upstream agent error with an open target stays selectable and holds its downstream', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '上游', status: 'error', error: 'gateway timeout', attempts: 1, body: '已写' },
      { id: 'scriptnode01', type: 'record', title: '目标', body: '第一场', status: 'idle' },
      { id: 'downstream01', type: TEXT, title: '下游', prompt: '定妆', status: 'idle' },
    ],
    edges: [
      { id: 'edgetarget1', from: 'agentnode001', to: 'scriptnode01', role: 'target' },
      { id: 'edgesource1', from: 'agentnode001', to: 'downstream01', role: 'source' },
    ],
  })
  const agent = project.nodes.find((node) => node.id === 'agentnode001')
  const downstream = project.nodes.find((node) => node.id === 'downstream01')
  seal(project, agent)
  assert.equal(attemptsStillOpen(agent.attempts, 3), true)
  assert.equal(agent.status, 'error')
  assert.deepEqual(openTargetEdges(project, agent).map((edge) => edge.to), ['scriptnode01'])
  const ready = autoReadyIds(project, {}, 3)
  assert.equal(ready.includes(agent.id), true)
  assert.equal(ready.includes(downstream.id), false)
  assert.equal(ready.includes('scriptnode01'), false)
})
