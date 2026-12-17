import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { dags, tuples } from '../verification/finite-state.mjs'
import { mutationEvidence, strictExitCode, verifyCanvas } from '../verification/check-canvas.mjs'

const report = verifyCanvas()

test('finite enumeration covers every labelled DAG through three actors', () => {
  assert.deepEqual([1, 2, 3].map((size) => [...dags(size)].length), [1, 3, 25])
  assert.equal([...tuples(['idle', 'generating', 'retry', 'spent', 'done'], 3)].length, 125)
  assert.equal(report.graphCount, 29)
  assert.equal(report.exploration.maxDepth, 4)
  assert.ok(report.exploration.states > 0)
  assert.deepEqual(Object.fromEntries(report.properties.map(({ id, cases }) => [id, cases])), {
    'dependency-artifact-readiness': 1546,
    'ready-node-progress': 1546,
    'node-pause-exclusion': 3092,
    'execution-plan-order': 82,
    'target-dependencies-survive-context-filters': 3865,
    'shared-writer-target-order': 1652,
    'writer-priority-preserves-source-order-and-self-progress': 72,
    'prefilled-source-must-finish': 16,
    'one-fault-eventual-completion': 58,
    'write-count-and-explicit-cap': 270900,
    'write-cap-eventual-settlement': 99,
    'retry-budget-boundaries': 10609,
    'timeout-recovery-and-idempotence': 360,
    'recovered-agent-remains-selectable': 576,
    'workflow-round-transition': 360,
    'workflow-local-pause': 72,
    'workflow-revise-resets-work': 54,
    'workflow-revise-restores-eligibility': 54,
    'workflow-repeated-failure-reaches-cap': 3,
    'workflow-pending-retry-preserves-round': 1296,
    'global-pause-preserves-review-loop': 360,
    'busy-preserves-review-loop': 360,
    'graph-loop-round-boundaries': 19824,
    'graph-loop-reset-restores-order': 29,
    'feedback-only-from-a-completed-round': 128,
    'shared-writer-feedback-is-per-recipient': 96,
    'discussion-synthesis-requires-current-proposals': 168,
    'scoped-skills-stay-with-connected-members': 96,
  })
})

for (const result of report.properties) {
  test(`bounded production property: ${result.id} (${result.cases} cases)`, () => {
    assert.ok(result.cases > 0)
    assert.equal(result.failures, 0, JSON.stringify(result.firstCounterexample))
  })
}

test('seeded transition faults are caught only after a passing baseline', () => {
  const mutations = mutationEvidence()
  assert.equal(mutations.length, 26)
  for (const mutation of mutations) {
    assert.equal(mutation.status, 'KILLED', JSON.stringify(mutation))
    assert.equal(mutation.baselineFailures, 0)
    assert.ok(mutation.mutatedFailures > 0)
    assert.ok(mutation.counterexample)
  }
  for (const name of ['empty-execution-plan', 'unknown-execution-plan', 'duplicate-plan-member']) assert.equal(mutations.find((mutation) => mutation.name === name).mutatedFailures, 82)
  assert.equal(mutations.find((mutation) => mutation.name === 'preserve-completed-work-on-revise').mutatedFailures, 54)
  assert.deepEqual(mutations.find((mutation) => mutation.name === 'preserve-completed-work-on-revise').detectedBy, [
    { id: 'workflow-revise-resets-work', failures: 54 },
    { id: 'workflow-revise-restores-eligibility', failures: 54 },
  ])
})

test('strict command fails on counterexamples; diagnostic mode names its non-gating status', () => {
  const file = new URL('../verification/check-canvas.mjs', import.meta.url)
  for (const flag of ['--strict', '--diagnostic']) {
    const child = spawnSync(process.execPath, [file.pathname, flag], { encoding: 'utf8', timeout: 15000 })
    assert.equal(child.error, undefined)
    assert.equal(child.signal, null)
    assert.equal(child.status, flag === '--strict' ? strictExitCode(report) : 0, child.stderr)
    const parsed = JSON.parse(child.stdout)
    assert.equal(parsed.cases, report.cases)
    assert.deepEqual(parsed.properties, report.properties)
    assert.equal(parsed.mode, flag === '--strict' ? 'strict' : 'diagnostic-non-gating')
  }
})
