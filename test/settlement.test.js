import assert from 'node:assert/strict'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { normalizeProject } from '../src/logic.js'
import { recoveryContext, settledReportCandidate, settlementMark } from '../src/runtime/settlement.js'

test('settlement reporting recognizes declared outputs and standalone executors without treating drafts as finished', () => {
  const extensions = createExtensions()
  const remove = extensions.registerNodeType({ id: 'settlement-data', group: 'config', executable: true, executor: 'settlement-data' })
  try {
    const project = normalizeProject({ nodes: [{ id: 'worker', type: 'agent' }, { id: 'output', type: 'settlement-data', status: 'done', output: { answer: 42 } }], edges: [] })
    const output = project.nodes.find(node => node.id === 'output')
    assert.equal(settledReportCandidate(project, output), true)
    assert.equal(settledReportCandidate(project, { ...output, output: {} }), false)
    assert.equal(settledReportCandidate(project, { ...output, status: 'idle' }), false)
    assert.equal(settledReportCandidate(project, { ...output, status: 'error', output: {} }), true)
    assert.equal(settledReportCandidate(project, { ...output, type: 'lead' }), false)
    project.edges.push({ from: 'worker', to: 'output', role: 'target' })
    assert.equal(settledReportCandidate(project, output), false)
    project.nodes.find(node => node.id === 'worker').status = 'done'
    assert.equal(settledReportCandidate(project, output), true)
    project.nodes.push({ id: 'second-writer', type: 'agent', status: 'idle' })
    project.edges.push({ from: 'second-writer', to: 'output', role: 'target' })
    assert.equal(settledReportCandidate(project, output), false)
    project.nodes.find(node => node.id === 'second-writer').status = 'done'
    assert.equal(settledReportCandidate(project, output), true)
    project.nodes.find(node => node.id === 'worker').status = 'generating'
    assert.equal(settledReportCandidate(project, output), false)
    assert.equal(settledReportCandidate(project, { ...output, frozen: true }), true)
  } finally { remove() }
})

test('retry timing noise does not repeat failure notifications but changed evidence, task and round do', () => {
  const project = normalizeProject({ nodes: [{ id: 'worker', type: 'agent', inputHash: 'original-task' }, { id: 'output', type: 'record', status: 'error', error: 'parse failed\n  duration_ms: 12.34\n# duration_ms 99.5\nline 86' }],
    edges: [{ from: 'worker', to: 'output', role: 'target' }], workflow: { enabled: true, mode: 'loop', maxRounds: 2 } })
  const output = project.nodes.find(node => node.id === 'output')
  const mark = settlementMark(project, output, null)
  assert.equal(settlementMark(project, { ...output, attempts: 8, error: 'parse failed\n  duration_ms: 45.67\n# duration_ms 101.7\nline 86' }, null), mark)
  assert.notEqual(settlementMark(project, { ...output, error: 'different failure' }, null), mark)
  project.nodes.find(node => node.id === 'worker').body = 'Repair the parser'
  assert.notEqual(settlementMark(project, output, null), mark)
  project.nodes.find(node => node.id === 'worker').body = ''
  project.workflow.round += 1
  assert.notEqual(settlementMark(project, output, null), mark)
})

test('recovery candidates stay within graph-connected file writers and never grant verifier write tools', () => {
  const project = normalizeProject({ id: 'recovery-graph', agentRoles: [{ id: 'custom-maker', base: 'developer', label: 'Maker' }], nodes: [
    { id: 'builder', type: 'agent', role: 'custom-maker' }, { id: 'build', type: 'record' },
    { id: 'prover', type: 'agent', role: 'runner' }, { id: 'proof', type: 'record', status: 'error', error: 'invalid JSON' },
    { id: 'unrelated', type: 'agent', role: 'developer' }, { id: 'paused', type: 'agent', role: 'developer', paused: true },
  ], edges: [{ from: 'builder', to: 'build', role: 'target' }, { from: 'build', to: 'prover', role: 'source' },
    { from: 'prover', to: 'proof', role: 'target' }, { from: 'proof', to: 'builder', role: 'feedback' }, { from: 'proof', to: 'paused', role: 'feedback' }],
    workflow: { enabled: true, mode: 'loop', maxRounds: 2 } })
  const report = recoveryContext(project, project.nodes.find(node => node.id === 'proof'))
  assert.equal(report.workerId, 'prover')
  assert.equal(report.nodeId, 'proof')
  assert.deepEqual(report.repairCandidates.map(candidate => candidate.nodeId), ['builder'])
  assert.deepEqual(report.repairCandidates[0].writeTargets, ['build'])
})
