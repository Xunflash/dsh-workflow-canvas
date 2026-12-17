import { advanceWorkflow, reviewLoopCapabilityMatch, reviewLoopRoleGapsOnly } from './model.js'
import { advanceGraphLoop } from './graph-loop-runtime.js'
import textEvolution from '../../templates/text-skill-evolution.orchestration.json' with { type: 'json' }
import htmlDelivery from '../../templates/html-delivery.orchestration.json' with { type: 'json' }

export function installWorkflowCapabilities(options, controller) {
  const offHtml = options.extensions.registerWorkflowTemplate({ id: 'html-delivery', version: 1, title: htmlDelivery.title,
    description: 'Plan, implement and inspect an HTML artifact using portable cards, roles and typed connections.',
    parameters: { goal: htmlDelivery.nodeTypes[0].defaults.data.goal, file: 'pelican-bike.html', maxRounds: 2 } }, (input = {}) => {
    const graph = structuredClone(htmlDelivery)
    const brief = graph.nodeTypes.find((item) => item.id === 'delivery-brief').defaults.data
    if (typeof input.goal === 'string') brief.goal = input.goal
    if (typeof input.file === 'string') brief.file = input.file
    if (input.maxRounds !== undefined) {
      if (!Number.isSafeInteger(input.maxRounds) || input.maxRounds < 1) throw new Error('invalid-round-limit')
      graph.workflow.maxRounds = input.maxRounds
    }
    return graph
  })
  const offTextEvolution = options.extensions.registerWorkflowTemplate({ id: 'text-skill-evolution', version: 1, title: textEvolution.title,
    description: 'Revise a text skill on a fixed sample with feedback from the preceding round.',
    parameters: { seed: textEvolution.nodes.find((node) => node.id === 'seed').body, specimen: textEvolution.nodes.find((node) => node.id === 'specimen').body, maxRounds: textEvolution.workflow.maxRounds } }, (input = {}) => {
    const graph = structuredClone(textEvolution)
    for (const id of ['seed', 'specimen']) if (typeof input[id] === 'string') graph.nodes.find((node) => node.id === id).body = input[id]
    if (input.maxRounds !== undefined) {
      if (!Number.isSafeInteger(input.maxRounds) || input.maxRounds < 1) throw new Error('invalid-round-limit')
      graph.workflow.maxRounds = input.maxRounds
    }
    return graph
  })
  const offLoop = options.extensions.registerWorkflowCapability({ id: 'graph-loop', title: 'Graph loop', skill: 'graph-loop',
    description: 'Repeat the executable graph in dependency order up to the declared round limit.' }, {
    matches: (project) => project.workflow?.enabled === true && project.workflow.mode === 'loop',
    readSkill: (name) => options.readSkillBody('', name),
    policy: () => ({ managed: true, retryLimit: null }),
    allowed: (project) => !project.workflow?.enabled || project.workflow.status === 'running',
    advance: (project, busy, projects, options) => advanceGraphLoop(project, busy, options),
    status(project) {
      const flow = project.workflow
      return { capabilityId: 'graph-loop', title: project.title, status: flow.status, round: flow.round, maxRounds: flow.maxRounds,
        history: project.events.map((event) => ({ ...event, nodeTitle: project.nodes.find((node) => node.id === event.nodeId)?.title || event.nodeId })),
        reason: project.nodes.filter((node) => node.status === 'error' || node.status === 'generating').map((node) => `${node.title || node.id}: ${node.status === 'error' ? node.error : 'running'}`).join('\n'),
        details: { workflow: flow, diagnostics: project.diagnostics },
        controls: flow.status === 'paused' ? [{ action: 'resume' }] : flow.status === 'running' ? [{ action: 'pause' }] : [] }
    },
    control(projectId, action, options, sessionId) {
      if (!['pause', 'resume'].includes(action)) return { ok: false, error: 'workflow-action-unsupported' }
      return controller.configureWorkflow(projectId, { status: action === 'pause' ? 'paused' : 'running' }, sessionId)
    },
  })
  const off = options.extensions.registerWorkflowCapability({ id: 'review-loop', title: 'Reviewed iteration', skill: 'theater-canvas',
    description: 'Compose bounded iterations from arbitrary workers, independent reviews, records and acceptance outputs.' }, {
    matches: (project) => reviewLoopCapabilityMatch(project),
    readSkill: (name) => options.readSkillBody('', name),
    allowed: (project) => !reviewLoopCapabilityMatch(project) || !['paused', 'complete', 'exhausted'].includes(project.workflow?.status),
    advance: (project, busy, projects, options) => {
      if (busy || !reviewLoopCapabilityMatch(project) || reviewLoopRoleGapsOnly(project, projects || {})) return { changed: false }
      return advanceWorkflow(project, projects, options)
    },
    status(project) {
      const flow = project.workflow
      return { capabilityId: 'review-loop', title: project.title, status: project.templateDraft ? 'draft' : flow.status, round: flow.round, maxRounds: flow.maxRounds,
        reason: flow.lastFeedback, history: project.events, details: { workflow: flow, diagnostics: project.diagnostics },
        controls: project.templateDraft ? [{ action: 'start', confirmation: { message: 'workflowStartWarning' } }]
          : flow.status === 'paused' ? [{ action: 'resume' }] : ['running', 'revising'].includes(flow.status) ? [{ action: 'pause' }] : [] }
    },
    control(projectId, action, options, sessionId) {
      if (!['start', 'pause', 'resume'].includes(action)) return { ok: false, error: 'workflow-action-unsupported' }
      if (action === 'start' && options.confirmed !== true) return { ok: false, error: 'workflow-confirmation-required' }
      return controller.configureWorkflow(projectId, { status: action === 'pause' ? 'paused' : 'running' }, sessionId)
    },
  })
  return { compatibility: {}, dispose() { off(); offLoop(); offHtml(); offTextEvolution() } }
}
