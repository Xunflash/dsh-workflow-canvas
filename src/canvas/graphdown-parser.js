import { validateGraphTopology } from '../workflow/graph-admission.js'
import { readOrchestration } from '../workflow/orchestration.js'
import { validateProjectConfig } from '../workflow/project-config.js'
import { resolveSkillPacksSync } from './skill-packs.js'
import {
  AGENT_KINDS,
  ARTIFACTS,
  EDGE_ROLES,
  FLAGS,
  FORBIDDEN,
  ID,
  MAX_EDGES,
  MAX_FOR_ITEMS,
  MAX_NODES,
  MAX_STEPS,
  SOURCE_LIMIT,
  THINKING,
  fenceCloses,
  fenceMarker,
  isPlain,
  mentions,
  problem,
  recordDiagnostic,
  titleCase,
} from './graphdown-shared.js'

import {
  assertSafe,
  parseJson,
  bounded,
  parseInlineList,
  needText,
  readFrontmatter,
  tokenize,
  matching,
  parseValue,
  parseParen,
  integerOption,
  readEntries,
  parseEdgeEntry,
  parseRoleEntry,
  parseTypes,
} from './graphdown-declarations.js'

function splitSections(rows) {
  const sections = []
  let current = null
  let fence = ''
  for (const row of rows) {
    if (fence) {
      if (current) current.lines.push(row)
      if (fenceCloses(row.text, fence)) fence = ''
      continue
    }
    const header = /^##[ \t]+(types|edges|roles|graph|@[A-Za-z0-9_{}*.-]+)(?:[ \t]+(.*))?$/.exec(row.text)
    if (header) {
      current = { name: header[1], rest: (header[2] || '').trim(), line: row.line, col: Math.max(0, row.text.indexOf(header[1])), lines: [] }
      sections.push(current)
      continue
    }
    const opened = fenceMarker(row.text)
    if (opened) {
      if (!current) throw problem(row.line, 0, 'A fenced block must sit inside a ## @node body.')
      fence = opened
      current.lines.push(row)
      continue
    }
    if (current) current.lines.push(row)
    else if (row.text.trim()) throw problem(row.line, 0, `Unexpected text outside a Graphdown section: ${row.text.trim().slice(0, 80)}.`)
  }
  if (fence) throw problem(rows.at(-1)?.line || 1, 0, 'Unclosed code fence.')
  return sections
}

function groupHasPlus(tokens, index, line) {
  const end = matching(tokens, index, '(', ')', line)
  let depth = 0
  for (let cursor = index + 1; cursor < end; cursor += 1) {
    if (tokens[cursor].kind === '(' || tokens[cursor].kind === '[') depth += 1
    else if (tokens[cursor].kind === ')' || tokens[cursor].kind === ']') depth -= 1
    else if (depth === 0 && tokens[cursor].kind === '+') return true
  }
  return false
}

function nextArrow(tokens, index) {
  let depth = 0
  for (let cursor = index; cursor < tokens.length; cursor += 1) {
    const token = tokens[cursor]
    if (token.kind === '(' || token.kind === '[') depth += 1
    else if (token.kind === ')' || token.kind === ']') depth -= 1
    else if (depth === 0 && token.kind === 'arrow') return token
  }
  return null
}

function wantsAgent(token) {
  return token?.value?.op === 'target' || token?.value?.name === 'target'
}

function createCompiler(front) {
  return {
    title: front.title || '',
    autoRun: front.autoRun,
    provider: front.provider || '',
    model: front.model || '',
    thinking: front.thinking || '',
    lightProvider: front.lightProvider || '',
    lightModel: front.lightModel || '',
    lightThinking: front.lightThinking || '',
    loop: Boolean(front.loop),
    workflow: front.loop ? { enabled: true, mode: 'loop', maxRounds: front.loop } : front.review ? {
      enabled: true, maxRounds: front.review.maxRounds, workerIds: [...front.review.workers], reviewIds: [...front.review.reviews], recordId: front.review.record, requireAcceptance: front.review.requireAcceptance,
    } : null,
    skills: front.skills,
    nodeTypes: [],
    edgeTypes: [],
    agentRoles: [],
    nodes: new Map(),
    order: [],
    edges: [],
    edgeKeys: new Set(),
    autoEdgeKeys: new Set(),
    info: new Map(),
    origins: new Map(),
    folders: [],
    folderScopes: [],
    teams: [],
    steps: 0,
    diagnostics: [],
  }
}

function meta(state, id) {
  if (!state.info.has(id)) state.info.set(id, { explicit: false, sequential: false, loops: [] })
  return state.info.get(id)
}

function charge(state, line, col) {
  state.steps += 1
  if (state.steps > MAX_STEPS) throw problem(line, col, 'Graphdown expansion exceeds 4000 steps.')
}

function subst(text, bindings) {
  return String(text).replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all, name) => {
    const found = [...bindings].reverse().find((item) => item.name === name)
    return found ? String(found.value) : all
  })
}

function edgeKey(from, to, role, type = '') {
  return `${from}->${to}:${role}:${type || ''}`
}

function addEdge(state, from, to, role, extra, line, col, skip) {
  if (!from || !to) throw problem(line, col, 'Edge is missing an endpoint.')
  if (!EDGE_ROLES.has(role)) throw problem(line, col, `Invalid edge role ${JSON.stringify(role)}.`)
  if (from === to) throw problem(line, col, `Node ${from} links to itself.`)
  const type = extra?.type || ''
  if (type) {
    const declared = state.edgeTypes.find((item) => item.id === type)
    if (!declared) throw problem(line, col, `Unknown edge ${JSON.stringify(type)}. Declare it under ## edges.`)
    if (declared.role !== role) throw problem(line, col, `Edge ${JSON.stringify(type)} has role ${declared.role}, not ${role}.`)
  }
  const key = edgeKey(from, to, role, type)
  if (state.edgeKeys.has(key)) {
    if (skip) return false
    if (state.autoEdgeKeys.has(key)) {
      state.autoEdgeKeys.delete(key)
      return false
    }
    throw problem(line, col, `Duplicate edge ${from} -> ${to} (${role}).`)
  }
  if (state.edges.length >= MAX_EDGES) throw problem(line, col, 'Graph exceeds 12000 edges.')
  const edge = { from, to, role, line, col }
  if (type) edge.type = type
  if (extra?.id != null) edge.id = String(extra.id)
  if (role === 'target' && extra?.priority != null) edge.priority = extra.priority
  if (role === 'target' && extra?.loopLimit) edge.loopLimit = extra.loopLimit
  state.edgeKeys.add(key)
  if (skip) state.autoEdgeKeys.add(key)
  state.edges.push(edge)
  return true
}

function resolveKind(state, kind, line, col) {
  if (ARTIFACTS.has(kind)) return { type: kind }
  if (state.nodeTypes.some((item) => item.id === kind)) return { type: kind }
  if (kind === 'agent') return { type: 'agent', role: 'writer' }
  if (kind === 'split_writer') return { type: 'agent', role: 'writer', dispatch: 'split' }
  if (AGENT_KINDS.has(kind) || state.agentRoles.some((item) => item.id === kind)) return { type: 'agent', role: kind }
  throw problem(line, col, `Unknown node kind ${JSON.stringify(kind)}. Declare it under ## types or ## roles, or use a built-in type.`)
}

function sameKind(node, resolved) {
  if (resolved.type === 'agent') return node.type === 'agent' && node.role === resolved.role && (node.dispatch || '') === (resolved.dispatch || '')
  return node.type === resolved.type && node.type !== 'agent'
}

function applyResolved(node, resolved) {
  node.type = resolved.type
  if (resolved.type === 'agent') {
    node.role = resolved.role || 'writer'
    if (resolved.dispatch) node.dispatch = resolved.dispatch
    else delete node.dispatch
  } else {
    delete node.role
    delete node.dispatch
  }
}

function describeKind(node) {
  if (node.type !== 'agent') return node.type
  return node.dispatch === 'split' && node.role === 'writer' ? 'split_writer' : node.role || 'agent'
}

function inheritRoute(state, node) {
  if (node.type !== 'agent') return
  const light = meta(state, node.id).light === true
  const provider = light ? (state.lightProvider || state.provider) : state.provider
  const model = light ? (state.lightModel || state.model) : state.model
  const thinking = light ? (state.lightThinking || 'low') : state.thinking
  if (!node.provider && provider) node.provider = provider
  if (!node.model && model) node.model = model
  if (!node.thinking && thinking) node.thinking = thinking
}

function setContext(node, key, value) {
  if (FORBIDDEN.has(key)) throw problem(1, 0, `Unsafe key ${JSON.stringify(key)}.`)
  node.context = { ...(node.context || {}), [key]: value }
}

function ensureSkill(state, name, bindings, line, col) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(name)) throw problem(line, col, `Invalid skill name ${JSON.stringify(name)}.`)
  const existing = state.order.find((node) => node.type === 'skill' && node.title === name)
  if (existing) return existing
  let id = ID.test(name) && !state.nodes.has(name) ? name : ''
  let suffix = 2
  if (!id) {
    const stem = name.replace(/[^A-Za-z0-9_-]/g, '_').replace(/^[^A-Za-z_]/, 's').slice(0, 70) || 'skill'
    id = state.nodes.has(stem) ? '' : stem
    while (!id || state.nodes.has(id)) {
      id = `${stem.slice(0, 70)}_${suffix}`
      suffix += 1
    }
  }
  return declare(state, { id, kind: 'skill', title: name, hasTitle: true }, bindings, line, col)
}

function attachSkills(state, node, names, bindings, line, col) {
  if (node.type !== 'agent') throw problem(line, col, `skills belong on an agent, not ${node.id}.`)
  if (!Array.isArray(names)) throw problem(line, col, 'skills must be a list of skill names.')
  for (const name of names) addEdge(state, ensureSkill(state, String(name), bindings, line, col).id, node.id, 'skill', {}, line, col, true)
}

function applyOptions(state, node, options, bindings, line, col) {
  if (!options) return
  for (const flag of options.flags || []) {
    if (!FLAGS.has(flag)) throw problem(line, col, `Unknown flag ${JSON.stringify(flag)}.`)
    if (flag === 'frozen') node.frozen = true
    else if (flag === 'collapsed') node.collapsed = true
    else if (flag === 'reuse') setContext(node, 'session', 'reuse')
    else if (flag === 'fresh') setContext(node, 'session', 'fresh')
    else if (flag === 'seq' || flag === 'sequential') meta(state, node.id).sequential = true
    else if (flag === 'split') node.dispatch = 'split'
    else if (flag === 'include_target') setContext(node, 'includeTarget', true)
    else if (flag === 'no_skills') setContext(node, 'includeSkills', false)
    else if (flag === 'no_team') setContext(node, 'includeTeam', false)
    else if (flag === 'no_upstream') node.useUpstream = false
    else if (flag === 'light') meta(state, node.id).light = true
  }
  for (const [key, value] of Object.entries(options.values || {})) {
    if (FORBIDDEN.has(key)) throw problem(line, col, `Unsafe key ${JSON.stringify(key)}.`)
    if (key === 'provider' || key === 'model') node[key] = needText(value, key, line, col)
    else if (key === 'thinking') {
      if (typeof value !== 'string' || !THINKING.has(value)) throw problem(line, col, 'thinking must be "", low, medium, high, xhigh, or max.')
      if (value) node.thinking = value
      else delete node.thinking
    } else if (key === 'role') {
      if (node.type !== 'agent') throw problem(line, col, 'role belongs on an agent.')
      node.role = needText(value, 'role', line, col)
    } else if (key === 'report') {
      if (!['auto', 'always', 'never'].includes(value)) throw problem(line, col, 'report must be auto, always, or never.')
      if (value === 'auto') delete node.report
      else node.report = value
    } else if (key === 'dispatch') {
      if (value !== 'split' && value !== 'shared') throw problem(line, col, 'dispatch must be split or shared.')
      if (value === 'split') node.dispatch = 'split'
      else delete node.dispatch
    } else if (key === 'folder' || key === 'folderId') node.folderId = needText(value, 'folder', line, col)
    else if (key === 'file' || key === 'range') node.data = { ...(node.data || {}), [key]: value }
    else if (key === 'maxChars') setContext(node, 'maxChars', integerOption(value, 512, 200000, 'max_chars', line, col))
    else if (key === 'maxSourceChars') setContext(node, 'maxSourceChars', integerOption(value, 512, 200000, 'max_source_chars', line, col))
    else if (key === 'session') {
      if (value !== 'fresh' && value !== 'reuse') throw problem(line, col, 'session must be fresh or reuse.')
      setContext(node, 'session', value)
    } else if (key === 'mode') setContext(node, 'mode', needText(value, 'mode', line, col))
    else if (key === 'skills') attachSkills(state, node, value, bindings, line, col)
    else if (key === 'checks') {
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw problem(line, col, 'checks must be a list of strings.')
      node.checks = value.map((item) => bounded(item, 'check', line, col))
    } else if (key === 'team') {
      const team = state.nodes.get(String(value))
      if (team?.type !== 'team') throw problem(line, col, `team ${JSON.stringify(value)} is not a team node.`)
      addEdge(state, team.id, node.id, 'source', {}, line, col, true)
    } else if (key === 'context') {
      if (!isPlain(value)) throw problem(line, col, 'context must be a JSON object.')
      node.context = { ...(node.context || {}), ...assertSafe(value, line, col) }
    } else if (key === 'subscribe') {
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw problem(line, col, `${key} must be a list of strings.`)
      node[key] = [...value]
    } else if (key === 'cards') {
      if (!isPlain(value)) throw problem(line, col, 'cards must be a JSON object.')
      node.cards = assertSafe(value, line, col)
    } else if (key === 'template' || key === 'templateId') node.templateId = needText(value, 'template', line, col)
    else if (key === 'useUpstream') {
      if (typeof value !== 'boolean') throw problem(line, col, 'use_upstream must be true or false.')
      if (value === false) node.useUpstream = false
      else delete node.useUpstream
    } else if (key === 'when') {
      const expr = needText(value, 'when', line, col).trim()
      if (!expr || expr.length > 400) throw problem(line, col, 'when must be a non-empty condition up to 400 characters.')
      node.when = expr
    } else if (key === 'until') {
      const expr = needText(value, 'until', line, col).trim()
      if (!expr || expr.length > 400) throw problem(line, col, 'until must be a non-empty condition up to 400 characters.')
      node.until = expr
    } else if (key === 'lane') {
      const lane = needText(value, 'lane', line, col).trim()
      if (!/^[a-zA-Z0-9_-]{1,60}$/.test(lane)) throw problem(line, col, `Invalid lane ${JSON.stringify(lane)}.`)
      setContext(node, 'lane', lane)
    } else if (key === 'includeTarget' || key === 'includeSkills' || key === 'includeTeam') {
      if (typeof value !== 'boolean') throw problem(line, col, `${key} must be true or false.`)
      setContext(node, key, value)
    } else throw problem(line, col, `Unknown option ${JSON.stringify(key)}.`)
  }
  if (node.context && !Object.keys(node.context).length) delete node.context
}

function wireTeams(state, node, line, col) {
  if (node.type !== 'agent') return
  for (const team of state.teams) {
    addEdge(state, team.id, node.id, 'source', {}, line, col, true)
    for (const input of team.inputs) addEdge(state, input, node.id, 'source', {}, line, col, true)
  }
}

function declare(state, spec, bindings, line, col) {
  if (typeof spec.id !== 'string' || !ID.test(spec.id)) throw problem(line, col, `Invalid node id ${JSON.stringify(spec.id)}.`)
  let node = state.nodes.get(spec.id)
  const resolved = spec.kind ? resolveKind(state, spec.kind, line, col) : null
  const declaredHere = !node || Boolean(resolved && !meta(state, spec.id).explicit)
  if (!node) {
    if (state.order.length >= MAX_NODES) throw problem(line, col, 'Graph exceeds 2000 nodes.')
    node = { id: spec.id, title: spec.hasTitle ? spec.title : titleCase(spec.id) }
    if (resolved) applyResolved(node, resolved)
    else if (spec.preferAgent) applyResolved(node, { type: 'agent', role: 'writer' })
    else applyResolved(node, { type: 'record' })
    if (state.folders.length && !node.folderId) node.folderId = state.folders.at(-1)
    state.nodes.set(node.id, node)
    state.order.push(node)
    const about = meta(state, node.id)
    about.explicit = Boolean(spec.kind)
    if (bindings.length) about.loops = bindings.map((item) => ({ name: item.name, value: item.value }))
  } else if (resolved) {
    const about = meta(state, node.id)
    if (about.explicit && !sameKind(node, resolved)) throw problem(line, col, `Node ${spec.id} is already ${describeKind(node)}, not ${spec.kind}.`)
    if (!about.explicit) {
      if (state.folders.length) node.folderId = state.folders.at(-1)
      else delete node.folderId
    }
    if (!about.explicit || !sameKind(node, resolved)) applyResolved(node, resolved)
    about.explicit = true
  }
  if (spec.hasTitle) node.title = bounded(spec.title, 'title', line, col)
  state.origins.set(spec.id, { line, col })
  applyOptions(state, node, spec.options, bindings, line, col)
  const declaredType = state.nodeTypes.find((item) => item.id === node.type)
  const executableNode = node.type === 'agent' || declaredType?.executor === 'skill-script' || declaredType?.autoRun === true
  if (declaredHere && executableNode && state.folderScopes.length) {
    for (const scope of state.folderScopes) {
      if (scope.when && !meta(state, node.id).folderWhenApplied?.has(scope.id)) {
        meta(state, node.id).folderWhenApplied ||= new Set()
        meta(state, node.id).folderWhenApplied.add(scope.id)
        node.when = node.when ? `(${scope.when}) && (${node.when})` : scope.when
      }
      if (scope.lane && !node.context?.lane && node.context?.session !== 'fresh') setContext(node, 'lane', scope.lane)
      if (node.type === 'agent' && scope.light && !node.thinking) meta(state, node.id).light = true
    }
  }
  inheritRoute(state, node)
  wireTeams(state, node, line, col)
  return node
}

function flatten(value, line) {
  if (!value) throw problem(line, 0, 'Expected a node.')
  if (value.kind === 'node') return [value]
  if (value.kind === 'list' || value.kind === 'group') return value.items.flatMap((item) => flatten(item, line))
  throw problem(line, 0, 'Expected a node.')
}

function connectTarget(state, left, right, arrow, line) {
  const agents = left.kind === 'group' ? left.items : flatten(left, line)
  const targets = flatten(right, line)
  if (!agents.length || !targets.length) throw problem(line, arrow.col, '=> needs an agent and a target.')
  const collab = left.kind === 'group'
  if (collab && (agents.length < 2 || agents.length > 41 || targets.length > 41)) throw problem(line, arrow.col, 'Collaboration supports 2–41 agents and at most 41 targets.')
  if (!collab && targets.length > 41) throw problem(line, arrow.col, 'Sequential outputs exceed the priority range.')
  const explicitPriority = arrow.extra?.priority != null
  agents.forEach((agentRef, agentIndex) => {
    const agent = state.nodes.get(agentRef.id)
    if (agent?.type !== 'agent') throw problem(line, arrow.col, `Left side of => must be an agent, but ${agentRef.id} is ${agent?.type || 'missing'}.`)
    const sequential = !collab && meta(state, agent.id).sequential && targets.length > 1
    if ((collab || sequential) && explicitPriority) throw problem(line, arrow.col, 'Use either priority or sequential/collaboration priorities.')
    if (collab && agentIndex >= 1) setContext(agent, 'includeTarget', true)
    targets.forEach((targetRef, targetIndex) => {
      const target = state.nodes.get(targetRef.id)
      if (!target || target.type === 'agent') throw problem(line, arrow.col, `Right side of => must be an artifact, but ${targetRef.id} is ${target?.type || 'missing'}.`)
      let priority = arrow.extra?.priority
      if (collab) priority = 20 - agentIndex
      else if (sequential) priority = 20 - targetIndex
      if (priority != null) integerOption(priority, -20, 20, 'priority', line, arrow.col)
      const loopLimit = arrow.extra?.loopLimit != null ? integerOption(arrow.extra.loopLimit, 0, 99, 'loop_limit', line, arrow.col) : undefined
      addEdge(state, agent.id, target.id, 'target', { priority, loopLimit, type: arrow.extra?.type, id: arrow.extra?.id }, line, arrow.col, false)
    })
  })
}

function resolveArrow(state, arrow, line) {
  if (arrow.op === 'source') return { role: 'source', type: '' }
  if (arrow.op === 'feedback') return { role: 'feedback', type: '' }
  if (arrow.op === 'target') return { role: 'target', type: '' }
  if (EDGE_ROLES.has(arrow.name)) return { role: arrow.name, type: '' }
  const declared = state.edgeTypes.find((item) => item.id === arrow.name)
  if (!declared) throw problem(line, arrow.col, `Unknown edge ${JSON.stringify(arrow.name)}. Declare it under ## edges or use a built-in role.`)
  return { role: declared.role, type: arrow.name }
}

function connect(state, left, arrow, right, line) {
  const resolved = resolveArrow(state, arrow, line)
  if (resolved.role === 'feedback' && !state.loop) throw problem(line, arrow.col, 'feedback edges require loop: N in frontmatter.')
  if (resolved.role === 'target') {
    connectTarget(state, left, right, { ...arrow, extra: { ...(arrow.extra || {}), type: resolved.type } }, line)
    return
  }
  for (const source of flatten(left, line)) {
    for (const target of flatten(right, line)) addEdge(state, source.id, target.id, resolved.role, { type: resolved.type, id: arrow.extra?.id }, line, arrow.col, false)
  }
}

function parseNode(state, tokens, index, preferAgent, bindings, line) {
  const idToken = tokens[index]
  if (idToken?.kind !== 'ident') throw problem(line, idToken?.col || 0, 'Expected a node id.')
  let cursor = index + 1
  let kind = ''
  if (tokens[cursor]?.kind === ':') {
    if (tokens[cursor + 1]?.kind !== 'ident') throw problem(line, tokens[cursor].col, 'Expected a node kind after :.')
    kind = tokens[cursor + 1].value
    cursor += 2
  }
  let title = ''
  let hasTitle = false
  if (tokens[cursor]?.kind === 'string') { title = tokens[cursor].value; hasTitle = true; cursor += 1 }
  let options = null
  if (tokens[cursor]?.kind === '(') { options = parseParen(tokens, cursor, line); cursor = options.index }
  const node = declare(state, { id: idToken.value, kind, title, hasTitle, preferAgent: preferAgent && !kind, options }, bindings, line, idToken.col)
  return { value: { kind: 'node', id: node.id }, index: cursor }
}

function parseList(state, tokens, index, preferAgent, bindings, line) {
  const end = matching(tokens, index, '[', ']', line)
  const items = []
  let cursor = index + 1
  while (cursor < end) {
    if (tokens[cursor].kind === ',') { cursor += 1; continue }
    const parsed = parseOperand(state, tokens.slice(0, end), cursor, preferAgent, bindings, line)
    items.push(parsed.value)
    cursor = parsed.index
  }
  if (!items.length) throw problem(line, tokens[index].col, 'Expected a node inside [].')
  return { value: { kind: 'list', items }, index: end + 1 }
}

function parseGroup(state, tokens, index, preferAgent, bindings, line) {
  const end = matching(tokens, index, '(', ')', line)
  const inner = tokens.slice(index + 1, end)
  const parts = []
  let depth = 0
  let start = 0
  for (let cursor = 0; cursor < inner.length; cursor += 1) {
    if (inner[cursor].kind === '(' || inner[cursor].kind === '[') depth += 1
    else if (inner[cursor].kind === ')' || inner[cursor].kind === ']') depth -= 1
    else if (depth === 0 && inner[cursor].kind === '+') { parts.push(inner.slice(start, cursor)); start = cursor + 1 }
  }
  parts.push(inner.slice(start))
  if (parts.length < 2) throw problem(line, tokens[index].col, 'Collaboration groups need at least two nodes joined by +.')
  const items = parts.map((part) => {
    if (!part.length) throw problem(line, tokens[index].col, 'Missing collaborator before or after +.')
    const parsed = parseOperand(state, part, 0, preferAgent, bindings, line)
    if (parsed.index !== part.length) throw problem(line, part[parsed.index].col, 'Unexpected token in collaboration group.')
    return parsed.value
  })
  return { value: { kind: 'group', items }, index: end + 1 }
}

function parseOperand(state, tokens, index, preferAgent, bindings, line) {
  const token = tokens[index]
  if (!token) throw problem(line, 0, 'Missing node.')
  if (token.kind === '[') return parseList(state, tokens, index, preferAgent, bindings, line)
  if (token.kind === '(') return parseGroup(state, tokens, index, preferAgent, bindings, line)
  return parseNode(state, tokens, index, preferAgent, bindings, line)
}

function parseChain(state, text, line, bindings) {
  const tokens = tokenize(text, line)
  if (!tokens.length) return
  let current = parseOperand(state, tokens, 0, wantsAgent(nextArrow(tokens, 0)), bindings, line)
  let index = current.index
  while (index < tokens.length) {
    const arrow = tokens[index]
    if (arrow?.kind !== 'arrow') throw problem(line, tokens[index]?.col || 0, 'Expected an arrow.')
    index += 1
    let extra = {}
    if (tokens[index]?.kind === '(' && !groupHasPlus(tokens, index, line)) {
      const parsed = parseParen(tokens, index, line)
      extra = parsed.values
      index = parsed.index
    }
    if (!tokens[index]) throw problem(line, arrow.col, 'Arrow is missing its right-hand node.')
    const right = parseOperand(state, tokens, index, wantsAgent(nextArrow(tokens, index)), bindings, line)
    connect(state, current.value, { ...arrow.value, col: arrow.col, extra }, right.value, line)
    current = right
    index = right.index
  }
}

function parseBracketTokens(tokens, line) {
  const inputs = []
  const flags = []
  let index = 0
  while (index < tokens.length) {
    if (tokens[index].kind === ',') { index += 1; continue }
    if (tokens[index].kind === 'ident' && tokens[index].value === 'inputs' && (tokens[index + 1]?.kind === ':' || tokens[index + 1]?.kind === '=')) {
      index += 2
      if (tokens[index]?.kind === '[') {
        const listed = parseValue(tokens, index, line)
        if (!Array.isArray(listed.value)) throw problem(line, tokens[index].col, 'inputs must be a list of node ids.')
        inputs.push(...listed.value.map((item) => String(item)))
        index = listed.index
      } else {
        while (index < tokens.length && tokens[index].kind !== ']') {
          if (tokens[index].kind === ',') { index += 1; continue }
          if (tokens[index].kind === 'ident' && (tokens[index].value === 'folder' || tokens[index].value === 'collapsed')) { flags.push(tokens[index].value); index += 1; continue }
          if (tokens[index].kind !== 'ident' && tokens[index].kind !== 'string') break
          inputs.push(String(tokens[index].value))
          index += 1
        }
      }
      continue
    }
    if (tokens[index].kind === 'ident') { flags.push(tokens[index].value); index += 1; continue }
    throw problem(line, tokens[index].col, 'Unexpected token in block options.')
  }
  return { inputs, flags }
}

function parseBlockHeader(kind, header, line) {
  const tokens = tokenize(header.replace(/^@(team|folder|for)\b/, ''), line)
  if (tokens[0]?.kind !== 'ident') throw problem(line, 0, `@${kind} requires an id.`)
  const id = tokens[0].value
  let index = 1
  let title = titleCase(id)
  if (tokens[index]?.kind === 'string') { title = tokens[index].value; index += 1 }
  const flags = []
  const inputs = []
  const values = {}
  while (index < tokens.length) {
    if (tokens[index].kind === '[') {
      const end = matching(tokens, index, '[', ']', line)
      const parsed = parseBracketTokens(tokens.slice(index + 1, end), line)
      inputs.push(...parsed.inputs)
      flags.push(...parsed.flags)
      index = end + 1
      continue
    }
    if (tokens[index].kind === '(') {
      const parsed = parseParen(tokens, index, line)
      flags.push(...parsed.flags)
      Object.assign(values, parsed.values)
      index = parsed.index
      continue
    }
    throw problem(line, tokens[index].col, `Unexpected token in @${kind}.`)
  }
  return { id, title, flags, inputs, values }
}

function readBlock(rows, start) {
  let depth = 0
  let started = false
  let header = ''
  const body = []
  const origin = rows[start]
  for (let index = start; index < rows.length; index += 1) {
    const text = rows[index].text
    let buffer = ''
    let quoted = false
    for (let cursor = 0; cursor < text.length; cursor += 1) {
      const char = text[cursor]
      if (char === '"' && text[cursor - 1] !== '\\') quoted = !quoted
      if (!quoted && char === '{') {
        const placeholder = /^\{[A-Za-z_][A-Za-z0-9_]*\}/.exec(text.slice(cursor))
        if (placeholder) { buffer += placeholder[0]; cursor += placeholder[0].length - 1; continue }
        if (depth === 0) { header += buffer; buffer = ''; started = true }
        else buffer += char
        depth += 1
        continue
      }
      if (!quoted && char === '}') {
        if (depth === 0) throw problem(rows[index].line, cursor, 'Unexpected }.')
        depth -= 1
        if (depth === 0) {
          if (buffer.trim()) body.push({ text: buffer, line: rows[index].line })
          buffer = ''
          continue
        }
        buffer += char
        continue
      }
      buffer += char
    }
    if (!started) header += `${buffer}\n`
    else if (depth > 0 && buffer.length) body.push({ text: buffer, line: rows[index].line })
    if (started && depth === 0) return { header: header.trim(), body, next: index + 1, line: origin.line, col: Math.max(0, origin.text.indexOf('@')) }
  }
  throw problem(origin.line, 0, 'Unclosed block. Expected }.')
}

function execFor(state, header, body, bindings, line, col) {
  const tokens = tokenize(header.replace(/^@for\b/, ''), line)
  if (tokens[0]?.kind !== 'ident' || tokens[1]?.value !== 'in') throw problem(line, col, '@for requires "@for name in [items] { }" or "@for name in start..end { }".')
  const name = tokens[0].value
  let items = []
  if (tokens[2]?.kind === '[') {
    const listed = parseValue(tokens, 2, line)
    if (!Array.isArray(listed.value)) throw problem(line, col, '@for list must contain scalars.')
    if (listed.index !== tokens.length) throw problem(line, tokens[listed.index].col, 'Unexpected token after @for list.')
    items = listed.value
  } else if (tokens[2]?.kind === 'number' && tokens[3]?.kind === '..' && tokens[4]?.kind === 'number' && tokens.length === 5) {
    const start = tokens[2].value
    const end = tokens[4].value
    if (!Number.isInteger(start) || !Number.isInteger(end) || end < start) throw problem(line, col, '@for range must be an inclusive integer range such as 1..5.')
    for (let value = start; value <= end; value += 1) items.push(value)
  } else throw problem(line, col, '@for requires a list or an inclusive integer range.')
  if (items.length > MAX_FOR_ITEMS) throw problem(line, col, `@for expands to ${items.length} items; the limit is 50 per loop.`)
  for (const item of items) {
    charge(state, line, col)
    execLines(state, body, [...bindings, { name, value: item }])
  }
}

function execBlock(state, header, body, bindings, line, col) {
  if (bindings.length) charge(state, line, col)
  if (header.startsWith('@for')) { execFor(state, header, body, bindings, line, col); return }
  if (header.startsWith('@team')) {
    const spec = parseBlockHeader('team', header, line)
    const inputs = spec.inputs.map((id) => declare(state, { id }, bindings, line, col).id)
    if (spec.flags.includes('folder')) {
      const folderId = `${spec.id}_folder`
      if (!ID.test(folderId)) throw problem(line, col, `Folder id ${JSON.stringify(folderId)} is too long.`)
      declare(state, { id: folderId, kind: 'folder', title: spec.title, hasTitle: true }, bindings, line, col)
      state.folders.push(folderId)
    }
    declare(state, { id: spec.id, kind: 'team', title: spec.title, hasTitle: true }, bindings, line, col)
    state.teams.push({ id: spec.id, inputs })
    try { execLines(state, body, bindings) }
    finally {
      state.teams.pop()
      if (spec.flags.includes('folder')) state.folders.pop()
    }
    return
  }
  if (header.startsWith('@folder')) {
    const spec = parseBlockHeader('folder', header, line)
    const scope = { id: spec.id, when: '', lane: '', light: spec.flags.includes('light') }
    if (spec.values?.when !== undefined) {
      const expr = needText(spec.values.when, 'when', line, col).trim()
      if (!expr || expr.length > 400) throw problem(line, col, '@folder when must be a non-empty condition up to 400 characters.')
      scope.when = expr
    }
    if (spec.values?.lane !== undefined) {
      const lane = needText(spec.values.lane, 'lane', line, col).trim()
      if (!/^[a-zA-Z0-9_-]{1,60}$/.test(lane)) throw problem(line, col, `Invalid @folder lane ${JSON.stringify(lane)}.`)
      scope.lane = lane
    }
    for (const key of Object.keys(spec.values || {})) {
      if (key !== 'when' && key !== 'lane') throw problem(line, col, `Unknown @folder option ${JSON.stringify(key)}.`)
    }
    declare(state, { id: spec.id, kind: 'folder', title: spec.title, hasTitle: true, options: spec.flags.includes('collapsed') ? { flags: ['collapsed'], values: {} } : null }, bindings, line, col)
    state.folders.push(spec.id)
    state.folderScopes.push(scope)
    try { execLines(state, body, bindings) }
    finally {
      state.folders.pop()
      state.folderScopes.pop()
    }
    return
  }
  throw problem(line, col, `Unknown block ${JSON.stringify(header.split(/\s+/)[0])}. Use @team, @folder, or @for.`)
}

function execLines(state, rows, bindings) {
  let index = 0
  while (index < rows.length) {
    const row = rows[index]
    const text = subst(row.text, bindings).trim()
    if (!text) { index += 1; continue }
    if (/^@(?:team|folder|for)\b/.test(text)) {
      const block = readBlock(rows, index)
      index = block.next
      execBlock(state, subst(block.header, bindings), block.body, bindings, block.line, block.col)
      continue
    }
    if (bindings.length) charge(state, row.line, 0)
    parseChain(state, subst(row.text, bindings), row.line, bindings)
    index += 1
  }
}

function blockText(rows) {
  return rows.map((row) => row.text).join('\n').replace(/^\n+/, '').replace(/\n+$/, '')
}

function scanBalanced(text, open, close) {
  let depth = 0
  let quote = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === '\\') { index += 1; continue }
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === open) depth += 1
    else if (char === close) {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return -1
}

function parseBodyHeader(section) {
  const id = section.name.slice(1)
  const result = { id, pattern: /[{}*]/.test(id), checks: null, skills: null, force: '', encoded: false, flags: [], values: {}, title: '', hasTitle: false, line: section.line, col: section.col }
  let text = section.rest || ''
  while (text.trim()) {
    text = text.trim()
    if (text.startsWith('"')) {
      let cursor = 1
      while (cursor < text.length) {
        if (text[cursor] === '\\') { cursor += 2; continue }
        if (text[cursor] === '"') break
        cursor += 1
      }
      if (text[cursor] !== '"') throw problem(section.line, section.col, 'Unclosed quoted title on ## @node.')
      result.title = parseJson(text.slice(0, cursor + 1), section.line, section.col)
      result.hasTitle = true
      text = text.slice(cursor + 1)
      continue
    }
    if (text.startsWith('[')) {
      const end = scanBalanced(text, '[', ']')
      if (end < 0) throw problem(section.line, section.col, 'Unclosed [checks] or [skills] block.')
      for (const part of text.slice(1, end).split('|')) {
        const piece = part.trim()
        if (!piece) continue
        const split = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*([\s\S]*)$/.exec(piece)
        if (!split) throw problem(section.line, section.col, `Expected checks or skills in ${JSON.stringify(piece)}.`)
        const value = split[2].trim()
        const list = value.startsWith('[') ? parseInlineList(value, section.line, section.col).map(String) : split[1] === 'checks' ? value.split(';').map((item) => item.trim()).filter(Boolean) : value.split(',').map((item) => item.trim()).filter(Boolean)
        if (split[1] === 'checks') result.checks = list
        else if (split[1] === 'skills') result.skills = list
        else throw problem(section.line, section.col, `Unknown block key ${JSON.stringify(split[1])}. Use checks or skills.`)
      }
      text = text.slice(end + 1)
      continue
    }
    if (text.startsWith('(')) {
      const end = scanBalanced(text, '(', ')')
      if (end < 0) throw problem(section.line, section.col, 'Unclosed options on ## @node.')
      const parsed = parseParen(tokenize(text.slice(0, end + 1), section.line), 0, section.line)
      result.flags.push(...parsed.flags)
      Object.assign(result.values, parsed.values)
      if (parsed.flags.includes('prompt')) result.force = 'prompt'
      if (parsed.flags.includes('data')) result.force = 'data'
      if (parsed.flags.includes('body')) result.force = 'body'
      if (parsed.flags.includes('json')) result.encoded = true
      text = text.slice(end + 1)
      continue
    }
    throw problem(section.line, section.col, `Unexpected token in ## @node header: ${JSON.stringify(text.slice(0, 40))}.`)
  }
  return result
}

function stripJsonFence(text) {
  const trimmed = String(text || '').trim()
  const fenced = /^(```+|~~~+)(?:json|JSON)?[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*$/.exec(trimmed)
  return fenced ? fenced[2].trim() : trimmed
}

function payloadChannel(header, node, state = null) {
  if (header.force === 'data') return 'data'
  if (header.force === 'prompt') return 'prompt'
  if (header.force === 'body') return 'body'
  const declared = state?.nodeTypes?.find((item) => item.id === node?.type)
  return declared?.group === 'media' ? 'prompt' : 'body'
}

function patternMatch(pattern, nodeId, loops) {
  if (pattern.includes('{')) {
    let ok = true
    const filled = pattern.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all, name) => {
      const found = loops.find((item) => item.name === name)
      if (!found) { ok = false; return all }
      return String(found.value)
    })
    return ok && filled === nodeId
  }
  if (pattern.includes('*')) {
    const expression = new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`)
    return expression.test(nodeId)
  }
  return pattern === nodeId
}

function applyPayload(state, node, header, text, bindings) {
  const rendered = subst(text, bindings)
  if (header.force === 'data') {
    const data = parseJson(stripJsonFence(rendered) || 'null', header.line, header.col)
    if (!isPlain(data)) throw problem(header.line, header.col, '(data) blocks must contain a JSON object.')
    node.data = { ...(node.data || {}), ...data }
  } else if (rendered || header.force === 'prompt' || header.force === 'body') {
    const destination = payloadChannel(header, node, state)
    const content = header.encoded ? needText(parseJson(rendered, header.line, header.col), destination, header.line, header.col) : rendered
    node[destination] = bounded(content, destination, header.line, header.col)
  }
  if (header.checks) node.checks = header.checks.map((item) => bounded(String(item), 'check', header.line, header.col))
  if (header.skills) attachSkills(state, node, header.skills, [], header.line, header.col)
  if (header.hasTitle) node.title = bounded(header.title, 'title', header.line, header.col)
  applyOptions(state, node, { flags: header.flags.filter((flag) => !['prompt', 'data', 'body', 'json'].includes(flag)), values: header.values }, [], header.line, header.col)
  inheritRoute(state, node)
}

function applyBodies(state, sections) {
  const headers = sections.map((section) => ({ ...parseBodyHeader(section), text: blockText(section.lines) }))
  const exactChannels = new Set()
  for (const item of headers.filter((entry) => !entry.pattern)) {
    const target = state.nodes.get(item.id)
    if (target) exactChannels.add(`${item.id}:${payloadChannel(item, target, state)}`)
  }
  for (const header of headers.filter((item) => item.pattern)) {
    const matches = state.order.filter((node) => meta(state, node.id).loops.length && patternMatch(header.id, node.id, meta(state, node.id).loops) && !exactChannels.has(`${node.id}:${payloadChannel(header, node, state)}`))
    if (!matches.length) throw problem(header.line, header.col, `Pattern @${header.id} does not match any @for node.`)
    for (const node of matches) applyPayload(state, node, header, header.text, meta(state, node.id).loops)
  }
  for (const header of headers.filter((item) => !item.pattern)) {
    const node = state.nodes.get(header.id)
    if (!node) throw problem(header.line, header.col, `Unknown node @${header.id}. Declare it in ## graph before this block.`)
    applyPayload(state, node, header, header.text, [])
  }
}

function clean(value) {
  if (Array.isArray(value)) return value.map((item) => clean(item))
  if (!isPlain(value)) return value
  const copy = {}
  for (const [key, item] of Object.entries(value)) if (item !== undefined) copy[key] = item && typeof item === 'object' ? clean(item) : item
  return copy
}

function originFor(state, detail) {
  let best = null
  for (const [id, origin] of state.origins) if (mentions(detail, id) && (!best || origin.line > best.line)) best = origin
  for (const edge of state.edges) {
    if (!mentions(detail, edge.from) && !mentions(detail, edge.to)) continue
    if (!best || edge.line > best.line || (edge.line === best.line && edge.col >= best.col)) best = edge
  }
  return best || { line: 1, col: 0 }
}

function invalid(state, result) {
  const origin = originFor(state, `${result?.detail || ''} ${result?.nodeId || ''}`)
  return problem(origin.line, origin.col, [result?.error, result?.detail].filter(Boolean).join(': ') || 'Invalid Graphdown orchestration.')
}

function finish(state) {
  const orchestration = {
    kind: 'theater-orchestration',
    version: 1,
    title: state.title || '',
    nodes: state.order.map((node) => clean(node)),
    edges: state.edges.map(({ line, col, ...edge }) => clean(edge)),
  }
  if (state.nodeTypes.length) orchestration.nodeTypes = state.nodeTypes.map((item) => clean(item))
  if (state.edgeTypes.length) orchestration.edgeTypes = state.edgeTypes.map((item) => ({ ...item }))
  if (state.agentRoles.length) orchestration.agentRoles = state.agentRoles.map((item) => ({ ...item, ...(item.tools ? { tools: [...item.tools] } : {}), ...(item.mcpTools ? { mcpTools: [...item.mcpTools] } : {}) }))
  if (state.skills) orchestration.skillAssignments = state.skills
  if (state.workflow) orchestration.workflow = clean(state.workflow)
  if (typeof state.autoRun === 'boolean') orchestration.autoRun = state.autoRun
  const read = readOrchestration(orchestration)
  if (!read.ok) throw invalid(state, read)
  const topology = validateGraphTopology(orchestration)
  if (!topology.ok) throw invalid(state, topology)
  const config = validateProjectConfig(structuredClone(orchestration))
  if (!config.ok) throw invalid(state, config)
  return orchestration
}

function formatDiagnostics(diagnostics) {
  const first = diagnostics[0] || { line: 1, col: 0, detail: 'Graphdown failed.' }
  const detail = diagnostics.length === 1
    ? first.detail
    : `${diagnostics.length} Graphdown errors found:\n${diagnostics.map((item) => `- line ${item.line}: ${item.detail}`).join('\n')}`
  return { ok: false, error: 'graphdown-error', line: first.line, col: first.col, detail, diagnostics }
}

export function compileGraphdownToOrchestration(source, options = {}) {
  const filename = typeof options?.filename === 'string' ? options.filename : ''
  try {
    if (typeof source !== 'string') throw problem(1, 0, 'Graphdown source must be text.')
    if (Buffer.byteLength(source) > SOURCE_LIMIT) throw problem(1, 0, `Graphdown source${filename ? ` ${filename}` : ''} exceeds 256KB.`)
    if (!source.trim()) throw problem(1, 0, 'Graphdown document is empty; add a ## graph section.')
    const rows = source.split(/\r?\n/).map((text, index) => ({ text, line: index + 1 }))
    let start = 0
    let front = { title: '', packs: [], provider: '', model: '', thinking: '', loop: 0, autoRun: undefined, skills: null, review: null }
    if (rows[0]?.text.trim() === '---') {
      const end = rows.findIndex((row, index) => index > 0 && row.text.trim() === '---')
      if (end < 0) throw problem(1, 0, 'Frontmatter is missing a closing ---.')
      front = readFrontmatter(rows.slice(1, end))
      start = end + 1
    }
    const sections = splitSections(rows.slice(start))
    if (!sections.some((section) => section.name === 'graph')) throw problem(1, 0, 'Graphdown document is missing a ## graph section.')
    const state = createCompiler(front)
    if (front.packs?.length) {
      const loaded = resolveSkillPacksSync(options?.cwd, front.packs)
      if (!loaded.ok) throw problem(1, 0, loaded.detail || loaded.error)
      state.nodeTypes.push(...loaded.nodeTypes)
      state.edgeTypes.push(...loaded.edgeTypes)
      state.agentRoles.push(...loaded.agentRoles)
    }
    for (const section of sections) {
      if (section.name === 'types') parseTypes(state, section.lines)
      else if (section.name === 'edges') {
        let entries
        try { entries = readEntries(section.lines) }
        catch (error) { recordDiagnostic(state, error); continue }
        for (const entry of entries) {
          try { parseEdgeEntry(state, entry) }
          catch (error) { recordDiagnostic(state, error) }
        }
      } else if (section.name === 'roles') {
        let entries
        try { entries = readEntries(section.lines) }
        catch (error) { recordDiagnostic(state, error); continue }
        for (const entry of entries) {
          try { parseRoleEntry(state, entry) }
          catch (error) { recordDiagnostic(state, error) }
        }
      }
    }
    if (state.diagnostics.length) return formatDiagnostics(state.diagnostics)
    for (const section of sections) if (section.name === 'graph') execLines(state, section.lines, [])
    applyBodies(state, sections.filter((section) => section.name.startsWith('@')))
    return { ok: true, orchestration: finish(state) }
  } catch (error) {
    if (error?.graphdown) return formatDiagnostics([{ line: error.line || 1, col: error.col || 0, detail: error.message }])
    return formatDiagnostics([{ line: 1, col: 0, detail: error?.message || 'Graphdown failed.' }])
  }
}
