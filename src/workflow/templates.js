import { layoutNodes, withMainAgent } from '../../logic.js'
import { prepareWorkflow } from './controller.js'
import { admitWorkflowImport } from './model.js'
import { applyOrchestrationNodeTypes } from './node-type-template.js'
import { nodesWithLead } from './orchestration.js'
import { validateNodeConfig, validateProjectConfig } from './project-config.js'
import { discoverWorkspaceTemplates, loadWorkspaceTemplate } from './workspace-templates.js'

export { validateNodeConfig, validateProjectConfig }

export function createTemplateController({ extensions, enqueue, canvasFor, stateBody, makeProject, normalizeProject, authorize, schedule }) {
  return {
    async listTemplates(sessionId = '') {
      const registered = extensions.listWorkflowTemplates()
      const cwd = sessionId ? canvasFor(sessionId)?.cwd : ''
      const workspace = cwd ? await discoverWorkspaceTemplates(cwd, new Set(registered.map((item) => item.id))) : []
      return { ok: true, templates: [...registered, ...workspace], capabilities: extensions.listWorkflowCapabilities() }
    },
    instantiateTemplate(templateId, input = {}, sessionId, beforeSchedule, declaredTypes) {
      return enqueue(async () => {
        if (!authorize(sessionId)) return { ok: false, error: 'canvas-lead-required' }
        const registered = extensions.listWorkflowTemplates()
        let build = extensions.workflowTemplate(templateId)
        let definition = registered.find((item) => item.id === templateId)
        let fromWorkspace = false
        if (!build || !definition) {
          const cwd = canvasFor(sessionId)?.cwd || ''
          const found = cwd ? await loadWorkspaceTemplate(cwd, templateId, new Set(registered.map((item) => item.id))) : null
          if (found) {
            build = found.build
            definition = found.definition
            fromWorkspace = true
          }
        }
        if (!build || !definition) return { ok: false, error: 'template-not-found' }
        if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'template-input-required' }
        const runtime = definition.capabilityId ? extensions.workflowCapability(definition.capabilityId) : null
        if (definition.capabilityId && !runtime) return { ok: false, error: 'workflow-capability-unavailable' }
        let built = await build(structuredClone(input))
        if (!Array.isArray(built?.nodes) || !Array.isArray(built.edges)) return { ok: false, error: 'template-graph-required' }
        if (runtime?.prepareTemplate) built = await runtime.prepareTemplate(built, input)
        const base = makeProject(input.title || definition.title || '画布工作流')

        const listed = Array.isArray(declaredTypes?.nodeTypes) ? declaredTypes.nodeTypes : null
        const executors = Array.isArray(declaredTypes?.executors) ? declaredTypes.executors : extensions.describe().executors
        const proposal = {
          ...built,
          id: base.id,
          title: input.title || built.title || base.title,
          workflowBinding: definition.capabilityId ? { capabilityId: definition.capabilityId, templateId, version: definition.version || 1 } : undefined,
          ...(listed ? { nodeTypes: listed } : {}),
          ...(declaredTypes?.edgeTypes ? { edgeTypes: declaredTypes.edgeTypes } : {}),
          ...(declaredTypes?.agentRoles ? { agentRoles: declaredTypes.agentRoles } : {}),
        }
        const validated = validateProjectConfig(proposal, true, executors)
        if (!validated.ok) return validated
        let project = normalizeProject({ ...proposal, nodes: nodesWithLead(proposal.nodes, proposal.edges) }, executors, { registerNodeTypes: false, layoutMissing: true })
        project.executionSessionId = sessionId || ''
        const db = canvasFor(sessionId)
        const current = await db.snapshot()

        project.templateDraft = false
        const keepPaused = fromWorkspace && built.autoRun === false
        project.autoRun = !keepPaused
        if (keepPaused && !project.workflow?.enabled) project.scaffoldPaused = true
        const admission = admitWorkflowImport(project, current.projects)
        if (!admission.ok) return admission
        if (admission.prepare) {
          const workflowPatch = keepPaused ? { ...project.workflow, status: 'paused' } : project.workflow
          const prepared = prepareWorkflow(project, workflowPatch, current.projects, false)
          if (!prepared.ok) return prepared
        }
        const admitted = applyOrchestrationNodeTypes(project.nodeTypes, { executors, atomic: true })
        if (admitted.errors.length) return { ok: false, error: admitted.errors[0].error, detail: JSON.stringify(admitted.errors) }
        if (project.nodeTypes) project.nodeTypes = admitted.types
        project = withMainAgent(normalizeProject(project, executors))
        if (Array.isArray(project.nodeTypeErrors) && project.nodeTypeErrors.length) {
          return { ok: false, error: project.nodeTypeErrors[0].error, detail: JSON.stringify(project.nodeTypeErrors) }
        }
        project.nodes = layoutNodes(project.nodes, project.edges, project.nodeTypes)
        const data = await db.update((data) => { data.projects[project.id] = project; data.activeProjectId = project.id })
        const saved = await stateBody(data, db.cwd)

        if (saved?.ok && saved.project && typeof beforeSchedule === 'function') {
          const hooked = await beforeSchedule(saved)
          if (hooked?.ok === false) return hooked
        }
        if (saved?.ok && saved.project && !keepPaused && typeof schedule === 'function') schedule(sessionId, saved.project.id)
        return saved
      }).catch((failure) => ({ ok: false, error: failure.code || 'template-invalid', detail: failure.message }))
    },
  }
}
