import { randomUUID } from 'node:crypto'
import { getAgentRole, hasOutputValue, resolveNodeType } from '../../node-types.js'
import { retryBlocked, retryPending } from '../runtime/retry-policy.js'
import { graphLoopNodes } from './graph-loop.js'
import { feedbackAllowed } from './round-feedback.js'

const ID = /^[a-zA-Z0-9_-]{1,80}$/
const STATES = ['idle', 'running', 'revising', 'awaiting-acceptance', 'complete', 'exhausted', 'paused']
const text = (value, max = 4000) => typeof value === 'string' ? value.slice(0, max) : ''
const ids = (value) => [...new Set((Array.isArray(value) ? value : []).filter((id) => typeof id === 'string' && ID.test(id)))].slice(0, 80)
const integer = (value, fallback) => Number.isFinite(Number(value)) ? Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, Math.round(Number(value)))) : fallback

export function cleanWorkflow(value) {
  const loop = value?.mode === 'loop'
  return {
    enabled: value?.enabled === true,
    ...(loop ? { mode: 'loop' } : {}),
    executionId: text(value?.executionId, 80),
    status: STATES.includes(value?.status) ? value.status : 'idle',
    round: integer(value?.round, 1),
    maxRounds: integer(value?.maxRounds, 6),
    ...(loop && Number.isSafeInteger(value.previousRound?.round) && value.previousRound.round > 0 && value.previousRound.round === value.round - 1 && Array.isArray(value.previousRound.values)
      ? { previousRound: structuredClone(value.previousRound) } : {}),
    workerIds: ids(value?.workerIds),
    reviewIds: ids(value?.reviewIds),
    recordId: text(value?.recordId, 80),
    requireAcceptance: value?.requireAcceptance === true,
    acceptance: value?.acceptance && typeof value.acceptance === 'object' ? {
      projectId: text(value.acceptance.projectId, 80),
      nodeIds: ids(value.acceptance.nodeIds),
    } : null,
    lastFeedback: text(value?.lastFeedback, 12000),
  }
}

export function cleanEvents(value) {
  return (Array.isArray(value) ? value : []).slice(-300).map((item) => ({
    id: text(item?.id, 80) || randomUUID(),
    at: text(item?.at, 40),
    kind: text(item?.kind, 80),
    nodeId: text(item?.nodeId, 80),
    sessionId: text(item?.sessionId, 80),
    workflowId: text(item?.workflowId, 80),
    round: integer(item?.round, 1),
    message: text(item?.message),
  })).filter((item) => item.kind)
}

export function cleanDiagnostics(value) {
  return (Array.isArray(value) ? value : []).slice(-200).map((item) => ({
    id: text(item?.id, 80) || randomUUID(),
    at: text(item?.at, 40),
    kind: text(item?.kind, 80) || 'session',
    nodeId: text(item?.nodeId, 80),
    sessionId: text(item?.sessionId, 80),
    workflowId: text(item?.workflowId, 80),
    round: integer(item?.round, 1),
    status: item?.status === 'resolved' ? 'resolved' : 'open',
    message: text(item?.message),
  })).filter((item) => item.message)
}

export function appendEvent(project, event) {
  project.events = cleanEvents([...(project.events || []), {
    id: randomUUID(), at: new Date().toISOString(), ...event,
    workflowId: project.workflow?.executionId || '', round: project.workflow?.round || 1,
  }])
}

export function reportDiagnostic(project, diagnostic) {
  const next = cleanDiagnostics([{ ...diagnostic, at: new Date().toISOString(),
    workflowId: project.workflow?.executionId || '', round: project.workflow?.round || 1 }])[0]
  if (!next) return null
  const existing = (project.diagnostics || []).find((item) => item.workflowId === next.workflowId && item.round === next.round && item.nodeId === next.nodeId
    && item.sessionId === next.sessionId && item.message === next.message && item.kind === next.kind && item.status === next.status)
  if (existing) return existing
  project.diagnostics = cleanDiagnostics([...(project.diagnostics || []), next])
  appendEvent(project, { kind: 'diagnostic', nodeId: next.nodeId, sessionId: next.sessionId, message: next.message })
  return next
}

export function reviewLoopShape(workflow) {
  if (!workflow || workflow.enabled !== true || workflow.mode === 'loop') return false
  const workers = Array.isArray(workflow.workerIds) ? workflow.workerIds : []
  const reviews = Array.isArray(workflow.reviewIds) ? workflow.reviewIds : []
  return workers.length > 0 && reviews.length > 0 && Boolean(workflow.recordId)
}

const REVIEW_LOOP_ROLE_GAPS = new Set([
  'workflow-worker-required',
  'workflow-review-output-required',
  'workflow-record-required',
  'workflow-reviewer-required',
  'workflow-readonly-reviewer-required',
  'workflow-recorder-required',
  'workflow-worker-output-required',
  'workflow-acceptance-required',
  'workflow-acceptance-node-required',
])

const REVIEW_LOOP_IMPORT_HELD = new Set([
  ...REVIEW_LOOP_ROLE_GAPS,
  'workflow-overlapping-output',
  'workflow-round-limit',
  'workflow-split-template-expand-first',
])

function workflowSeenByPrepare(project) {
  const patch = project?.workflow
  const old = cleanWorkflow(patch)
  const config = { ...old }
  for (const key of ['enabled', 'mode', 'maxRounds', 'workerIds', 'reviewIds', 'recordId', 'requireAcceptance', 'acceptance']) {
    if (patch?.[key] !== undefined) config[key] = patch[key]
  }
  const next = cleanWorkflow(config)
  const starting = next.enabled && (!old.enabled || !old.executionId)
  if (starting) {
    if (!next.executionId) next.executionId = 'import-check'
    next.round = 1
    next.lastFeedback = ''
    next.acceptance = patch?.acceptance || null
  }
  return next
}

function acceptanceStandIn(project, workflow) {
  const acceptance = workflow?.acceptance
  if (!acceptance?.projectId || acceptance.projectId === project?.id || !Array.isArray(acceptance.nodeIds) || !acceptance.nodeIds.length) return {}
  return {
    [acceptance.projectId]: {
      id: acceptance.projectId,
      nodes: acceptance.nodeIds.map((id) => ({ id })),
    },
  }
}

function workflowProblems(project, workflow, projects = {}) {
  if (!workflow?.enabled) return []
  if (!workflow.executionId) return ['workflow-execution-required']
  if (workflow.mode === 'loop') return graphLoopNodes(project).runners.length ? [] : ['workflow-executable-required']
  if (!reviewLoopShape(workflow)) return ['workflow-members-required']
  const nodes = new Map((project?.nodes || []).map((node) => [node.id, node]))
  const problems = []
  if (workflow.round > workflow.maxRounds) problems.push('workflow-round-limit')
  if (workflow.workerIds.some((id) => nodes.get(id)?.type !== 'agent')) problems.push('workflow-worker-required')
  if (workflow.reviewIds.some((id) => !nodes.has(id) || nodes.get(id)?.type === 'agent')) problems.push('workflow-review-output-required')
  if (!nodes.has(workflow.recordId) || nodes.get(workflow.recordId)?.type !== 'record') problems.push('workflow-record-required')
  const outputs = new Set([...workflow.reviewIds, workflow.recordId])
  if (outputs.size !== workflow.reviewIds.length + 1) problems.push('workflow-overlapping-output')
  const writers = (id) => (project.edges || []).filter((edge) => edge.role === 'target' && edge.to === id).map((edge) => edge.from)
  const reviewWriters = workflow.reviewIds.flatMap(writers)
  if (workflow.reviewIds.some((id) => writers(id).length !== 1) || reviewWriters.some((id) => nodes.get(id)?.type !== 'agent')) problems.push('workflow-reviewer-required')
  if (new Set(reviewWriters).size !== workflow.reviewIds.length) problems.push('workflow-reviewer-not-independent')
  if (reviewWriters.some((id) => workflow.workerIds.includes(id))) problems.push('workflow-reviewer-not-independent')
  if (reviewWriters.some((id) => {
    const role = getAgentRole(nodes.get(id)?.role, project)
    return !role || role.retired || !role.tools.some((tool) => ['git_read', 'read_file'].includes(tool)) || role.tools.some((tool) => ['write_file', 'run_check'].includes(tool))
  })) problems.push('workflow-readonly-reviewer-required')
  const recordWriters = writers(workflow.recordId)
  if (recordWriters.length !== 1 || nodes.get(recordWriters[0])?.type !== 'agent' || reviewWriters.includes(recordWriters[0]) || workflow.workerIds.includes(recordWriters[0])) problems.push('workflow-recorder-required')
  const actors = [...workflow.workerIds, ...reviewWriters, ...recordWriters]
  if (actors.some((id) => nodes.get(id)?.dispatch === 'split'
    && (project.edges || []).filter((edge) => edge.role === 'target' && edge.from === id).length > 1)) problems.push('workflow-split-template-expand-first')
  if (workflow.workerIds.some((id) => !(project.edges || []).some((edge) => edge.role === 'target' && edge.from === id))) problems.push('workflow-worker-output-required')
  if (workflow.acceptance) {
    const acceptance = projects?.[workflow.acceptance.projectId]
    const nodeIds = Array.isArray(workflow.acceptance.nodeIds) ? workflow.acceptance.nodeIds : []
    if (!acceptance || acceptance.id === project?.id || !nodeIds.length) problems.push('workflow-acceptance-required')
    else if (!Array.isArray(acceptance.nodes) || nodeIds.some((id) => !acceptance.nodes.some((node) => node?.id === id))) problems.push('workflow-acceptance-node-required')
  }
  return problems
}

export function validateWorkflow(project, workflow, projects = {}) {
  if (!feedbackAllowed(workflow) && project.edges?.some((edge) => edge.role === 'feedback')) return 'feedback-requires-graph-loop'
  return workflowProblems(project, workflow, projects)[0] || ''
}

export function reviewLoopRoleGapsOnly(project, projects = {}) {
  const seen = workflowSeenByPrepare(project)
  if (!reviewLoopShape(seen)) return false
  const problems = workflowProblems(project, seen, projects)
  return problems.length > 0 && problems.every((code) => REVIEW_LOOP_ROLE_GAPS.has(code))
}

function prepareAccepted(project) {
  const executionId = typeof project?.workflow?.executionId === 'string' ? project.workflow.executionId : ''
  if (!executionId) return false
  return (project?.events || []).some((event) => event?.kind === 'workflow.configured' && event.workflowId === executionId)
}

function importHeldOnly(project, projects = {}) {
  const seen = workflowSeenByPrepare(project)
  if (!reviewLoopShape(seen)) return false
  const problems = workflowProblems(project, seen, projects)
  return problems.length > 0 && problems.every((code) => REVIEW_LOOP_IMPORT_HELD.has(code))
}

export function reviewLoopCapabilityMatch(project) {
  if (!reviewLoopShape(project?.workflow)) return false
  const projects = prepareAccepted(project) ? acceptanceStandIn(project, workflowSeenByPrepare(project)) : {}
  return !importHeldOnly(project, projects)
}

function blockingWorkflowError(project, projects = {}) {
  const seen = workflowSeenByPrepare(project)
  if (!reviewLoopShape(seen)) return ''
  return workflowProblems(project, seen, projects).find((code) => !REVIEW_LOOP_IMPORT_HELD.has(code)) || ''
}

export function admitWorkflowImport(project, projects = {}) {
  if (!feedbackAllowed(project?.workflow) && project?.edges?.some((edge) => edge.role === 'feedback')) return { ok: false, error: 'feedback-requires-graph-loop' }
  if (project?.workflow?.enabled && project.workflow.mode === 'loop') {
    const workflow = cleanWorkflow({ enabled: true, mode: 'loop', maxRounds: project.workflow.maxRounds })
    const error = validateWorkflow(project, { ...workflow, executionId: 'import-check' }, projects)
    if (error) return { ok: false, error }
    project.workflow = workflow
    return { ok: true, prepare: true }
  }
  if (!reviewLoopShape(project?.workflow)) return { ok: true, prepare: false }
  const blocking = blockingWorkflowError(project, projects)
  if (blocking) return { ok: false, error: blocking }
  const prepare = !importHeldOnly(project, projects)
  if (!prepare && project.workflowBinding?.capabilityId === 'review-loop') delete project.workflowBinding
  return { ok: true, prepare }
}

export function reviewVerdict(node) {
  const first = String(node?.body || '').trim().split(/\r?\n/, 1)[0].trim()
  return /^pass(?:\s|$)/i.test(first) ? 'pass' : 'revise'
}

function reset(node) {
  node.status = 'idle'
  node.error = ''
  node.inputHash = ''
  node.attempts = 0
  node.resumeAt = ''
  node.liveSessionId = ''
  if (Object.hasOwn(node, 'skipReason')) delete node.skipReason
}

function clearArtifacts(node) {
  node.output = {}
  node.media = null
  node.images = []
  node.poster = null
  node.lastRequest = null
}

export function hasWorkflowOutput(node, project = null) {
  if (!node || node.status !== 'done') return false
  if (resolveNodeType(node.type, project)?.group === 'media') {
    return Boolean(node.media?.id || node.media?.remoteUrl || node.images?.length)
  }
  return Boolean(node.media?.id || node.media?.remoteUrl || node.images?.length || hasOutputValue(node.body) || hasOutputValue(node.output))
}

function feedbackCycleNodeIds(project, nodes, activeFeedbackEdge = null) {
  const feedback = (project.edges || []).filter((edge) => edge.role === 'feedback' && nodes.has(edge.from) && nodes.has(edge.to) && !nodes.get(edge.to)?.frozen)
  if (!feedback.length) return null
  const forward = new Map()
  const targetWriters = new Map()
  for (const edge of project.edges || []) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) continue
    if (edge.role === 'target') {
      if (!targetWriters.has(edge.to)) targetWriters.set(edge.to, [])
      targetWriters.get(edge.to).push(edge.from)
    }
    if (edge.role === 'feedback' || edge.role === 'skill') continue
    if (!forward.has(edge.from)) forward.set(edge.from, [])
    forward.get(edge.from).push(edge.to)
  }
  const active = typeof activeFeedbackEdge === 'function'
    ? feedback.filter((edge) => activeFeedbackEdge(edge, { nodes, targetWriters }))
    : feedback
  const seeds = active.length ? active : feedback
  const queue = []
  const seen = new Set()
  const enqueue = (id) => {
    if (!id || seen.has(id) || !nodes.has(id) || nodes.get(id)?.frozen) return
    seen.add(id)
    queue.push(id)
  }
  for (const edge of seeds) {
    enqueue(edge.to)
    const targetNode = nodes.get(edge.to)
    if (targetNode && targetNode.type !== 'agent') {
      for (const writerId of targetWriters.get(edge.to) || []) enqueue(writerId)
    }
  }
  for (let index = 0; index < queue.length; index += 1) {
    const id = queue[index]
    for (const nextId of forward.get(id) || []) enqueue(nextId)
  }
  return seen
}

export function resetWorkflowNodes(project, { cycleOnly = false, activeFeedbackEdge = null } = {}) {
  const flow = project.workflow
  const nodes = new Map(project.nodes.map((node) => [node.id, node]))
  const loop = flow.mode === 'loop' ? graphLoopNodes(project) : null
  const cycleIds = loop && cycleOnly ? feedbackCycleNodeIds(project, nodes, activeFeedbackEdge) : null
  const actors = new Set(loop
    ? loop.runners.filter((node) => !cycleIds || cycleIds.has(node.id)).map((node) => node.id)
    : flow.workerIds)
  const outputs = new Set(loop
    ? loop.outputs.filter((node) => !cycleIds || cycleIds.has(node.id)).map((node) => node.id)
    : [...flow.reviewIds, flow.recordId])
  for (const edge of project.edges || []) {
    if (!loop && edge.role === 'target' && outputs.has(edge.to)) actors.add(edge.from)
  }
  for (const edge of project.edges || []) {
    if (edge.role !== 'target' || !actors.has(edge.from)) continue
    if (!loop || !nodes.get(edge.to)?.frozen) outputs.add(edge.to)
    Object.assign(edge, { readHash: '', targetHash: '', sourceStamp: '', selfStamp: '', verdict: '', loopCount: 0 })
  }
  for (const id of actors) if (nodes.has(id)) {
    const node = nodes.get(id)
    reset(node)
    if (loop && node.type !== 'agent') clearArtifacts(node)
  }
  for (const id of outputs) {
    const node = nodes.get(id)
    if (!node) continue
    reset(node)
    node.body = ''
    clearArtifacts(node)
  }
  for (const node of project.nodes || []) if (node.status === 'skipped') reset(node)
}

function revise(project, feedback) {
  const flow = project.workflow
  flow.lastFeedback = feedback.slice(0, 12000)
  if (flow.round >= flow.maxRounds) {
    flow.status = 'exhausted'
    appendEvent(project, { kind: 'workflow.exhausted', message: flow.lastFeedback })
    return { changed: true, transition: 'exhausted' }
  }
  flow.round += 1
  flow.status = 'revising'
  for (const id of flow.workerIds) {
    const node = project.nodes.find((item) => item.id === id)
    if (!node) continue
    const marker = '\n\n[workflow-feedback]\n'
    node.body = String(node.body || '').split(marker)[0] + marker + flow.lastFeedback
  }
  resetWorkflowNodes(project)
  appendEvent(project, { kind: 'workflow.revise', message: flow.lastFeedback })
  return { changed: true, transition: 'revise' }
}

function runFor(node, targetId, flow) {
  return (node.runs || []).findLast((run) => run.workflowId === flow.executionId && run.round === flow.round
    && run.targetId === targetId && typeof run.sessionId === 'string' && run.sessionId.trim()
    && run.status === 'done' && !run.error && !(run.errors || []).length)
}

function workflowEvidence(project, flow, nodes) {
  const reviewWriters = project.edges.filter((edge) => edge.role === 'target' && flow.reviewIds.includes(edge.to)).map((edge) => edge.from)
  const recordWriter = project.edges.find((edge) => edge.role === 'target' && edge.to === flow.recordId)?.from
  const actors = [...new Set([...flow.workerIds, ...reviewWriters, recordWriter])]
  const missing = []
  for (const id of actors) {
    const node = nodes.get(id)
    if (node?.status !== 'done') continue
    const targets = project.edges.filter((edge) => edge.role === 'target' && edge.from === id)
    for (const edge of targets) {
      const run = runFor(node, edge.to, flow)
      if (!run) missing.push({ nodeId: id, message: `[${id} -> ${edge.to}] completed without a successful session in workflow ${flow.executionId}, round ${flow.round}` })
    }
  }
  return { actors: actors.map((id) => nodes.get(id)), missing }
}

function pendingRecovery(project, autoRetry) {
  const nodes = new Map(project.nodes.map((node) => [node.id, node]))
  return project.nodes.some((node) => {
    if (node.status !== 'error') return false
    if (node.paused || node.frozen || retryBlocked(node)) return true
    const definition = resolveNodeType(node.type, project)
    const writers = (project.edges || []).filter((edge) => edge.role === 'target' && edge.to === node.id).map((edge) => nodes.get(edge.from)).filter(Boolean)
    return (writers.length === 0 || definition?.executable && definition.autoRun) && retryPending(node, autoRetry)
      || writers.some((writer) => retryPending(writer, autoRetry))
  })
}

export function advanceWorkflow(project, projects = {}, { autoRetry = null } = {}) {
  const flow = project.workflow = cleanWorkflow(project.workflow)
  if (!reviewLoopShape(flow) || ['paused', 'complete', 'exhausted'].includes(flow.status)) return { changed: false }
  const invalid = validateWorkflow(project, flow, projects)

  if (invalid === 'workflow-round-limit') {
    flow.status = 'paused'
    reportDiagnostic(project, { kind: 'workflow', message: invalid })
    return { changed: true, transition: 'paused' }
  }
  if (invalid) return { changed: false }
  const nodes = new Map(project.nodes.map((node) => [node.id, node]))
  if (project.nodes.some((node) => node.status === 'generating')) return { changed: false }
  const workers = flow.workerIds.map((id) => nodes.get(id))
  const activeIds = new Set([...flow.workerIds, ...flow.reviewIds, flow.recordId])
  for (const edge of project.edges || []) if (edge.role === 'target' && activeIds.has(edge.to)) activeIds.add(edge.from)
  for (const edge of project.edges || []) if (edge.role === 'target' && activeIds.has(edge.from)) activeIds.add(edge.to)
  const failedActor = project.nodes.some((node) => activeIds.has(node.id) && node.status === 'error')
  if (flow.status === 'revising' && !failedActor && workers.some((node) => !['done', 'error'].includes(node.status))) return { changed: false }
  const reviews = flow.reviewIds.map((id) => nodes.get(id))
  const record = nodes.get(flow.recordId)
  const errors = project.nodes.filter((node) => node.status === 'error')
  if (pendingRecovery(project, autoRetry)) return { changed: false }

  const diagnostics = (project.diagnostics || []).filter((item) => item.round === flow.round && item.status !== 'resolved'
    && (item.workflowId === flow.executionId || item.workflowId === ''))

  if (errors.length) return revise(project, errors.map((node) => `[${node.id}] ${node.error || 'node failed'}`).join('\n'))
  const evidence = workflowEvidence(project, flow, nodes)
  if (evidence.missing.length) {
    for (const issue of evidence.missing) reportDiagnostic(project, { kind: 'workflow-evidence', ...issue })
    return revise(project, evidence.missing.map((issue) => issue.message).join('\n'))
  }
  if (workers.some((node) => node.status !== 'done')) return { changed: false }
  const workerOutputs = project.edges.filter((edge) => edge.role === 'target' && flow.workerIds.includes(edge.from)).map((edge) => nodes.get(edge.to))
  const missingOutputs = workerOutputs.filter((node) => !hasWorkflowOutput(node, project))
  if (missingOutputs.length) return revise(project, missingOutputs.map((node) => `[${node?.id || 'missing'}] worker completed without a completed output`).join('\n'))
  if (evidence.actors.some((node) => node?.status !== 'done')) return { changed: false }
  const unfinished = [...reviews.filter((node) => !hasWorkflowOutput(node, project)), ...(record.status !== 'done' || !String(record.body || '').trim() ? [record] : [])]
  if (unfinished.length) return revise(project, unfinished.map((node) => `[${node.id}] agent completed without a completed review or record output`).join('\n'))
  const rejected = reviews.filter((node) => reviewVerdict(node) !== 'pass')
  if (rejected.length || diagnostics.length) {
    return revise(project, [...rejected.map((node) => `[${node.id}] ${node.body}`), ...diagnostics.map((item) => `[${item.kind}:${item.sessionId}] ${item.message}`)].join('\n\n'))
  }
  if (flow.requireAcceptance) {
    const acceptance = flow.acceptance && projects[flow.acceptance.projectId]
    if (!acceptance) return { changed: false }
    if (pendingRecovery(acceptance, autoRetry)) return { changed: false }
    const selected = acceptance.nodes.filter((node) => flow.acceptance.nodeIds.includes(node.id))
    const issues = [...acceptance.nodes.filter((node) => node.status === 'error').map((node) => `[${node.id}] ${node.error}`),
      ...(acceptance.diagnostics || []).filter((item) => item.status !== 'resolved').map((item) => `[${item.kind}] ${item.message}`)]
    if (issues.length) return revise(project, `Acceptance ${acceptance.id} failed:\n${issues.join('\n')}`)
    if (selected.length !== flow.acceptance.nodeIds.length || selected.some((node) => !hasWorkflowOutput(node, acceptance))) return { changed: false }
  }
  flow.status = 'complete'
  appendEvent(project, {
    kind: 'workflow.complete',
    message: flow.requireAcceptance
      ? `Round ${flow.round} passed reviews and acceptance.`
      : `Round ${flow.round} passed reviews.`,
  })
  return { changed: true, transition: 'complete' }
}

export function workflowSummary(project) {
  return { workflow: cleanWorkflow(project?.workflow), diagnostics: cleanDiagnostics(project?.diagnostics), events: cleanEvents(project?.events), nodes: (project?.nodes || []).map(({ id, type, status, error, attempts, resumeAt }) => ({ id, type, status, error, attempts, resumeAt })) }
}
