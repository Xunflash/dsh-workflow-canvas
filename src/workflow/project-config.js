import { mergeNodeData } from '../../logic.js'
import { agentRole, getAgentRole, resolveNodeType } from '../../node-types.js'
import { normalizeDeclarativeSpec, validateDeclarativeConfig } from '../canvas/declarative-node.js'
import { validateGraphTypes } from '../canvas/graph-types.js'
import { validateChecks } from '../runtime/check-commands.js'
import { validateGraphTopology } from './graph-admission.js'
import { validateOrchestrationNodeTypes } from './node-type-template.js'
import { nodesWithLead } from './orchestration.js'

export function validateNodeConfig(project, node, applyDefaults = true) {
  const role = node.type === 'agent' ? agentRole(node.role) : ''
  if (role && (!getAgentRole(role, project) || getAgentRole(role, project).retired)) return { ok: false, error: 'agent-role-unavailable', nodeId: node.id, role }
  const checks = validateChecks(node.checks)
  if (!checks.ok) return { ...checks, nodeId: node.id }
  if (node.checks?.length && (node.type !== 'agent' || !getAgentRole(agentRole(node.role), project)?.tools.includes('run_check'))) {
    return { ok: false, error: 'check-role-mismatch', nodeId: node.id, detail: 'Declared checks require an agent role with run_check, such as developer or runner.' }
  }
  const definition = resolveNodeType(node.type, project)
  if (!definition) return { ok: false, error: 'unknown-node-type', detail: node.type }
  const checked = validateDeclarativeConfig(definition, node.data, { applyDefaults })
  if (!checked.ok || !applyDefaults) return checked
  return validateDeclarativeConfig(definition, mergeNodeData(definition.defaults?.data, checked.value), { applyDefaults })
}

export function validateProjectConfig(project, applyDefaults = true, executors) {
  const types = validateGraphTypes(project, getAgentRole)
  if (!types.ok) return types
  if (Array.isArray(project.nodeTypes)) {
    const declarations = validateOrchestrationNodeTypes(project.nodeTypes, { executors })
    if (!declarations.ok) return { ok: false, error: declarations.errors[0].error, detail: JSON.stringify(declarations.errors) }
  }
  for (const declaration of project.nodeTypes || []) {
    const checked = normalizeDeclarativeSpec(declaration)
    if (!checked.ok) return checked
  }
  const checked = (project.nodes || []).map((node) => validateNodeConfig(project, node, applyDefaults))
  const invalid = checked.find((result) => !result.ok)
  if (invalid) return invalid
  const topology = validateGraphTopology({ ...project, nodes: nodesWithLead(project.nodes, project.edges) })
  if (!topology.ok) return topology
  for (let index = 0; index < checked.length; index += 1) project.nodes[index].data = checked[index].value
  return { ok: true }
}
