import { resolveNodeType, listAgentRoles, listNodeTypes, registerAgentRoleScoped, registerNodeTypeScoped, retireNodeType as hideNodeType, validNodeType } from './node-types.js'
import { executeDeclarativeBehavior } from './src/canvas/declarative-node.js'
import { executeSkillScriptNode } from './src/runtime/skill-script-executor.js'

export function createExtensions() {
  const executors = new Map()
  const templates = new Map()
  const capabilities = new Map()
  function register(map, id, value) {
    const previous = map.get(id)
    const installed = { ...value, previous, disposed: false }
    map.set(id, installed)
    return () => {
      installed.disposed = true
      if (map.get(id) !== installed) return
      let restored = previous
      while (restored?.disposed) restored = restored.previous
      if (restored) map.set(id, restored)
      else map.delete(id)
    }
  }
  const point = {
    version: 3,
    teamWorkflow: { status: 'channel', runner: null },
    skills: { status: 'nodes', runner: null },
    registerTeamRunner(runner) {
      if (typeof runner !== 'function') throw new Error('team runner must be a function')
      point.teamWorkflow = { status: 'ready', runner }
      return () => {
        if (point.teamWorkflow.runner === runner) point.teamWorkflow = { status: 'channel', runner: null }
      }
    },
    registerSkillRunner(runner) {
      if (typeof runner !== 'function') throw new Error('skill runner must be a function')
      point.skills = { status: 'ready', runner }
      return () => {
        if (point.skills.runner === runner) point.skills = { status: 'nodes', runner: null }
      }
    },
    async runTeam(input) {
      if (!point.teamWorkflow.runner) {
        return {
          ok: true,
          channel: true,
          message: '团队节点提供持久通信频道；team_post 向已连接的活会话投递一次，不创建第二个子智能体；尚未开始的队友只有来源都完成时才调度一次。',
          nodeId: input?.node?.id || '',
        }
      }
      return point.teamWorkflow.runner(input)
    },
    async runSkills(input) {
      if (!point.skills.runner) {
        return {
          ok: true,
          message: '技能已经按技能节点接入。用 assign_skills 或连线把技能接到子智能体左侧，生成时会读 SKILL.md 全文。',
          nodeId: input?.node?.id || '',
        }
      }
      return point.skills.runner(input)
    },
    registerNodeType(def) {
      return registerNodeTypeScoped(def)
    },
    registerAgentRole(def) {
      return registerAgentRoleScoped(def)
    },
    registerWorkflowTemplate(definition, build) {
      if (!validNodeType(definition?.id) || typeof build !== 'function') throw new Error('bad-workflow-template')
      return register(templates, definition.id, { definition: structuredClone(definition), build })
    },
    listWorkflowTemplates() { return [...templates.values()].map((item) => structuredClone(item.definition)) },
    workflowTemplate(id) { return templates.get(id)?.build || null },
    registerWorkflowCapability(definition, runtime) {
      if (!validNodeType(definition?.id) || typeof runtime?.status !== 'function' || typeof runtime?.control !== 'function') throw new Error('bad-workflow-capability')
      return register(capabilities, definition.id, { definition: structuredClone(definition), runtime })
    },
    listWorkflowCapabilities() { return [...capabilities.values()].map((item) => structuredClone(item.definition)) },
    workflowCapability(id) { return capabilities.get(id)?.runtime || null },
    capabilityFor(project) {
      const id = project?.workflowBinding?.capabilityId
      if (id) return capabilities.get(id)?.runtime || null
      return [...capabilities.values()].find((item) => item.runtime.matches?.(project))?.runtime || null
    },
    registerNodeExecutor(type, handler) {
      if (!validNodeType(type)) throw new Error('bad-node-type')
      if (typeof handler !== 'function') throw new Error('node executor must be a function')
      const previous = executors.get(type)
      const installed = { handler, previous, disposed: false }
      executors.set(type, installed)
      return () => {
        installed.disposed = true
        if (executors.get(type) !== installed) return
        let restored = previous
        while (restored?.disposed) restored = restored.previous
        if (restored) executors.set(type, restored)
        else executors.delete(type)
      }
    },
    hasRegisteredExecutor(type, executor) { return executors.has(type) || executors.has(executor) },
    nodeExecutor(type, project) {
      const definition = resolveNodeType(type, project)
      if (project && !definition) return null
      const registered = (executors.get(type) || executors.get(definition?.executor))?.handler
      if (registered) return registered
      if (definition?.script) {
        return async (input) => {
          const current = input.project || project ? resolveNodeType(type, input.project || project) : definition
          if (!current?.script) return { ok: false, error: 'bad-script', detail: 'No skill script declared in the owning project' }
          return executeSkillScriptNode(current, input)
        }
      }
      if (!definition?.behavior) return null
      return async (input) => {
        const current = input.project || project ? resolveNodeType(type, input.project || project) : definition
        if (!current?.behavior) return { ok: false, error: 'bad-behavior', detail: 'No portable behavior in the owning project' }
        return executeDeclarativeBehavior(current, input)
      }
    },
    retireNodeType(id) {
      return hideNodeType(id)
    },
    describe(project) {
      return {
        team: point.teamWorkflow.status,
        skills: point.skills.status,
        nodeTypes: listNodeTypes(project),
        agentRoles: listAgentRoles(project),
        edgeTypes: structuredClone(project?.edgeTypes || []),
        executors: [...executors.keys()],
        templates: point.listWorkflowTemplates(),
        workflowCapabilities: point.listWorkflowCapabilities(),
      }
    },
  }
  return point
}
