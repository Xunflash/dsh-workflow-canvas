import {
  fenceCloses,
  fenceMarker,
  inlineList,
  isPlain,
  titleCase,
  yamlString,
} from './graphdown-shared.js'

function emitSchema(field) {
  if (field.kind === 'string') return field.maxLength ? `string(${field.maxLength})` : 'string'
  if (field.kind === 'number') {
    if (field.min == null && field.max == null) return 'number'
    return `number(${field.min ?? ''}..${field.max ?? ''})`
  }
  if (field.kind === 'boolean') return 'boolean'
  if (field.kind === 'enum') return `enum(${(field.values || []).map((value) => /^[A-Za-z_][A-Za-z0-9_-]*$/.test(value) ? value : JSON.stringify(value)).join(', ')})`
  if (field.kind === 'list') {
    const inner = emitSchema(field.items || { kind: 'string' })
    return field.maxItems && field.maxItems !== 32 ? `list(${inner}, max=${field.maxItems})` : `list(${inner})`
  }
  if (field.kind === 'object') return `object(${(field.fields || []).map((child) => emitField(child)).join(', ')})`
  return 'string'
}

function emitField(field) {
  const label = field.label && field.label !== titleCase(field.key) ? ` ${JSON.stringify(field.label)}` : ''
  return `${field.key}${label}: ${emitSchema(field)}`
}

function emitView(view) {
  const path = view.path || []
  const last = path[path.length - 1] || ''
  const label = view.label && view.label !== titleCase(last) ? ` ${JSON.stringify(view.label)}` : ''
  return `${path.join('.')} -> ${view.display}${label}`
}

function emitType(type) {
  const bracket = [type.group || 'text']
  if (type.appearance?.accent) bracket.push(type.appearance.accent)
  if (type.appearance?.mark) bracket.push(/^[A-Za-z0-9_-]+$/.test(type.appearance.mark) ? type.appearance.mark : JSON.stringify(type.appearance.mark))
  const options = []
  if (type.card) options.push(`layout: ${type.card.layout || 'stack'}`)
  if (typeof type.autoRun === 'boolean') options.push(`auto_run: ${type.autoRun}`)
  if (type.executor) options.push(`executor: ${type.executor}`)
  if (type.script) options.push(`script: ${JSON.stringify(type.script)}`)
  if (type.skills) options.push(`skills: ${inlineList(type.skills)}`)
  if (type.defaults) options.push(`defaults: ${JSON.stringify(type.defaults)}`)
  const lines = [`- ${type.id} [${bracket.join(', ')}] ${JSON.stringify(type.title || titleCase(type.id))}${options.length ? ` (${options.join(', ')})` : ''}:`]
  for (const field of type.configFields || []) lines.push(`    ${emitField(field)}`)
  for (const view of type.card?.fields || []) lines.push(`    ${emitView(view)}`)
  if (lines.length === 1) lines[0] = lines[0].replace(/:$/, '')
  return lines.join('\n')
}

function emitEdgeType(type) {
  const marks = []
  if (type.accent) marks.push(type.accent)
  if (type.pattern) marks.push(type.pattern)
  return `- ${type.id}: ${type.role}${marks.length ? ` [${marks.join(', ')}]` : ''} ${JSON.stringify(type.label || titleCase(type.id))}`
}

function emitRole(role) {
  const tools = role.tools ? ` [${role.tools.join(', ')}]` : ''
  const mcp = Array.isArray(role.mcpTools) && role.mcpTools.length ? ` (mcp=[${role.mcpTools.map((item) => JSON.stringify(item)).join(', ')}])` : ''
  const lines = [`- ${role.id} < ${role.base}${tools}${mcp} ${JSON.stringify(role.label || titleCase(role.id))}:`]
  if (role.instructions) lines.push(...String(role.instructions).split('\n').map((item) => (item ? `    ${item}` : '')))
  return lines.join('\n')
}

function sharedRoute(nodes) {
  const agents = nodes.filter((node) => node?.type === 'agent')
  const route = {}
  for (const key of ['provider', 'model', 'thinking']) {
    if (!agents.length) continue
    const value = agents[0][key] || ''
    if (value && agents.every((node) => (node[key] || '') === value)) route[key] = value
  }
  return route
}

const DEFAULT_CONTEXT = {
  mode: 'linked',
  nodeIds: [],
  excludeNodeIds: [],
  session: 'fresh',
  includeTarget: false,
  includeSkills: true,
  includeTeam: true,
  maxChars: 64000,
  maxSourceChars: 64000,
}

function sameValue(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function contextToEmit(context) {
  if (!isPlain(context) || !Object.keys(context).length) return null
  const defaults = Object.keys(DEFAULT_CONTEXT)
  const normalized = defaults.every((key) => Object.hasOwn(context, key)) && Object.keys(context).every((key) => defaults.includes(key) || key === 'lane')
  if (!normalized) return context
  const reduced = {}
  for (const key of defaults) if (!sameValue(context[key], DEFAULT_CONTEXT[key])) reduced[key] = context[key]
  if (typeof context.lane === 'string' && context.lane) reduced.lane = context.lane
  return Object.keys(reduced).length ? reduced : null
}

function cardsToEmit(cards) {
  if (!isPlain(cards)) return null
  const entries = Object.entries(cards).filter(([, value]) => !(typeof value === 'string' && !value.trim()))
  return entries.length ? Object.fromEntries(entries) : null
}

function emitNodeLine(node, route) {
  const options = []
  if (node.frozen === true) options.push('frozen')
  if (node.collapsed === true) options.push('collapsed')
  if (node.useUpstream === false) options.push('no_upstream')
  if (node.dispatch === 'split') options.push('split')
  if (node.type !== 'agent' && node.provider) options.push(`provider=${JSON.stringify(node.provider)}`)
  else if (node.provider && node.provider !== route.provider) options.push(`provider=${JSON.stringify(node.provider)}`)
  if (node.type !== 'agent' && node.model) options.push(`model=${JSON.stringify(node.model)}`)
  else if (node.model && node.model !== route.model) options.push(`model=${JSON.stringify(node.model)}`)
  if (node.type !== 'agent' && node.thinking) options.push(`thinking=${node.thinking}`)
  else if (node.thinking && node.thinking !== route.thinking) options.push(`thinking=${node.thinking}`)
  if (node.type === 'agent' && node.role && node.role !== 'writer') options.push(`role=${JSON.stringify(node.role)}`)
  if (node.report && node.report !== 'auto') options.push(`report=${node.report}`)
  if (node.folderId) options.push(`folder=${node.folderId}`)
  if (node.when) options.push(`when=${JSON.stringify(node.when)}`)
  if (node.until) options.push(`until=${JSON.stringify(node.until)}`)
  const context = contextToEmit(node.context)
  if (context) options.push(`context=${JSON.stringify(context)}`)
  if (node.templateId) options.push(`template_id=${JSON.stringify(node.templateId)}`)
  if (Array.isArray(node.subscribe) && node.subscribe.length) options.push(`subscribe=${JSON.stringify(node.subscribe)}`)
  const cards = cardsToEmit(node.cards)
  if (cards) options.push(`cards=${JSON.stringify(cards)}`)
  if (Array.isArray(node.checks) && node.checks.length && !node.checks.every((item) => typeof item === 'string' && item && !/[;\]\n]/.test(item))) options.push(`checks=${JSON.stringify(node.checks)}`)
  return `${node.id}:${node.type === 'agent' ? 'agent' : node.type} ${JSON.stringify(node.title || '')}${options.length ? ` (${options.join(', ')})` : ''}`
}

function emitGraphEdge(edge) {
  const options = []
  if (edge.role === 'target' && edge.priority != null) options.push(`priority=${edge.priority}`)
  if (edge.role === 'target' && edge.loopLimit) options.push(`loop_limit=${edge.loopLimit}`)
  if (edge.id) options.push(`id=${JSON.stringify(edge.id)}`)
  const suffix = options.length ? `(${options.join(', ')})` : ''
  if (edge.type) return `${edge.from} --${edge.type}-->${suffix} ${edge.to}`
  if (edge.role === 'feedback') return `${edge.from} -.feedback.->${suffix} ${edge.to}`
  if (edge.role === 'target') return `${edge.from} =>${suffix} ${edge.to}`
  if (!edge.role || edge.role === 'source') return `${edge.from} ->${suffix} ${edge.to}`
  return `${edge.from} --${edge.role}-->${suffix} ${edge.to}`
}

function emitPayloads(node, nodeTypes = []) {
  const blocks = []
  const isMedia = Array.isArray(nodeTypes) && nodeTypes.some((item) => item?.id === node?.type && item?.group === 'media')
  const safeChecks = Array.isArray(node.checks) && node.checks.length && node.checks.every((item) => typeof item === 'string' && item && !/[;\]\n]/.test(item)) ? node.checks : null
  if (isPlain(node.data) && Object.keys(node.data).length) blocks.push({ force: 'data', text: JSON.stringify(node.data, null, 2) })
  if (typeof node.prompt === 'string' && node.prompt) blocks.push({ force: isMedia ? '' : 'prompt', text: node.prompt })
  if (typeof node.body === 'string' && node.body) blocks.push({ force: isMedia ? 'body' : '', text: node.body })
  if (!blocks.length && safeChecks) blocks.push({ force: '', text: '' })
  if (safeChecks && blocks.length) blocks[0].checks = safeChecks
  return blocks
}

function needsEncodedBody(text) {
  if (!text) return false
  if (/^\n|\n$/.test(text)) return true
  let fence = ''
  for (const line of String(text).split(/\r?\n/)) {
    if (fence) {
      if (fenceCloses(line, fence)) fence = ''
      continue
    }
    if (/^##[ \t]+(?:types|edges|roles|graph|@[A-Za-z0-9_{}*.-]+)(?:[ \t]+.*)?$/.test(line)) return true
    const opened = fenceMarker(line)
    if (opened) fence = opened
  }
  return Boolean(fence)
}

function emitPayload(id, block) {
  const bits = [`## @${id}`]
  if (block.checks?.length) bits.push(`[checks: ${block.checks.join('; ')}]`)
  const encode = block.force !== 'data' && needsEncodedBody(block.text)
  const flags = []
  if (block.force) flags.push(block.force)
  if (encode) flags.push('json')
  if (flags.length) bits.push(`(${flags.join(', ')})`)
  const body = encode ? JSON.stringify(block.text) : block.text
  return body ? `${bits.join(' ')}\n${body}` : bits.join(' ')
}

export function decompileOrchestrationToGraphdown(orchestration) {
  if (!orchestration || typeof orchestration !== 'object' || !Array.isArray(orchestration.nodes) || !Array.isArray(orchestration.edges)) {
    throw new Error('decompileOrchestrationToGraphdown requires an orchestration or project with nodes and edges.')
  }
  const nodes = []
  const nodeIds = new Set()
  for (const node of orchestration.nodes) {
    if (node?.type === 'lead') continue
    if (!node?.id) throw new Error('Cannot decompile a node without an id.')
    nodes.push(node)
    nodeIds.add(node.id)
  }
  const edges = orchestration.edges.filter((edge) => edge && nodeIds.has(edge.from) && nodeIds.has(edge.to))
  const route = sharedRoute(nodes)
  const front = ['---', `canvas: ${yamlString(orchestration.title || '')}`]
  if (route.provider) front.push(`provider: ${yamlString(route.provider)}`)
  if (route.model) front.push(`model: ${yamlString(route.model)}`)
  if (route.thinking) front.push(`thinking: ${route.thinking}`)
  const workflow = orchestration.workflow
  if (workflow?.enabled && workflow.mode === 'loop') front.push(`loop: ${workflow.maxRounds || 1}`)
  else if (workflow?.enabled && Array.isArray(workflow.workerIds)) {
    front.push('review_loop:', `  max_rounds: ${workflow.maxRounds || 1}`, `  workers: ${inlineList(workflow.workerIds)}`, `  reviews: ${inlineList(workflow.reviewIds || [])}`, `  record: ${yamlString(workflow.recordId || '')}`, `  require_acceptance: ${workflow.requireAcceptance === true}`)
  }
  if (typeof orchestration.autoRun === 'boolean') front.push(`auto_run: ${orchestration.autoRun}`)
  if (isPlain(orchestration.skillAssignments) && Object.keys(orchestration.skillAssignments).length) {
    front.push('skills:')
    for (const [selector, names] of Object.entries(orchestration.skillAssignments)) front.push(`  ${selector}: ${inlineList(names)}`)
  }
  front.push('---')
  const sections = [front.join('\n')]
  if (orchestration.nodeTypes?.length) sections.push(['## types', ...orchestration.nodeTypes.map((type) => emitType(type))].join('\n'))
  if (orchestration.edgeTypes?.length) sections.push(['## edges', ...orchestration.edgeTypes.map((type) => emitEdgeType(type))].join('\n'))
  if (orchestration.agentRoles?.length) sections.push(['## roles', ...orchestration.agentRoles.map((role) => emitRole(role))].join('\n'))
  sections.push(['## graph', ...nodes.map((node) => emitNodeLine(node, route)), ...edges.map((edge) => emitGraphEdge(edge))].join('\n'))
  const payloads = []
  for (const node of nodes) for (const block of emitPayloads(node, orchestration.nodeTypes)) payloads.push(emitPayload(node.id, block))
  if (payloads.length) sections.push(payloads.join('\n\n'))
  return `${sections.filter(Boolean).join('\n\n')}\n`
}
