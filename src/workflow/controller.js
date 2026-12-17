import { randomUUID } from 'node:crypto'
import { appendEvent, cleanWorkflow, reportDiagnostic, resetWorkflowNodes, validateWorkflow, workflowSummary } from './model.js'
import { captureRoundFeedback } from './round-feedback.js'

export function prepareWorkflow(project, patch, projects = {}, busy = false) {
  const old = cleanWorkflow(project.workflow)
  const config = { ...old }
  for (const key of ['enabled', 'mode', 'maxRounds', 'workerIds', 'reviewIds', 'recordId', 'requireAcceptance', 'acceptance']) {
    if (patch?.[key] !== undefined) config[key] = patch[key]
  }
  if (patch?.status === 'paused') config.status = 'paused'
  else if (patch?.status === 'running' || !old.enabled && config.enabled) config.status = 'running'
  const next = cleanWorkflow(config)
  const starting = next.enabled && (!old.enabled || !old.executionId || next.mode !== old.mode)
  if (starting) {
    if (busy || project.nodes.some((node) => node.status === 'generating')) return { ok: false, error: 'workflow-busy' }
    next.executionId = randomUUID()
    next.round = 1
    delete next.previousRound
    next.lastFeedback = ''
    next.acceptance = patch?.acceptance || null
    if (next.status !== 'paused') next.status = 'running'
  }
  const extending = next.mode === 'loop' && ['complete', 'exhausted'].includes(old.status) && next.maxRounds > old.maxRounds && !starting
  if (extending) {
    next.status = patch?.status === 'paused' ? 'paused' : 'running'
    next.round = old.round + 1
    const previous = captureRoundFeedback(project)
    if (previous) next.previousRound = previous
    else delete next.previousRound
  }
  const error = validateWorkflow(project, next, projects)
  if (error) return { ok: false, error }
  project.workflow = next
  if (next.enabled && next.mode === 'loop') {
    project.templateDraft = false
    project.scaffoldPaused = false
    project.autoRun = true
  }
  if (['graph-loop', 'review-loop'].includes(project.workflowBinding?.capabilityId)) {
    project.workflowBinding = { ...project.workflowBinding, capabilityId: next.mode === 'loop' ? 'graph-loop' : 'review-loop' }
  }
  if (starting) resetWorkflowNodes(project)
  else if (extending) resetWorkflowNodes(project, { cycleOnly: true })
  appendEvent(project, { kind: 'workflow.configured', message: `Workflow ${next.enabled ? 'enabled' : 'disabled'}; maximum ${next.maxRounds} rounds.` })
  return { ok: true, ...workflowSummary(project) }
}

export function createWorkflowController({ enqueue, canvasFor, schedule, authorize = () => true, runtimeStatus = () => ({}), busy = () => false, configurationError = () => '' }) {
  const failure = (error) => ({ ok: false, error })
  const pick = (data, id) => data.projects[id || data.activeProjectId]
  return {
    configureWorkflow(projectId, patch, sessionId) {
      return enqueue(async () => {
        if (!authorize(sessionId)) return failure('canvas-lead-required')
        const db = canvasFor(sessionId)
        const data = await db.snapshot()
        const project = pick(data, projectId)
        if (!project) return failure('no-project')
        const blocked = configurationError(project)
        if (blocked) return failure(blocked)
        const prepared = prepareWorkflow(project, patch, data.projects, busy(sessionId, project.id))
        if (!prepared.ok) return prepared
        await db.update(() => {})
        schedule(sessionId, project.id)
        return { ok: true, projectId: project.id, ...prepared, scheduler: runtimeStatus(sessionId, project.id) }
      })
    },
    workflowStatus(projectId, sessionId) {
      return enqueue(async () => {
        const data = await canvasFor(sessionId).snapshot()
        const project = pick(data, projectId)
        if (!project) return failure('no-project')
        const canvasPaused = data.paused === true || data.settings?.paused === true
        const paused = typeof project.paused === 'boolean' ? project.paused : canvasPaused
        const scheduler = { ...(runtimeStatus(sessionId, project.id) || {}), paused, canvasPaused }
        return { ok: true, projectId: project.id, ...workflowSummary(project), paused, canvasPaused, scheduler }
      })
    },
    reportDiagnostic(projectId, diagnostic, sessionId) {
      return enqueue(async () => {
        if (!authorize(sessionId)) return failure('canvas-lead-required')
        const db = canvasFor(sessionId)
        const data = await db.snapshot()
        const project = pick(data, projectId)
        if (!project) return failure('no-project')
        let saved
        if (diagnostic?.id) {
          saved = (project.diagnostics || []).find((item) => item.id === diagnostic.id)
          if (!saved) return failure('no-diagnostic')
          if (diagnostic.status !== 'resolved') return failure('diagnostic-resolution-required')
          saved.status = 'resolved'
          appendEvent(project, { kind: 'diagnostic.resolved', message: saved.message, nodeId: saved.nodeId })
        } else saved = reportDiagnostic(project, diagnostic)
        if (!saved) return failure('diagnostic-message-required')
        await db.update(() => {})
        schedule(sessionId, project.id)
        return { ok: true, diagnostic: saved }
      })
    },
  }
}
