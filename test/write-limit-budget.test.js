import assert from 'node:assert/strict'
import test from 'node:test'
import { attemptsStillOpen, autoReadyIds, nodeInputHash, normalizeProject, settleWriteBack, splitAgentNodes } from '../src/logic.js'
import { registerNodeTypeScoped } from '../src/node-types.js'

const READ = 'readhash1'

function targetProject(loopLimit) {
  const edge = { id: 'edgetarget1', from: 'agentnode001', to: 'scriptnode01', role: 'target' }
  if (loopLimit !== undefined) edge.loopLimit = loopLimit
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '写手' },
      { id: 'scriptnode01', type: 'record', title: '剧本' },
    ],
    edges: [edge],
  })
  return project.edges.find((item) => item.id === 'edgetarget1')
}

function revise(edge, budget, before, after) {
  const settled = settleWriteBack(edge, READ, before, after, 'revise', budget)
  return { edge: { ...edge, ...settled }, settled }
}

test('an omitted write limit does not seal as one', () => {
  const omitted = targetProject()
  const zero = targetProject(0)
  const explicit = targetProject(1)
  const triple = targetProject(3)
  assert.equal(omitted.loopLimit, 0)
  assert.equal(zero.loopLimit, 0)
  assert.equal(explicit.loopLimit, 1)
  assert.equal(triple.loopLimit, 3)

  for (const budget of [1, 3]) {
    for (const start of [omitted, zero]) {
      let edge = start
      for (let step = 1; step <= 3; step += 1) {
        const next = revise(edge, budget, `before-${budget}-${step}`, `after-${budget}-${step}`)
        assert.equal(next.settled.loopCount, step)
        assert.equal(next.settled.verdict, 'revise')
        edge = next.edge
      }
    }
  }

  const sealed = settleWriteBack(explicit, READ, 'before', 'after', 'revise', 3)
  assert.equal(sealed.loopCount, 1)
  assert.equal(sealed.verdict, 'limit')
  assert.equal(sealed.review, '')

  const first = revise(triple, 1, 'before-1', 'after-1')
  assert.equal(first.settled.loopCount, 1)
  assert.equal(first.settled.verdict, 'revise')
  const second = revise(first.edge, 1, 'before-2', 'after-2')
  assert.equal(second.settled.loopCount, 2)
  assert.equal(second.settled.verdict, 'revise')
  const third = revise(second.edge, 1, 'before-3', 'after-3')
  assert.equal(third.settled.loopCount, 3)
  assert.equal(third.settled.verdict, 'limit')
  assert.equal(third.settled.review, 'needs-review')

  const passed = settleWriteBack(explicit, READ, 'before', 'after', 'pass', 1)
  assert.equal(passed.verdict, 'pass')
  const passedOpen = settleWriteBack(omitted, READ, 'before', 'after', 'pass', 1)
  assert.equal(passedOpen.verdict, 'pass')
  const sameExplicit = settleWriteBack(explicit, READ, 'stamp', 'stamp', 'revise', 1)
  assert.equal(sameExplicit.verdict, 'unchanged')
  const sameOmitted = settleWriteBack(omitted, READ, 'stamp', 'stamp', 'revise', 1)
  assert.equal(sameOmitted.verdict, 'unchanged')
  const sameZero = settleWriteBack(zero, READ, 'stamp', 'stamp', 'revise', 3)
  assert.equal(sameZero.verdict, 'unchanged')

  const open = settleWriteBack(omitted, READ, 'before', 'after', 'revise')
  assert.equal(open.loopCount, 1)
  assert.equal(open.verdict, 'revise')
  const stillOpen = settleWriteBack({ ...omitted, readHash: READ, loopCount: 98 }, READ, 'before', 'after', 'revise', 1)
  assert.equal(stillOpen.loopCount, 99)
  assert.equal(stillOpen.verdict, 'revise')
})

test('an upstream agent error with attempts still open keeps its downstream waiting', () => {
  const remove = registerNodeTypeScoped({ id: 'budget-downstream', group: 'text', executable: true, autoRun: true, executor: 'text' })
  try {
    const project = normalizeProject({
      id: 'project-0001',
      nodes: [
        { id: 'agentnode001', type: 'agent', title: '上游', status: 'error', error: 'gateway', attempts: 1, body: '已写' },
        { id: 'downnode001', type: 'budget-downstream', title: '下游', prompt: '定妆', status: 'idle' },
      ],
      edges: [{ id: 'edgesource1', from: 'agentnode001', to: 'downnode001', role: 'source' }],
    })
    const agent = project.nodes.find((node) => node.id === 'agentnode001')
    const down = project.nodes.find((node) => node.id === 'downnode001')
    agent.inputHash = nodeInputHash(project, agent).hash
    assert.equal(project.edges[0].role, 'source')
    assert.equal(attemptsStillOpen(agent.attempts, 3), true)
    assert.equal(down.status, 'idle')
    assert.equal(autoReadyIds(project, {}, 3).includes(down.id), false)

    agent.status = 'done'
    agent.error = ''
    agent.inputHash = nodeInputHash(project, agent).hash
    assert.equal(autoReadyIds(project, {}, 3).includes(down.id), true)
  } finally {
    remove()
  }
})

test('a split agent keeps an omitted write limit', () => {
  const split = splitAgentNodes({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '写手', dispatch: 'split' },
      { id: 'scriptnode01', type: 'record', title: '甲' },
      { id: 'scriptnode02', type: 'record', title: '乙' },
      { id: 'scriptnode03', type: 'record', title: '丙' },
    ],
    edges: [
      { id: 'edgetarget1', from: 'agentnode001', to: 'scriptnode01', role: 'target', loopLimit: 0 },
      { id: 'edgetarget2', from: 'agentnode001', to: 'scriptnode02', role: 'target' },
      { id: 'edgetarget3', from: 'agentnode001', to: 'scriptnode03', role: 'target', loopLimit: 1 },
    ],
  }, 'agentnode001')
  const project = normalizeProject(split.project)
  const spawned = project.edges.filter((edge) => edge.role === 'target')
  const zero = spawned.find((edge) => edge.to === 'scriptnode01')
  const missing = spawned.find((edge) => edge.to === 'scriptnode02')
  assert.equal(zero.loopLimit, 0)
  assert.equal(missing.loopLimit, 0)

  for (const budget of [1, 3]) {
    for (const start of [zero, missing]) {
      let edge = start
      for (let step = 1; step <= 3; step += 1) {
        const settled = settleWriteBack(edge, READ, `before-${budget}-${step}`, `after-${budget}-${step}`, 'revise', budget)
        assert.equal(settled.loopCount, step)
        assert.equal(settled.verdict, 'revise')
        edge = { ...edge, ...settled }
      }
    }
  }

  const explicit = spawned.find((edge) => edge.to === 'scriptnode03')
  assert.equal(explicit.loopLimit, 1)
  const sealed = settleWriteBack(explicit, READ, 'before', 'after', 'revise', 3)
  assert.equal(sealed.loopCount, 1)
  assert.equal(sealed.verdict, 'limit')
  assert.equal(sealed.review, '')
})
