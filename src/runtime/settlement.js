import { collectUpstream, finishedOutput, nodeInputHash, writerAgent } from '../../logic.js'
import { getAgentRole, resolveNodeType } from '../../node-types.js'
import { feedbackAllowed } from '../workflow/round-feedback.js'

export function settledReportCandidate(project, node) {
  const definition = resolveNodeType(node.type, project)
  if (!definition || ['lead', 'skill', 'folder', 'team'].includes(node.type)) return false
  const target = project.edges.some(edge => edge.role === 'target' && edge.to === node.id)
  if (!target && (!definition.executable || node.type === 'agent')) return false
  if (node.status === 'error') return true
  if (node.status !== 'done' || !finishedOutput(node, project)) return false
  return node.frozen || !project.edges.some(edge => edge.role === 'target' && edge.to === node.id
    && project.nodes.some(writer => writer.id === edge.from && writer.type === 'agent' && writer.status !== 'done' && writer.status !== 'skipped'))
}

export function settlementMark(project, node, autoRetry) {
  const writer = writerAgent(project, node.id)
  const task = writer || node
  const error = String(node.error || '').replace(/(?:^|\n)\s*(?:#\s*)?duration_ms:?\s+\d+(?:\.\d+)?/g, '').trim()
  const inputHash = node.status === 'error'
    ? JSON.stringify({ id: task.id, body: task.body || '', prompt: task.prompt || '', data: task.data || {}, checks: task.checks || [], role: task.role || '' })
    : nodeInputHash(project, task).hash
  return JSON.stringify({ status: node.status, error, inputHash,
    executionId: feedbackAllowed(project.workflow) ? project.workflow.executionId : '',
    round: feedbackAllowed(project.workflow) ? project.workflow.round : '',
    attempt: feedbackAllowed(project.workflow) || autoRetry === null ? '' : node.attempts || 0 })
}

export function recoveryContext(project, node) {
  const worker = writerAgent(project, node.id)
  const upstream = new Set(collectUpstream(project, worker?.id || node.id).map(source => source.id))
  for (const edge of project.edges) if (edge.role === 'feedback' && edge.from === node.id) upstream.add(edge.to)
  const candidates = project.nodes.filter(candidate => candidate.type === 'agent' && !candidate.frozen && !candidate.paused
    && (candidate.id === worker?.id || upstream.has(candidate.id)) && getAgentRole(candidate.role, project)?.tools.includes('write_file'))
  return { projectId: project.id, nodeId: node.id, workerId: worker?.id || node.id, round: project.workflow?.round,
    error: String(node.error || '').slice(0, 1600),
    repairCandidates: candidates.map(candidate => ({ nodeId: candidate.id, title: candidate.title, role: candidate.role,
      writeTargets: project.edges.filter(edge => edge.role === 'target' && edge.from === candidate.id).map(edge => edge.to) })) }
}
