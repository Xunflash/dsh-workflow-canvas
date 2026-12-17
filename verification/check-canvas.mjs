import { pathToFileURL } from 'node:url'
import { advanceWorkflow } from '../src/workflow/model.js'
import { advanceGraphLoop } from '../src/workflow/graph-loop-runtime.js'
import { checkDependencies, checkPlanOrder, checkPrefilledSources, checkRecoveryLiveness, checkSharedTargets, checkStaleRecovery, checkTargetDependencies, checkWriterPriority, checkWrites, production } from './canvas-models.mjs'
import { checkRuntimeHolds, checkWorkflowRetries, checkWorkflowTransitions } from './workflow-models.mjs'
import { checkGraphLoops, checkRoundFeedback, checkScopedFeedback } from './graph-loop-models.mjs'
import { checkDiscussionPlanning, checkScopedSkillRouting } from './planning-models.mjs'

export function verifyCanvas() {
  const dependencies = checkDependencies()
  const liveness = checkRecoveryLiveness()
  const properties = [...dependencies.properties, ...checkTargetDependencies().properties, ...checkSharedTargets().properties, ...checkWriterPriority().properties, ...checkPrefilledSources().properties, ...liveness.properties, ...checkWrites().properties, ...checkStaleRecovery().properties, ...checkWorkflowTransitions().properties, ...checkWorkflowRetries().properties, ...checkRuntimeHolds().properties, ...checkGraphLoops().properties, ...checkRoundFeedback().properties, ...checkScopedFeedback().properties, ...checkDiscussionPlanning().properties, ...checkScopedSkillRouting().properties]
  return { status: properties.some((item) => item.failures) ? 'COUNTEREXAMPLES' : 'PASS_WITHIN_BOUNDS', scope: 'bounded production transition checks; no whole-system proof', graphCount: dependencies.graphs, exploration: liveness.counts, cases: properties.reduce((sum, item) => sum + item.cases, 0), properties }
}

export function mutationEvidence() {
  const liveDomain = ['idle', 'generating', 'done']
  const plans = (api) => ({ properties: [checkPlanOrder(api)] })
  const mutations = [
    { name: 'shared-writer-blocks-itself', check: checkWriterPriority, id: 'writer-priority-preserves-source-order-and-self-progress', api: { ...production, targetWriteReady: (project, agent, target) => project.nodes.find((node) => node.id === agent)?.status !== 'generating' && production.targetWriteReady(project, agent, target) } },
    { name: 'priority-ignores-source-order', check: checkWriterPriority, id: 'writer-priority-preserves-source-order-and-self-progress', api: { ...production, autoReadyIds: (project) => production.autoReadyIds({ ...project, edges: project.edges.filter((edge) => edge.role !== 'source') }) } },
    { name: 'drop-previous-round-feedback', check: checkRoundFeedback, id: 'feedback-only-from-a-completed-round', api(project, busy) { const result = advanceGraphLoop(project, busy); delete project.workflow.previousRound; return result } },
    { name: 'share-delayed-context-across-targets', check: checkScopedFeedback, id: 'shared-writer-feedback-is-per-recipient', api: (project) => project.edges.some((edge) => edge.role === 'feedback') || project.nodes.find((node) => node.id === 'input').status === 'done' },
    { name: 'empty-execution-plan', check: plans, id: 'execution-plan-order', api: { ...production, executionPlan: () => ({ ok: true, nodes: [] }) } },
    { name: 'unknown-execution-plan', check: plans, id: 'execution-plan-order', api: { ...production, executionPlan: () => ({ ok: true, nodes: [{ id: 'unknown' }] }) } },
    { name: 'duplicate-plan-member', check: plans, id: 'execution-plan-order', api: { ...production, executionPlan(project, target) { const plan = production.executionPlan(project, target); return { ...plan, nodes: [...plan.nodes, plan.nodes[0]] } } } },
    { name: 'reverse-plan-order', check: plans, id: 'execution-plan-order', api: { ...production, executionPlan(project, target) { const plan = production.executionPlan(project, target); return { ...plan, nodes: plan.nodes.toReversed() } } } },
    { name: 'drop-source-dependencies', check: (api) => checkDependencies(api, liveDomain), id: 'dependency-artifact-readiness', api: { ...production, autoReadyIds: (project, skills, retry) => production.autoReadyIds({ ...project, edges: project.edges.filter((edge) => edge.role !== 'source') }, skills, retry) } },
    { name: 'filter-target-dependencies-with-context', check: checkTargetDependencies, id: 'target-dependencies-survive-context-filters', api: { ...production, autoReadyIds(project, skills, retry) {
      const filtered = structuredClone(project)
      filtered.edges = filtered.edges.filter((edge) => edge.role !== 'source' || filtered.nodes.some((node) => node.type === 'agent' && node.context.mode === 'linked'))
      return production.autoReadyIds(filtered, skills, retry)
    } } },
    { name: 'parallelize-dependent-shared-targets', check: checkSharedTargets, id: 'shared-writer-target-order', api: () => true },
    { name: 'synthesize-before-proposals', check: checkDiscussionPlanning, id: 'discussion-synthesis-requires-current-proposals', api: () => ['synthesizer'] },
    { name: 'drop-scoped-skills', check: checkScopedSkillRouting, id: 'scoped-skills-stay-with-connected-members', api: () => [] },
    { name: 'ignore-node-pause', check: (api) => checkDependencies(api, liveDomain), id: 'node-pause-exclusion', api: { ...production, autoReadyIds: (project, skills, retry) => production.autoReadyIds({ ...project, nodes: project.nodes.map((node) => ({ ...node, paused: false })) }, skills, retry) } },
    { name: 'ignore-explicit-write-cap', check: checkWrites, id: 'write-count-and-explicit-cap', api: { ...production, settleWriteBack: (edge, ...args) => production.settleWriteBack({ ...edge, loopLimit: 0 }, ...args) } },
    { name: 'invent-implicit-write-cap', check: checkWrites, id: 'write-count-and-explicit-cap', api: { ...production, settleWriteBack: (edge, ...args) => production.settleWriteBack({ ...edge, loopLimit: edge.loopLimit || 1 }, ...args) } },
    { name: 'do-not-charge-recovered-attempt', check: checkStaleRecovery, id: 'timeout-recovery-and-idempotence', api: { ...production, recoverStaleGenerations(data, now) { const node = data.projects['finite-graph'].nodes[0]; const attempts = node.attempts; const changed = production.recoverStaleGenerations(data, now); node.attempts = attempts; return changed } } },
    { name: 'exceed-round-cap', check: checkWorkflowTransitions, id: 'workflow-round-transition', api(project) { const before = project.workflow.round; const result = advanceWorkflow(project, {}, { autoRetry: 0 }); if (result.transition === 'exhausted') project.workflow.round = before + 1; return result } },
    { name: 'ignore-workflow-pause', check: checkWorkflowTransitions, id: 'workflow-local-pause', api(project) { if (project.workflow.status === 'paused') project.workflow.status = 'running'; return advanceWorkflow(project, {}, { autoRetry: 0 }) } },
    { name: 'preserve-completed-work-on-revise', check: checkWorkflowTransitions, id: 'workflow-revise-resets-work', api(project) { const { nodes, edges } = structuredClone(project); const result = advanceWorkflow(project, {}, { autoRetry: 0 }); if (result.transition === 'revise') Object.assign(project, { nodes, edges }); return result } },
    { name: 'consume-round-while-retry-pending', check: checkWorkflowRetries, id: 'workflow-pending-retry-preserves-round', api: (project, projects) => advanceWorkflow(project, projects, { autoRetry: 0 }) },
    { name: 'hidden-attempt-99-cap', check: checkStaleRecovery, id: 'retry-budget-boundaries', api: { ...production, attemptsStillOpen: (attempts, budget) => attempts < 99 && production.attemptsStillOpen(attempts, budget) } },
    { name: 'ignore-persisted-backoff', check: checkStaleRecovery, id: 'recovered-agent-remains-selectable', api: { ...production, autoReadyIds(project, skills, budget, now) { const copy = structuredClone(project); for (const node of copy.nodes) node.resumeAt = ''; return production.autoReadyIds(copy, skills, budget, now) } } },
    { name: 'graph-loop-ignore-busy', check: checkGraphLoops, id: 'graph-loop-round-boundaries', api: (project) => advanceGraphLoop(project, false) },
    { name: 'graph-loop-consume-failed-round', check: checkGraphLoops, id: 'graph-loop-round-boundaries', api(project, busy) { if (project.nodes.some((node) => node.status === 'error')) project.workflow.round += 1; return advanceGraphLoop(project, busy) } },
    { name: 'graph-loop-preserve-round-outputs', check: checkGraphLoops, id: 'graph-loop-reset-restores-order', api(project, busy) { const { nodes, edges } = structuredClone(project); const result = advanceGraphLoop(project, busy); if (result.transition === 'next-round') Object.assign(project, { nodes, edges }); return result } },
  ]
  return mutations.map(({ name, check, id, api }) => {
    const baselineResults = check().properties
    const mutatedResults = check(api).properties
    const baseline = baselineResults.find((item) => item.id === id)
    const mutated = mutatedResults.find((item) => item.id === id)
    const detectedBy = mutatedResults.filter((item) => item.failures > 0 && baselineResults.find((original) => original.id === item.id)?.failures === 0).map(({ id, failures }) => ({ id, failures }))
    return { name, property: id, status: baseline.failures === 0 && mutated.failures > 0 ? 'KILLED' : 'INVALID_OR_SURVIVED', baselineCases: baseline.cases, baselineFailures: baseline.failures, mutatedFailures: mutated.failures, detectedBy, counterexample: mutated.firstCounterexample }
  })
}

export function strictExitCode(report, mutations = []) {
  return report.properties.some((item) => item.failures) || mutations.some((item) => item.status !== 'KILLED') ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = new Set(process.argv.slice(2))
  if ([...args].some((arg) => !['--strict', '--diagnostic', '--mutations'].includes(arg)) || args.has('--strict') && args.has('--diagnostic')) throw new Error('Usage: node verification/check-canvas.mjs [--strict|--diagnostic] [--mutations]')
  const report = verifyCanvas()
  const mutations = args.has('--mutations') ? mutationEvidence() : []
  console.log(JSON.stringify({ mode: args.has('--diagnostic') ? 'diagnostic-non-gating' : 'strict', ...report, mutations }, null, 2))
  process.exitCode = args.has('--diagnostic') ? 0 : strictExitCode(report, mutations)
}
