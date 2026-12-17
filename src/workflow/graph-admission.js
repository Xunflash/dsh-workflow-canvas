import { resolveNodeType } from '../../node-types.js'
import { edgeRole } from '../canvas/graph-types.js'
import { conditionRefs, validateCondition } from './condition.js'

const ROLES = new Set(['source', 'feedback', 'skill', 'target'])

export function validateNodeReferences(node) {
  const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id)
  if (node.id != null && !validId(node.id)) return { ok: false, error: 'bad-node-id', detail: String(node.id) }
  for (const key of ['nodeIds', 'excludeNodeIds']) {
    const ids = node.context?.[key]
    if (ids !== undefined && (!Array.isArray(ids) || ids.length > 2000 || ids.some((id) => !validId(id)))) {
      return { ok: false, error: 'bad-node-context', detail: `${key} must contain valid node IDs (up to 2000).` }
    }
  }
  return { ok: true }
}

export function explicitContextEdges(nodes, edges) {
  const result = [...edges]
  for (const node of nodes) {
    if (node.context?.mode !== 'explicit') continue
    const targets = edges.filter((edge) => edge.role === 'target' && edge.from === node.id).map((edge) => edge.to)
    for (const source of node.context.nodeIds || []) {
      if (source === node.id || targets.includes(source) || node.context.excludeNodeIds?.includes(source)) continue
      if (!nodes.some((item) => item.id === source)) continue
      if (result.some((edge) => edge.from === source && (edge.to === node.id || targets.includes(edge.to)))) continue
      result.push({ from: source, to: node.id, role: 'source' })
    }
  }
  return result
}

export function removeContextReferences(project, removedEdges = [], removedNodeIds = []) {
  const removed = new Set(removedNodeIds)
  for (const node of project.nodes || []) {
    if (!node.context) continue
    const targets = (project.edges || []).filter((edge) => edge.role === 'target' && edge.from === node.id).map((edge) => edge.to)
    const disconnected = new Set(removedEdges.filter((edge) => edge.to === node.id || targets.includes(edge.to))
      .filter((edge) => !(project.edges || []).some((remaining) => remaining.from === edge.from && (remaining.to === node.id || targets.includes(remaining.to))))
      .map((edge) => edge.from))
    node.context.nodeIds = (node.context.nodeIds || []).filter((id) => !removed.has(id) && !disconnected.has(id))
    node.context.excludeNodeIds = (node.context.excludeNodeIds || []).filter((id) => !removed.has(id))
  }
}

function cycleIn(dependencies) {
  const pending = new Map([...dependencies].map(([id, sources]) => [id, sources.size]))
  const readers = new Map()
  for (const [id, sources] of dependencies) for (const source of sources) readers.set(source, [...(readers.get(source) || []), id])
  const ready = [...pending].filter(([, count]) => count === 0).map(([id]) => id)
  let visited = 0
  while (ready.length) {
    const id = ready.pop()
    visited += 1
    for (const reader of readers.get(id) || []) {
      pending.set(reader, pending.get(reader) - 1)
      if (pending.get(reader) === 0) ready.push(reader)
    }
  }
  if (visited === dependencies.size) return []
  return [...pending].filter(([, count]) => count > 0).map(([id]) => id)
}

function boundedIds(ids) {
  const unique = []
  for (const id of ids) if (id && !unique.includes(id)) unique.push(id)
  unique.sort()
  const shown = unique.slice(0, 12)
  const extra = unique.length - shown.length
  return shown.join(', ') + (extra > 0 ? `, +${extra} more` : '')
}

export function validateGraphTopology(project) {
  const nodes = new Map()
  for (const node of project.nodes || []) {
    const references = validateNodeReferences(node)
    if (!references.ok) return references
    if (node.id && nodes.has(node.id)) return { ok: false, error: 'duplicate-node', detail: node.id }
    if (node.id) nodes.set(node.id, node)
  }
  for (const node of nodes.values()) {
    if (node.when) {
      const checked = validateCondition(node.when, nodes, node.id)
      if (!checked.ok) return { ok: false, error: checked.error, detail: `${node.id}.when: ${checked.detail}` }
    }
    if (node.until) {
      const checked = validateCondition(node.until, nodes, node.id)
      if (!checked.ok) return { ok: false, error: checked.error, detail: `${node.id}.until: ${checked.detail}` }
    }
    if (node.context?.mode !== 'explicit') continue
    for (const source of node.context.nodeIds || []) if (!node.context.excludeNodeIds?.includes(source) && !nodes.has(source)) {
      return { ok: false, error: 'no-node-context', detail: `${node.id} requires missing context node ${source}` }
    }
  }
  const typedEdges = (project.edges || []).map((edge) => ({ ...edge,
    role: edgeRole(edge, project) || (nodes.get(edge.from)?.type === 'skill' ? 'skill' : nodes.get(edge.from)?.type === 'format' ? 'format' : 'source') }))
  const edges = explicitContextEdges([...nodes.values()], typedEdges)
  const input = new Map([...nodes.keys()].map((id) => [id, new Set()]))
  for (const node of nodes.values()) {
    for (const ref of conditionRefs(node.when)) if (nodes.has(ref) && ref !== node.id) input.get(node.id).add(ref)
  }
  for (const edge of edges) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) {
      const missing = [!nodes.has(edge.from) ? 'from' : '', !nodes.has(edge.to) ? 'to' : ''].filter(Boolean).join(' and ')
      return { ok: false, error: 'edge-node-missing', detail: `Edge ${edge.from} -> ${edge.to} is missing endpoint ${missing}.` }
    }
    if (!ROLES.has(edge.role)) return { ok: false, error: 'invalid-edge-role', detail: edge.role }
    if (edge.from === edge.to) return { ok: false, error: 'cycle', detail: `Node ${edge.from} links to itself. Break the cycle or switch a back-edge to role "feedback".` }
    if (!['target', 'feedback'].includes(edge.role)) input.get(edge.to).add(edge.from)
  }
  const inputCycle = cycleIn(input)
  if (inputCycle.length) return { ok: false, error: 'cycle', detail: `Current-round input edges contain a cycle involving ${boundedIds(inputCycle)}. Break the cycle or switch a back-edge to role "feedback".` }
  const units = new Map()
  const writers = new Map()
  for (const edge of edges.filter((item) => item.role === 'target' && nodes.get(item.from).type === 'agent' && !nodes.get(item.to).frozen)) {
    const key = `${edge.from}:${edge.to}`
    units.set(key, { node: edge.from, target: edge.to })
    writers.set(edge.to, [...(writers.get(edge.to) || []), key])
  }
  for (const node of nodes.values()) if (!node.frozen && node.type !== 'agent' && !writers.has(node.id) && resolveNodeType(node.type, project)?.autoRun) units.set(node.id, { node: node.id })
  const unitsByNode = new Map()
  const targetsByNode = new Map()
  for (const [key, unit] of units) {
    unitsByNode.set(unit.node, [...(unitsByNode.get(unit.node) || []), key])
    if (unit.target) targetsByNode.set(unit.node, [...(targetsByNode.get(unit.node) || []), unit.target])
  }
  const dependencies = new Map([...units.keys()].map((id) => [id, new Set()]))
  for (const [key, unit] of units) {
    const seen = new Set()
    const targets = new Set(targetsByNode.get(unit.node) || [])
    const sources = [...(input.get(unit.node) || [])].filter((source) => !targets.has(source))
    sources.push(...(input.get(unit.target) || []))
    const context = nodes.get(unit.node)?.context
    if (context?.mode === 'explicit') for (const source of context.nodeIds || []) {
      if (source === unit.target || context.excludeNodeIds?.includes(source)) continue
      const subjects = [unit.node, unit.target]
      const current = subjects.some((subject) => input.get(subject)?.has(source))
      const delayed = edges.some((edge) => edge.role === 'feedback' && edge.from === source && subjects.includes(edge.to))
      if (current || !delayed) sources.push(source)
    }
    while (sources.length) {
      const source = sources.pop()
      if (seen.has(source)) continue
      seen.add(source)
      const node = nodes.get(source)
      if (!node || node.frozen || ['team', 'skill', 'lead', 'folder'].includes(node.type)) continue
      for (const producer of [...(unitsByNode.get(source) || []), ...(writers.get(source) || [])]) {
        if (producer !== key) dependencies.get(key).add(producer)
      }
      const sourceTargets = targetsByNode.get(source) || []
      sources.push(...[...(input.get(source) || [])].filter((dependency) => !sourceTargets.includes(dependency)))
    }
  }
  const producerCycle = cycleIn(dependencies)
  if (producerCycle.length) {
    const involved = []
    for (const key of producerCycle) {
      const unit = units.get(key)
      for (const id of unit ? [unit.node, unit.target] : [key]) if (id && !involved.includes(id)) involved.push(id)
    }
    return { ok: false, error: 'cycle', detail: `Producer/output dependencies form a current-round cycle involving ${boundedIds(involved)}. Break the cycle or switch a back-edge to role "feedback".` }
  }
  return { ok: true }
}
