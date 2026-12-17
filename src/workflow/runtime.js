import { workflowSummary } from './model.js'
import { retryLimit } from '../runtime/retry-policy.js'

export function createWorkflowRuntime({ extensions, enqueue, canvasFor, schedule, authorize, runtimeStatus }) {
  const controls = new Set()
  const provider = (project) => extensions.capabilityFor(project)
  const unavailable = (project) => Boolean(project?.workflowBinding?.capabilityId && !provider(project))
  const policy = (project) => unavailable(project) ? { managed: true, lockGraph: true, quiet: true, fixedSkills: true, concurrency: 0 } : provider(project)?.policy?.(project) || {}
  const failure = (error) => ({ ok: false, error })
  const execution = {
    policy,
    retryLimit(project, fallback) {
      const rules = policy(project)
      return retryLimit(Object.hasOwn(rules, 'retryLimit') ? rules.retryLimit : fallback)
    },
    managed: (project) => policy(project).managed === true,
    errorCode: (project, kind) => provider(project)?.errorCode?.(kind) || `workflow-${kind}`,
    allowed(project, node) {
      return !project.scaffoldPaused && !project.templateDraft && !unavailable(project) && (provider(project)?.allowed?.(project, node) ?? true)
    },
    publicStatus(project) {
      if (unavailable(project)) return { capabilityId: project.workflowBinding.capabilityId, status: 'blocked', reason: 'workflow-capability-unavailable', controls: [], graphLocked: true }
      const status = provider(project)?.status(project)
      if (status) {
        const capabilityId = project.workflowBinding?.capabilityId || status.capabilityId
          || extensions.listWorkflowCapabilities().find((item) => extensions.workflowCapability(item.id) === provider(project))?.id
        const rules = policy(project)
        return { ...status, ...(capabilityId ? { capabilityId } : {}), graphLocked: rules.lockGraph === true,
          ...(Object.hasOwn(rules, 'retryLimit') ? { retryLimit: retryLimit(rules.retryLimit) } : {}) }
      }
      return {
        status: project.templateDraft ? 'draft' : project.scaffoldPaused ? 'ready' : 'idle',
        controls: project.templateDraft
          ? [{ action: 'start', confirmation: { message: 'workflowStartWarning' } }]
          : project.scaffoldPaused ? [{ action: 'start' }] : [],
        graphLocked: false,
      }
    },
    publicProject(project) {
      if (!project) return project
      const value = provider(project)?.publicProject?.(project) || project
      return { ...value, execution: execution.publicStatus(project) }
    },
    preserveGraph(stored, incoming) {
      if (!stored) return incoming
      if (unavailable(stored) || policy(stored).lockGraph) {
        const positions = new Map(incoming.nodes.map((node) => [node.id, node]))
        incoming.nodes = stored.nodes.map((node) => {
          const next = positions.get(node.id)
          return next ? { ...node, x: next.x, y: next.y, width: next.width, height: next.height, collapsed: next.collapsed } : node
        })
        incoming.edges = structuredClone(stored.edges)
      }
      return provider(stored)?.preserveGraph?.(stored, incoming) || incoming
    },
    skillsFor: (project, node) => provider(project)?.skillsFor?.(project, node) ?? null,
    contextProject: (project, node) => provider(project)?.contextProject?.(project, node) || project,
    validateContext: (project, compiled, skills, node) => provider(project)?.validateContext?.(compiled, skills, node, project) || '',
    workerPolicy(project, node) {
      const runtime = provider(project)
      const value = runtime?.workerPolicy?.(project, node)
      if (!value) return null
      const capabilityId = project.workflowBinding?.capabilityId || extensions.listWorkflowCapabilities().find((item) => extensions.workflowCapability(item.id) === runtime)?.id
      return { ...value, capabilityId }
    },
    workerTools(current) { return extensions.workflowCapability(current()?.workerPolicy?.capabilityId)?.workerTools?.(current) || [] },
    identity: (project) => provider(project)?.identity?.(project) || { workflowId: project.workflow?.executionId || '', round: project.workflow?.round || 1 },
    signalFor: (project, base) => provider(project)?.signalFor?.(project, base) || base,
    reserveGeneration: (project, node, sessionId) => provider(project)?.reserveGeneration?.(project, node, sessionId) || { ok: true },
    acquireSlot: (project, token) => provider(project)?.acquireSlot?.(project, token) ?? true,
    releaseSlot(project, token) { provider(project)?.releaseSlot?.(project.id, token) },
    transactionalExecutor: (project, node) => provider(project)?.transactionalExecutor?.(node) === true,
    advance(project, busy, projects, options) {
      const result = provider(project)?.advance?.(project, busy, projects, options)
      return typeof result === 'object' && result ? result : { changed: result === true }
    },
    notify: (project, send) => provider(project)?.notify?.(project, send) || false,
    nextWake: (project) => provider(project)?.nextWake?.(project) || 0,
    api: {
      workflowStatus(projectId, sessionId) {
        return enqueue(async () => {
          const data = await canvasFor(sessionId).snapshot()
          const project = data.projects[projectId || data.activeProjectId]
          if (!project) return failure('no-project')
          const canvasPaused = data.paused === true || data.settings?.paused === true
          const paused = typeof project.paused === 'boolean' ? project.paused : canvasPaused
          const scheduler = { ...(runtimeStatus(sessionId, project.id) || {}), paused, canvasPaused }
          return { ok: true, projectId: project.id, ...workflowSummary(project), execution: execution.publicStatus(project), paused, canvasPaused, scheduler }
        })
      },
      async workflowControl(projectId, action, options = {}, sessionId) {
        if (!authorize(sessionId)) return failure('canvas-lead-required')
        const project = await enqueue(async () => {
          const data = await canvasFor(sessionId).snapshot()
          return structuredClone(data.projects[projectId || data.activeProjectId] || null)
        })
        if (!project) return failure('no-project')
        if (sessionId && project.executionSessionId && project.executionSessionId !== sessionId) return failure('canvas-owned-by-another-session')
        if (unavailable(project)) return failure('workflow-capability-unavailable')
        const key = `${canvasFor(sessionId).cwd || sessionId || ''}:${project.id}`
        if (controls.has(key)) return failure('workflow-control-busy')
        const status = execution.publicStatus(project)
        const declared = status.controls?.find((item) => item.action === action)
        if (!declared) return { ...failure('workflow-action-unsupported'), detail: 'This action is not currently available. Use the returned execution.controls and any control inputSchema; no workflow state changed.', execution: status }
        if ((declared.confirmation || action === 'start' && project.templateDraft) && options.confirmed !== true) return failure('workflow-confirmation-required')
        controls.add(key)
        try {
          const runtime = provider(project)
          const result = runtime ? await runtime.control(project.id, action, options, sessionId) : { ok: true }
          if (result?.ok !== true) return result || failure('workflow-control-failed')
          if (action === 'start' || action === 'resume') await enqueue(async () => {
            const db = canvasFor(sessionId)
            const data = await db.snapshot()
            const current = data.projects[project.id]
            if (!current) return
            current.templateDraft = false
            current.scaffoldPaused = false
            const fatal = current.blockingAlert?.severity === 'fatal' && current.blockingAlert.pausedCanvas === true
            if (!fatal) {
              current.paused = false
              const canvasPaused = data.paused === true || data.settings?.paused === true
              const foreignLegacy = Object.values(data.projects || {}).some((other) => {
                if (!other || other.id === current.id) return false
                const owner = other.executionSessionId || ''
                return owner && owner !== (sessionId || '') && typeof other.paused !== 'boolean'
              })
              if (canvasPaused && !foreignLegacy) {
                data.paused = false
                data.settings = data.settings || {}
                data.settings.paused = false
              }
            }
            await db.update(() => {})
          })
          if (['start', 'resume'].includes(action)) schedule(sessionId, project.id)
          const next = await execution.api.workflowStatus(project.id, sessionId)
          if (['start', 'resume'].includes(action) && next?.ok) {
            return {
              ...next,
              started: true,
              hint: 'Execution started asynchronously. Yield your turn now and wait for the canvas scheduler to wake you when the workflow settles or blocks; do not poll workflow_status/get_project or dictate child fields via message.',
            }
          }
          return next
        } catch (error) { return { ok: false, error: 'workflow-control-failed', detail: String(error?.message || error).slice(0, 800) } }
        finally { controls.delete(key) }
      },
    },
  }
  return execution
}
