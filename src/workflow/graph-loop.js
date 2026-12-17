import { resolveNodeType } from '../../node-types.js'

export function needsGraphValue(project, node) {
  const definition = resolveNodeType(node.type, project)
  if (definition?.group === 'text' || definition?.group === 'media') return true
  const consumers = new Set(project.nodes.filter((item) => resolveNodeType(item.type, project)?.group !== 'system').map((item) => item.id))
  return project.edges.some((edge) => edge.from === node.id && consumers.has(edge.to) && !['target', 'skill'].includes(edge.role))
}

export function graphLoopNodes(project) {
  const nodes = project.nodes || []
  const edges = project.edges || []
  const targeted = new Set(edges.filter((edge) => edge.role === 'target').map((edge) => edge.to))
  const runners = nodes.filter((node) => {
    if (node.frozen) return false
    if (node.type === 'agent') return edges.some((edge) => edge.role === 'target' && edge.from === node.id && !nodes.find((target) => target.id === edge.to)?.frozen)
    const definition = resolveNodeType(node.type, project)
    if (!definition) return true
    return definition?.executable && definition.autoRun && (!targeted.has(node.id) || definition.group === 'media')
  })
  const writers = new Set(runners.filter((node) => node.type === 'agent').map((node) => node.id))
  const outputIds = new Set(edges.filter((edge) => edge.role === 'target' && writers.has(edge.from)).map((edge) => edge.to))
  return { runners, outputs: nodes.filter((node) => outputIds.has(node.id) && !node.frozen) }
}
