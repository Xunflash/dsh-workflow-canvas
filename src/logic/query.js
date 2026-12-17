import { currentInputEdge } from '../workflow/round-feedback.js'

export function writerAgent(project, nodeId) {
  const self = (project?.nodes || []).find((node) => node.id === nodeId)
  if (!self) return null
  if (self.type === 'agent') return self
  let best = null
  let rank = -Infinity
  for (const edge of project?.edges || []) {
    if (edge.role !== 'target' || edge.to !== nodeId) continue
    const agent = project.nodes.find((node) => node.id === edge.from && node.type === 'agent')
    const score = edge.priority || 0
    if (agent && (!best || score > rank)) {
      best = agent
      rank = score
    }
  }
  return best
}

export function collectUpstream(project, nodeId) {
  const nodes = new Map(project.nodes.map((node) => [node.id, node]))
  const result = []
  const seen = new Set([nodeId])
  const queue = project.edges.filter((edge) => edge.to === nodeId && edge.role !== 'feedback').map((edge) => edge.from)
  while (queue.length) {
    const id = queue.shift()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const node = nodes.get(id)
    if (node) result.push(node)
    for (const edge of project.edges) if (edge.to === id && edge.role !== 'feedback') queue.push(edge.from)
  }
  return result
}

export function teamsFor(project, nodeId) {
  const byId = new Map((project?.nodes || []).map((node) => [node.id, node]))
  const found = []
  for (const edge of project?.edges || []) {
    if (!currentInputEdge(edge)) continue
    const otherId = edge.from === nodeId ? edge.to : edge.to === nodeId ? edge.from : ''
    const other = byId.get(otherId)
    if (other?.type === 'team' && !found.includes(other)) found.push(other)
  }
  return found
}

export function skillNamesOn(project, node) {
  const names = []
  const push = (name) => {
    const text = String(name || '').trim()
    if (text && !names.includes(text)) names.push(text)
  }
  for (const name of node?.collaboration?.skillNames || []) push(name)
  const byId = new Map((project?.nodes || []).map((item) => [item.id, item]))
  for (const edge of project?.edges || []) {
    if (edge.to !== node?.id || edge.role === 'feedback') continue
    const source = byId.get(edge.from)
    if (source?.type === 'skill') push(source.title)
  }
  return names.slice(0, 12)
}
