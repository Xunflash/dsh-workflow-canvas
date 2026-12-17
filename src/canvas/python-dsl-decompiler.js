import {
  RESERVED_NAMES,
  TYPE_KEYS,
  isPlain,
} from './python-dsl-shared.js'

function py(value) {
  if (value === null || value === undefined) return 'None'
  if (typeof value === 'boolean') return value ? 'True' : 'False'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'None'
  if (typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => py(item)).join(', ')}]`
  const entries = Object.entries(value).filter(([, item]) => item !== undefined)
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}: ${py(item)}`).join(', ')}}`
}

function callText(name, positional, kwargs = {}) {
  const parts = positional.map((item) => py(item))
  for (const [key, value] of Object.entries(kwargs)) {
    if (value === undefined) continue
    parts.push(`${key}=${py(value)}`)
  }
  return `${name}(${parts.join(', ')})`
}

function pythonName(id, used) {
  let name = String(id || 'node').replace(/[^A-Za-z0-9_]/g, '_')
  if (!/^[A-Za-z_]/.test(name)) name = `n_${name}`
  name = name.replace(/_+/g, '_').replace(/_$/g, '') || 'node'
  if (RESERVED_NAMES.has(name)) name = `node_${name}`
  let candidate = name
  let index = 2
  while (used.has(candidate)) {
    candidate = `${name}_${index}`
    index += 1
  }
  used.add(candidate)
  return candidate
}

function indent(text, spaces) {
  const pad = ' '.repeat(spaces)
  return text.split('\n').map((line) => line ? pad + line : line).join('\n')
}

function nodeCall(node) {
  if (node.type === 'skill') return 'skill'
  if (node.type === 'team') return 'team'
  if (node.type === 'folder') return 'folder'
  if (node.type === 'agent') return 'agent_node'
  if (node.type === 'record') return 'record'
  return 'input_node'
}

function nonDefaultContext(context) {
  if (!isPlain(context)) return null
  const out = {}
  if (context.mode && context.mode !== 'linked') out.mode = context.mode
  if (Array.isArray(context.nodeIds) && context.nodeIds.length) out.nodeIds = context.nodeIds
  if (Array.isArray(context.excludeNodeIds) && context.excludeNodeIds.length) out.excludeNodeIds = context.excludeNodeIds
  if (context.session && context.session !== 'fresh') out.session = context.session
  if (typeof context.lane === 'string' && context.lane) out.lane = context.lane
  if (context.includeTarget === true) out.includeTarget = true
  if (context.includeSkills === false) out.includeSkills = false
  if (context.includeTeam === false) out.includeTeam = false
  if (typeof context.maxChars === 'number' && context.maxChars !== 64000) out.maxChars = context.maxChars
  if (typeof context.maxSourceChars === 'number' && context.maxSourceChars !== 64000) out.maxSourceChars = context.maxSourceChars
  return Object.keys(out).length ? out : null
}

function nonEmptyCards(cards) {
  if (!isPlain(cards)) return null
  const out = {}
  for (const [key, value] of Object.entries(cards)) {
    if (typeof value === 'string' && value.trim()) out[key] = value
  }
  return Object.keys(out).length ? out : null
}

function emitNode(node) {
  const ctor = nodeCall(node)
  const positional = [node.type === 'skill' ? (node.title || node.id) : (node.title || '')]
  const kwargs = { id: node.id }
  if (ctor === 'input_node') kwargs.type = node.type
  const fields = ['body', 'prompt', 'provider', 'model', 'thinking', 'data', 'checks', 'folderId', 'templateId', 'subscribe', 'when', 'until']
  for (const key of fields) {
    const value = node[key]
    if (value == null || value === '') continue
    if (Array.isArray(value) && !value.length) continue
    if (isPlain(value) && !Object.keys(value).length) continue
    kwargs[key] = value
  }
  const context = nonDefaultContext(node.context)
  if (context) kwargs.context = context
  const cards = nonEmptyCards(node.cards)
  if (cards) kwargs.cards = cards
  if (node.report && node.report !== 'auto') kwargs.report = node.report
  if (node.type === 'agent' && node.role) kwargs.role = node.role
  if (node.dispatch === 'split') kwargs.dispatch = 'split'
  if (node.frozen === true) kwargs.frozen = true
  if (node.collapsed === true) kwargs.collapsed = true
  if (node.useUpstream === false) kwargs.useUpstream = false
  return callText(ctor, positional, kwargs)
}

function emitEdge(edge, names) {
  const kwargs = {}
  if (edge.type) kwargs.type = edge.type
  if (edge.role && edge.role !== 'source') kwargs.role = edge.role
  if (!edge.type && edge.role === 'source') kwargs.role = 'source'
  if (edge.role === 'target' && edge.priority != null) kwargs.priority = edge.priority
  if (edge.role === 'target' && edge.loopLimit != null && edge.loopLimit !== 0) kwargs.loop_limit = edge.loopLimit
  const extras = Object.entries(kwargs).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}=${py(value)}`)
  return `link(${names.get(edge.from)}, ${names.get(edge.to)}${extras.length ? `, ${extras.join(', ')}` : ''})`
}

function declarationLines(orchestration) {
  const lines = []
  for (const item of orchestration.nodeTypes || []) {
    const kwargs = {}
    for (const key of TYPE_KEYS) if (item[key] !== undefined) kwargs[key] = item[key]
    lines.push(callText('node_type', [item.id], kwargs))
  }
  for (const item of orchestration.edgeTypes || []) {
    const kwargs = { role: item.role, title: item.label }
    if (item.accent) kwargs.accent = item.accent
    if (item.pattern) kwargs.pattern = item.pattern
    lines.push(callText('edge_type', [item.id], kwargs))
  }
  for (const item of orchestration.agentRoles || []) {
    const kwargs = { base: item.base, title: item.label, instructions: item.instructions || '' }
    if (item.tools) kwargs.tools = item.tools
    if (Array.isArray(item.mcpTools) && item.mcpTools.length) kwargs.mcp_tools = item.mcpTools
    lines.push(callText('agent_role', [item.id], kwargs))
  }
  return lines
}

function canHoist(node, edges) {
  if ((edges || []).some((edge) => edge.role === 'target' && edge.to === node?.id)) return false
  if (node?.frozen === true) return true
  return ['folder', 'team', 'skill'].includes(node?.type)
}

function workflowHeader(workflow) {
  if (workflow?.enabled && workflow.mode === 'loop') return { kind: 'loop', header: `with loop(max_rounds=${py(workflow.maxRounds || 1)}):` }
  if (workflow?.enabled && Array.isArray(workflow.workerIds) && workflow.workerIds.length) {
    return {
      kind: 'review',
      header: `with ${callText('review_loop', [], {
        max_rounds: workflow.maxRounds || 1,
        workers: workflow.workerIds,
        reviews: workflow.reviewIds || [],
        record: workflow.recordId || '',
        require_acceptance: workflow.requireAcceptance === true,
      })}:`,
    }
  }
  return null
}

export function decompileOrchestrationToPython(orchestration) {
  if (!orchestration || typeof orchestration !== 'object' || !Array.isArray(orchestration.nodes) || !Array.isArray(orchestration.edges)) {
    throw new Error('decompileOrchestrationToPython requires an orchestration or project with nodes and edges.')
  }
  const used = new Set()
  const names = new Map()
  const ordered = [
    ...orchestration.nodes.filter((node) => node?.type === 'folder'),
    ...orchestration.nodes.filter((node) => node?.type !== 'folder'),
  ]
  for (const node of ordered) {
    if (!node?.id) throw new Error('Cannot decompile a node without an id.')
    names.set(node.id, pythonName(node.id, used))
  }
  const declarations = declarationLines(orchestration)
  const nodeLine = (node) => `${names.get(node.id)} = ${emitNode(node)}`
  const edgeLines = orchestration.edges.filter((edge) => names.has(edge.from) && names.has(edge.to)).map((edge) => emitEdge(edge, names))
  const block = workflowHeader(orchestration.workflow)
  let inner
  if (!block) {
    const lines = [...declarations, ...ordered.map(nodeLine), ...edgeLines]
    inner = lines.length ? lines.join('\n') : 'pass'
  } else if (block.kind === 'loop') {
    const hoist = ordered.filter((node) => canHoist(node, orchestration.edges))
    const hoistIds = new Set(hoist.map((node) => node.id))
    const stay = ordered.filter((node) => !hoistIds.has(node.id))
    const body = [...stay.map(nodeLine), ...edgeLines]
    const loop = `${block.header}\n${indent(body.length ? body.join('\n') : 'pass', 4)}`
    const prelude = [...declarations, ...hoist.map(nodeLine)]
    inner = [...prelude, loop].filter(Boolean).join('\n')
  } else {
    const body = [...ordered.map(nodeLine), ...edgeLines]
    const review = `${block.header}\n${indent(body.length ? body.join('\n') : 'pass', 4)}`
    inner = [...declarations, review].filter(Boolean).join('\n')
  }
  const canvasKwargs = {}
  if (orchestration.skillAssignments) canvasKwargs.skills = orchestration.skillAssignments
  if (typeof orchestration.autoRun === 'boolean') canvasKwargs.auto_run = orchestration.autoRun
  const canvas = callText('canvas', [orchestration.title || ''], canvasKwargs)
  return `with ${canvas}:\n${indent(inner, 4)}\n`
}
