import { finishedOutput, nodeInputHash, untilSatisfied } from '../../logic.js'
import { graphLoopNodes, needsGraphValue } from './graph-loop.js'
import { captureRoundFeedback } from './round-feedback.js'
import { appendEvent, resetWorkflowNodes } from './model.js'

function runnerSettled(node) {
  return Boolean(node) && !node.paused && (node.status === 'done' || node.status === 'skipped')
}

function loopUntilStatus(project, skillChecksums) {
  const { runners, outputs } = graphLoopNodes(project)
  const byId = new Map((project.nodes || []).map((node) => [node.id, node]))
  const guards = new Map()
  let totalGuards = 0
  let hasActiveFeedback = false
  const consider = (node) => {
    if (!node?.until || node.frozen || node.paused) return
    totalGuards += 1
    if (node.status === 'skipped') return
    guards.set(node.id, node)
  }
  for (const node of [...runners, ...outputs]) consider(node)
  for (const edge of project.edges || []) {
    if (edge.role !== 'feedback') continue
    const from = byId.get(edge.from)
    const to = byId.get(edge.to)
    if (!from || !to) continue
    const hasEdgeUntil = typeof edge.until === 'string' && edge.until.trim().length > 0
    if (hasEdgeUntil) totalGuards += 1
    if (from.status === 'skipped' || to.status === 'skipped') {
      if (from.until && !from.frozen && !from.paused) totalGuards += 1
      if (to.until && !to.frozen && !to.paused) totalGuards += 1
      continue
    }
    hasActiveFeedback = true
    consider(from)
    consider(to)
    if (hasEdgeUntil) guards.set(`edge:${edge.id || `${edge.from}->${edge.to}`}`, { id: to.id, until: edge.until })
  }
  const hasGuards = guards.size > 0 || totalGuards > 0
  const satisfied = guards.size
    ? [...guards.values()].every((node) => untilSatisfied(project, node, skillChecksums))
    : totalGuards > 0 && !hasActiveFeedback
  return { hasGuards, satisfied }
}

export function advanceGraphLoop(project, busy = false, { skillChecksums = {} } = {}) {
  const flow = project.workflow
  if (!flow?.enabled || flow.mode !== 'loop' || flow.status !== 'running' || busy) return { changed: false }
  if ((project.nodes || []).some((node) => !node.frozen && node.status === 'generating')) return { changed: false }
  const { runners, outputs } = graphLoopNodes(project)
  if (!runners.length || runners.some((node) => !runnerSettled(node))) return { changed: false }
  const activeRunners = runners.filter((node) => node.status !== 'skipped')
  const activeOutputs = outputs.filter((node) => node.status !== 'skipped')
  if (activeRunners.some((node) => node.type !== 'agent' && needsGraphValue(project, node) && !finishedOutput(node, project))) return { changed: false }
  if (activeOutputs.some((node) => node.paused || !finishedOutput(node, project))) return { changed: false }
  if (activeRunners.some((node) => !(node.type === 'agent' && node.status === 'done' && node.until && untilSatisfied(project, node, skillChecksums)) && node.inputHash !== nodeInputHash(project, node, skillChecksums).hash)) return { changed: false }
  appendEvent(project, { kind: 'workflow.round-complete', message: `Graph round ${flow.round} completed.` })
  const until = loopUntilStatus(project, skillChecksums)
  if (until.satisfied) {
    flow.status = 'complete'
    appendEvent(project, { kind: 'workflow.complete', message: `Completed ${flow.round} graph rounds.` })
    return { changed: true, transition: 'complete' }
  }
  if (flow.round >= flow.maxRounds) {
    if (until.hasGuards) {
      flow.status = 'exhausted'
      appendEvent(project, { kind: 'workflow.exhausted', message: `Exhausted ${flow.round} graph rounds without satisfying exit condition.` })
      return { changed: true, transition: 'exhausted' }
    }
    flow.status = 'complete'
    appendEvent(project, { kind: 'workflow.complete', message: `Completed ${flow.round} graph rounds.` })
    return { changed: true, transition: 'complete' }
  }
  const previous = captureRoundFeedback(project)
  if (previous) flow.previousRound = previous
  else delete flow.previousRound
  flow.round += 1
  const activeFeedbackEdge = (edge, { nodes, targetWriters }) => {
    const from = nodes.get(edge.from)
    const to = nodes.get(edge.to)
    if (!from || !to || to.frozen || from.status === 'skipped' || to.status === 'skipped') return false
    const guards = []
    if (typeof edge.until === 'string' && edge.until.trim()) guards.push({ id: to.id, until: edge.until })
    if (from.until && !from.frozen && !from.paused) guards.push(from)
    if (to.until && !to.frozen && !to.paused) guards.push(to)
    for (const writerId of targetWriters.get(edge.from) || []) {
      const writer = nodes.get(writerId)
      if (writer?.until && !writer.frozen && !writer.paused) guards.push(writer)
    }
    if (!guards.length) return true
    return guards.some((guard) => !untilSatisfied(project, guard, skillChecksums))
  }
  resetWorkflowNodes(project, { cycleOnly: true, activeFeedbackEdge })
  appendEvent(project, { kind: 'workflow.round-started', message: `Starting graph round ${flow.round}.` })
  return { changed: true, transition: 'next-round' }
}
