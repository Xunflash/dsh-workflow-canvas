import { STRUCTURAL_CONFIG_KEYS } from './declarative-node.js'
import {
  AGENTS,
  ARTIFACTS,
  BASES,
  BUILTIN_TYPES,
  CARD_DISPLAYS,
  CARD_ROOTS,
  COLLAB_AGENTS,
  CONTEXT_FLAGS,
  DECLARED_ID,
  FIELD_KEYS,
  FIELD_KINDS,
  FIELD_NAME,
  FORBIDDEN_KEYS,
  ROLES,
  SCHEMA_KEYS,
  SKILL_NAME,
  THINKING,
  TYPE_KEYS,
  camelDeep,
  camelKey,
  isPlain,
  plainClone,
  problem,
  slug,
  validSkillSelector,
} from './python-dsl-shared.js'

export function endpointLabel(target) {
  if (!target) return 'reference'
  if (target.kind === 'string') return target.text
  if (target.kind === 'name') return target.name
  if (target.kind === 'resolved' && typeof target.value === 'string') return target.value
  if (target.kind === 'resolved' && target.value?.kind === 'ref') return target.value.id
  return 'reference'
}

function fieldConstraintKeys(kind) {
  if (kind === 'string') return ['maxLength']
  if (kind === 'number') return ['min', 'max']
  if (kind === 'enum') return ['values']
  if (kind === 'object') return ['fields']
  if (kind === 'list') return ['item', 'maxItems']
  return []
}

function fieldItemForm(args, kwargs) {
  if (kwargs.key !== undefined || kwargs.label !== undefined) return false
  return !(args.length >= 2 && typeof args[0] === 'string' && typeof args[1] === 'string')
}

function cleanFieldLabel(value, key, line, col) {
  if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\u0000-\u001f]/.test(value)) {
    throw problem(line, col, `Invalid label for config field ${JSON.stringify(key)}.`)
  }
  return value.trim()
}

function cleanEnum(values, line, col) {
  if (!Array.isArray(values) || values.length < 1 || values.length > 12) throw problem(line, col, 'Enum fields need 1–12 values.')
  const cleaned = values.map((value) => {
    if (typeof value !== 'string' || !value.trim() || value.length > 40 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
      throw problem(line, col, `Invalid enum value ${JSON.stringify(value)}.`)
    }
    return value.trim()
  })
  if (new Set(cleaned).size !== cleaned.length) throw problem(line, col, 'Duplicate enum value.')
  return cleaned
}

function fieldNumber(value, label, line, col) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw problem(line, col, `${label} must be a finite number.`)
  return value
}

function fieldInt(value, min, max, label, line, col) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw problem(line, col, `${label} must be an integer from ${min} to ${max}.`)
  }
  return value
}

function assertFieldTree(schema, depth, budget, line, col, checkReserved = false) {
  if (!isPlain(schema) || !FIELD_KINDS.has(schema.kind)) throw problem(line, col, 'Invalid field schema.')
  if (depth > 2 || ++budget.fields > 80) throw problem(line, col, 'Config schema exceeds its bounds.')
  if (schema.key !== undefined) {
    if (typeof schema.key !== 'string' || !FIELD_NAME.test(schema.key) || FORBIDDEN_KEYS.has(schema.key)) {
      throw problem(line, col, `Invalid config field key ${JSON.stringify(schema.key)}.`)
    }
    if (checkReserved && depth === 0 && STRUCTURAL_CONFIG_KEYS.has(schema.key)) {
      throw problem(line, col, `Config field key ${JSON.stringify(schema.key)} is reserved at top level (built-in node fields like id, type, title, body, prompt, status, error, role, context, checks, frozen, data, output, model, provider, thinking, count, duration, quality, resolution, aspectRatio). Choose another key or nest it inside field.object(...).`)
    }
  } else if (depth === 0) throw problem(line, col, 'Config fields require a key and a label.')
  if (schema.kind === 'object') {
    if (!Array.isArray(schema.fields) || schema.fields.length > 40) throw problem(line, col, 'Expected at most 40 config fields.')
    const seen = new Set()
    for (const child of schema.fields) {
      if (typeof child?.key !== 'string' || typeof child?.label !== 'string') throw problem(line, col, 'object fields require a key and a label.')
      if (child?.key && seen.has(child.key)) throw problem(line, col, `Duplicate field key ${JSON.stringify(child.key)}.`)
      if (child?.key) seen.add(child.key)
      assertFieldTree(child, depth + 1, budget, line, col, checkReserved)
    }
  }
  if (schema.kind === 'list') {
    if (!isPlain(schema.items)) throw problem(line, col, 'list field requires an item schema.')
    if (schema.items.key !== undefined || schema.items.label !== undefined) throw problem(line, col, 'List item schemas cannot include a key or label (use e.g. item=field.string(max_length=80) without key/label, or omit item for strings).')
    assertFieldTree(schema.items, depth + 1, budget, line, col, checkReserved)
  }
}

export function buildField(kind, args, kwargs, line, col) {
  const item = fieldItemForm(args, kwargs)
  const allowed = item ? fieldConstraintKeys(kind) : ['key', 'label', ...fieldConstraintKeys(kind)]
  for (const key of Object.keys(kwargs)) if (!allowed.includes(key)) throw problem(line, col, `Unsupported argument ${key}.`)
  const positional = item ? [...args] : args.slice(2)
  const schema = { kind }
  if (!item) {
    const key = kwargs.key ?? args[0]
    const label = kwargs.label ?? args[1]
    if (typeof key !== 'string' || !FIELD_NAME.test(key) || FORBIDDEN_KEYS.has(key)) throw problem(line, col, `Invalid config field key ${JSON.stringify(key)}.`)
    schema.key = key
    schema.label = cleanFieldLabel(label, key, line, col)
  } else if (positional.length && kind !== 'enum' && kind !== 'object') {
    throw problem(line, col, `${kind} item schema does not accept positional arguments.`)
  }
  if (kind === 'string') {
    if (positional.length) throw problem(line, col, 'string field constraints use max_length=.')
    if (kwargs.maxLength !== undefined) schema.maxLength = fieldInt(kwargs.maxLength, 1, 65536, 'max_length', line, col)
  } else if (kind === 'number') {
    if (positional.length) throw problem(line, col, 'number field constraints use min= and max=.')
    if (kwargs.min !== undefined) schema.min = fieldNumber(kwargs.min, 'min', line, col)
    if (kwargs.max !== undefined) schema.max = fieldNumber(kwargs.max, 'max', line, col)
    if (schema.min !== undefined && schema.max !== undefined && schema.min > schema.max) throw problem(line, col, 'Minimum exceeds maximum.')
  } else if (kind === 'boolean') {
    if (positional.length) throw problem(line, col, 'boolean() does not accept extra arguments.')
  } else if (kind === 'enum') {
    if (kwargs.values !== undefined && positional.length) throw problem(line, col, 'Duplicate enum values.')
    if (positional.length > 1) throw problem(line, col, 'enum() has the wrong number of arguments.')
    const values = kwargs.values !== undefined ? kwargs.values : positional[0]
    if (values === undefined) throw problem(line, col, 'enum() requires values.')
    schema.values = cleanEnum(values, line, col)
  } else if (kind === 'object') {
    if (kwargs.fields !== undefined && positional.length) throw problem(line, col, 'Duplicate object fields.')
    if (positional.length > 1) throw problem(line, col, 'object() has the wrong number of arguments.')
    const fields = kwargs.fields !== undefined ? kwargs.fields : positional[0]
    if (!Array.isArray(fields)) throw problem(line, col, 'object() requires fields.')
    schema.fields = fields
  } else if (kind === 'list') {
    if (positional.length) throw problem(line, col, 'list field uses item= and max_items=.')
    if (kwargs.item !== undefined && !isPlain(kwargs.item)) throw problem(line, col, 'list item schema must be a field schema (e.g. item=field.string(max_length=80)).')
    schema.items = kwargs.item === undefined ? { kind: 'string' } : kwargs.item
    schema.maxItems = kwargs.maxItems === undefined ? 32 : fieldInt(kwargs.maxItems, 1, 128, 'max_items', line, col)
  }
  assertFieldTree(schema, item ? 1 : 0, { fields: 0 }, line, col, false)
  return schema
}

function normalizePath(value, line, col) {
  const parts = Array.isArray(value) ? value : typeof value === 'string' ? value.split('.') : null
  const rendered = JSON.stringify(value)
  if (!parts || parts.length < 1 || parts.length > 5 || !CARD_ROOTS.includes(parts[0]) || parts.some((part) => typeof part !== 'string' || !FIELD_NAME.test(part) || FORBIDDEN_KEYS.has(part))) {
    throw problem(line, col, `Invalid card path ${rendered}.`)
  }
  return [...parts]
}

function normalizeView(view, line, col) {
  if (!isPlain(view)) throw problem(line, col, 'Card fields must be views.')
  for (const key of Object.keys(view)) if (!['label', 'path', 'display'].includes(key)) throw problem(line, col, `Unsupported card field ${key}.`)
  if (!CARD_DISPLAYS.includes(view.display)) throw problem(line, col, 'Invalid card display.')
  return { label: cleanFieldLabel(view.label, view.display, line, col), path: normalizePath(view.path, line, col), display: view.display }
}

export function buildCard(layout, args, line, col) {
  const views = args.length === 1 && Array.isArray(args[0]) ? args[0] : args
  if (!Array.isArray(views) || views.length > 8 || (layout !== 'conversation' && views.length < 1)) {
    throw problem(line, col, `Card ${layout} has an invalid field count.`)
  }
  return { version: 1, layout, fields: views.map((view) => normalizeView(view, line, col)) }
}

export function buildView(display, args, kwargs, line, col) {
  if (args.length > 2) throw problem(line, col, 'view builders accept a label and a path.')
  if (kwargs.label !== undefined && args.length >= 1) throw problem(line, col, 'Duplicate view label.')
  if (kwargs.path !== undefined && args.length >= 2) throw problem(line, col, 'Duplicate view path.')
  return normalizeView({ label: kwargs.label ?? args[0], path: kwargs.path ?? args[1], display }, line, col)
}

export function normalizeSkills(value, line, col) {
  if (!isPlain(value)) throw problem(line, col, 'skills must be a dictionary of selectors to skill names.')
  const selectors = Object.keys(value)
  if (selectors.length > 40) throw problem(line, col, 'skillAssignments exceeds 40 selectors.')
  const map = {}
  for (const selector of selectors) {
    if (!validSkillSelector(selector)) throw problem(line, col, `Invalid skill selector ${JSON.stringify(selector)}.`)
    const names = value[selector]
    if (!Array.isArray(names) || names.some((name) => typeof name !== 'string' || !SKILL_NAME.test(name))) {
      throw problem(line, col, `Skills for ${JSON.stringify(selector)} must be a list of skill names.`)
    }
    if (names.length > 8) throw problem(line, col, `Selector ${JSON.stringify(selector)} exceeds 8 skills.`)
    map[selector] = [...names]
  }
  return map
}

export function addNodeType(compiler, args, kwargs, line, col) {
  if (kwargs.fields !== undefined) {
    if (kwargs.configFields !== undefined) throw problem(line, col, 'Use either fields or config_fields.')
    kwargs.configFields = kwargs.fields
    delete kwargs.fields
  }
  if (kwargs.accent !== undefined || kwargs.mark !== undefined) {
    if (kwargs.appearance !== undefined && !isPlain(kwargs.appearance)) throw problem(line, col, 'appearance must be a dictionary.')
    if (kwargs.accent !== undefined && (typeof kwargs.accent !== 'string' || !/^#[0-9A-Fa-f]{6}$/.test(kwargs.accent))) {
      throw problem(line, col, 'accent must be a #RRGGBB color.')
    }
    if (kwargs.mark !== undefined && (typeof kwargs.mark !== 'string' || !kwargs.mark.trim() || kwargs.mark.trim().length > 8 || /[\u0000-\u001f\u007f-\u009f]/.test(kwargs.mark))) {
      throw problem(line, col, 'mark must be 1–8 visible characters.')
    }
    const appearance = isPlain(kwargs.appearance) ? { ...kwargs.appearance } : {}
    if (kwargs.accent !== undefined) appearance.accent = kwargs.accent
    if (kwargs.mark !== undefined) appearance.mark = kwargs.mark.trim()
    kwargs.appearance = appearance
    delete kwargs.accent
    delete kwargs.mark
  }
  rejectUnknown(kwargs, ['id', ...TYPE_KEYS], line, col)
  const id = kwargs.id || args[0]
  if (typeof id !== 'string' || !DECLARED_ID.test(id)) throw problem(line, col, `Invalid node type id ${JSON.stringify(id)}.`)
  if (BUILTIN_TYPES.has(id)) throw problem(line, col, `Node type ${JSON.stringify(id)} is reserved.`)
  if (compiler.nodeTypes.some((item) => item.id === id)) throw problem(line, col, `Duplicate node type ${JSON.stringify(id)}.`)
  const item = { id }
  for (const key of TYPE_KEYS) {
    if (kwargs[key] === undefined) continue
    item[key] = key === 'defaults' ? plainClone(kwargs[key], line, col) : SCHEMA_KEYS.has(key) ? camelDeep(kwargs[key], line, col) : plainClone(kwargs[key], line, col)
  }
  if (Array.isArray(item.configFields)) {
    if (item.configFields.length > 40) throw problem(line, col, 'Expected at most 40 config fields.')
    const budget = { fields: 0 }
    const seen = new Set()
    for (const field of item.configFields) {
      if (field?.key && seen.has(field.key)) throw problem(line, col, `Duplicate field key ${JSON.stringify(field.key)}.`)
      if (field?.key) seen.add(field.key)
      assertFieldTree(field, 0, budget, line, col, true)
    }
  }
  compiler.nodeTypes.push(item)
  compiler.declLines.set(id, { line, col })
  return id
}

export function addEdgeType(compiler, args, kwargs, line, col) {
  rejectUnknown(kwargs, ['id', 'role', 'title', 'label', 'accent', 'pattern'], line, col)
  const id = kwargs.id || args[0]
  const role = kwargs.role || args[1] || 'source'
  const label = kwargs.title || kwargs.label
  if (typeof id !== 'string' || !DECLARED_ID.test(id)) throw problem(line, col, `Invalid edge type id ${JSON.stringify(id)}.`)
  if (!ROLES.has(role)) throw problem(line, col, `Edge role ${JSON.stringify(role)} is not allowed.`)
  if (typeof label !== 'string' || !label.trim()) throw problem(line, col, 'edge_type() requires a title.')
  if (compiler.edgeTypes.some((item) => item.id === id)) throw problem(line, col, `Duplicate edge type ${JSON.stringify(id)}.`)
  const item = { id, label, role }
  if (kwargs.accent != null) item.accent = needString(kwargs.accent, 'accent', line, col)
  if (kwargs.pattern != null) item.pattern = needString(kwargs.pattern, 'pattern', line, col)
  compiler.edgeTypes.push(item)
  compiler.declLines.set(id, { line, col })
  return id
}

export function addAgentRole(compiler, args, kwargs, line, col) {
  rejectUnknown(kwargs, ['id', 'base', 'title', 'label', 'tools', 'mcpTools', 'instructions'], line, col)
  const id = kwargs.id || args[0]
  const base = kwargs.base || args[1] || 'writer'
  const label = kwargs.title || kwargs.label
  if (typeof id !== 'string' || !DECLARED_ID.test(id)) throw problem(line, col, `Invalid agent role id ${JSON.stringify(id)}.`)
  if (!BASES.has(base)) throw problem(line, col, `Agent role base ${JSON.stringify(base)} is not allowed.`)
  if (typeof label !== 'string' || !label.trim()) throw problem(line, col, 'agent_role() requires a title.')
  if (kwargs.instructions != null && typeof kwargs.instructions !== 'string') throw problem(line, col, 'instructions must be text.')
  if (kwargs.tools != null && (!Array.isArray(kwargs.tools) || kwargs.tools.some((tool) => typeof tool !== 'string'))) {
    throw problem(line, col, 'tools must be a list of strings.')
  }
  if (kwargs.mcpTools != null && (!Array.isArray(kwargs.mcpTools) || kwargs.mcpTools.some((tool) => typeof tool !== 'string'))) {
    throw problem(line, col, 'mcp_tools must be a list of strings.')
  }
  if (compiler.agentRoles.some((item) => item.id === id)) throw problem(line, col, `Duplicate agent role ${JSON.stringify(id)}.`)
  const item = { id, label, base, instructions: kwargs.instructions || '' }
  if (kwargs.tools) item.tools = [...kwargs.tools]
  if (kwargs.mcpTools?.length) item.mcpTools = [...kwargs.mcpTools]
  compiler.agentRoles.push(item)
  compiler.declLines.set(id, { line, col })
  return id
}

export function buildSpec(name, args, kwargs, line, col) {
  const consumed = ['type', 'id', 'title', 'inputs', 'file', 'range', 'name']
  rejectUnknown(kwargs, [...consumed, ...FIELD_KEYS], line, col)
  let nodeType = ARTIFACTS.get(name)
  if (name === 'input_node' || name === 'artifact') nodeType = kwargs.type || 'record'
  if (typeof nodeType !== 'string' || !DECLARED_ID.test(nodeType)) throw problem(line, col, `Invalid node type ${JSON.stringify(nodeType)}.`)
  const title = name === 'skill' ? (kwargs.title || args[0]) : (args[0] ?? kwargs.title)
  if (typeof title !== 'string') throw problem(line, col, `${name}() requires a title.`)
  if (kwargs.id != null && typeof kwargs.id !== 'string') throw problem(line, col, 'id must be a string.')
  if (kwargs.inputs != null && !Array.isArray(kwargs.inputs)) throw problem(line, col, 'inputs must be a list.')
  const fields = {}
  for (const [key, value] of Object.entries(kwargs)) {
    if (consumed.includes(key) || value == null) continue
    fields[key] = value
  }
  if (kwargs.file != null || kwargs.range != null) {
    const data = isPlain(fields.data) ? { ...fields.data } : {}
    if (kwargs.file != null) data.file = kwargs.file
    if (kwargs.range != null) data.range = kwargs.range
    fields.data = data
  }
  return {
    kind: 'spec',
    nodeType,
    title,
    fields,
    inputs: kwargs.inputs || [],
    explicitId: typeof kwargs.id === 'string' ? kwargs.id : '',
    preferredId: '',
    line,
    col,
  }
}

export function buildAgent(compiler, name, args, kwargs, hint, line, col) {
  const allowed = ['id', 'title', 'role', 'dispatch', 'inputs', 'output', 'outputs', 'prompt', 'body', 'skills', 'team', 'teams', 'checks', 'context', 'provider', 'model', 'thinking', 'report', 'priority', 'loopLimit', 'data', 'frozen', 'folderId', 'templateId', 'session', 'lane', 'when', 'until', 'includeTarget', 'includeSkills', 'includeTeam', 'maxChars', 'maxSourceChars', 'sequential']
  rejectUnknown(kwargs, allowed, line, col)
  const title = typeof args[0] === 'string' ? args[0] : kwargs.title
  if (typeof title !== 'string') throw problem(line, col, `${name}() requires a title.`)
  if (kwargs.output != null && kwargs.outputs != null) throw problem(line, col, 'Use either output or outputs.')
  if (kwargs.sequential != null && typeof kwargs.sequential !== 'boolean') throw problem(line, col, 'sequential must be a boolean.')
  if (compiler.collaborateTarget && (kwargs.output != null || kwargs.outputs != null || kwargs.sequential != null)) {
    throw problem(line, col, 'Agents inside collaborate() share its target; omit output.')
  }
  const names = hint?.names || []
  let specs = []
  if (compiler.collaborateTarget) specs = [compiler.collaborateTarget]
  else if (kwargs.outputs != null) {
    if (!Array.isArray(kwargs.outputs)) throw problem(line, col, 'outputs must be a list.')
    specs = kwargs.outputs
  } else if (kwargs.output != null) specs = [kwargs.output]
  else specs = [{ kind: 'spec', nodeType: 'record', title, fields: {}, inputs: [], explicitId: '', preferredId: names.length === 1 ? names[0] : '', line, col }]
  if (kwargs.outputs == null && specs.length === 1 && specs[0]?.kind === 'spec' && !specs[0].explicitId && names.length === 1) specs[0].preferredId = names[0]
  if (kwargs.outputs != null) {
    specs = specs.map((spec, index) => {
      if (spec?.kind === 'spec' && !spec.explicitId && names[index]) return { ...spec, preferredId: names[index] }
      return spec
    })
  }
  if (kwargs.sequential === true && specs.length > 41) throw problem(line, col, 'sequential outputs exceed the priority range.')
  if (compiler.collaborateTarget && kwargs.priority == null) kwargs.priority = 20 - compiler.collaborateIndex
  if (compiler.collaborateTarget && kwargs.loopLimit == null && compiler.collaborateLoopLimit != null) kwargs.loopLimit = compiler.collaborateLoopLimit
  if (kwargs.sequential === true && kwargs.priority != null) throw problem(line, col, 'Use either priority or sequential.')
  const outputs = specs.map((spec) => asOutput(compiler, spec, line, col))
  const explicit = typeof kwargs.id === 'string' ? kwargs.id : ''
  const agentId = explicit ? compiler.claim(explicit, line, col) : compiler.allocate(names.length === 1 ? `${names[0]}_agent` : `${slug(title, 'agent')}_agent`)
  const role = kwargs.role || AGENTS.get(name)
  if (typeof role !== 'string' || !role.trim()) throw problem(line, col, 'Agent role must be text.')
  const node = { id: agentId, type: 'agent', title, role }
  if (name === 'split_writer' || kwargs.dispatch === 'split') node.dispatch = 'split'
  else if (kwargs.dispatch != null && kwargs.dispatch !== 'shared') throw problem(line, col, 'dispatch must be shared or split.')
  const body = typeof kwargs.body === 'string' && kwargs.body ? kwargs.body : kwargs.prompt
  if (body != null && typeof body !== 'string') throw problem(line, col, 'Agent prompt must be text.')
  if (typeof body === 'string' && body) node.body = body
  const route = compiler.currentRoute()
  applyRoute(node, kwargs, route, line, col)
  applyFields(node, {
    checks: kwargs.checks,
    context: agentContext(compiler, kwargs, line, col),
    report: kwargs.report,
    data: kwargs.data,
    frozen: kwargs.frozen,
    folderId: kwargs.folderId,
    templateId: kwargs.templateId,
    when: kwargs.when,
    until: kwargs.until,
  }, line, col)
  if (!node.folderId && compiler.folderStack.length) node.folderId = compiler.folderStack.at(-1)
  if (node.folderId === '') delete node.folderId
  compiler.pushNode(node, line, col)
  const edgeExtra = {}
  if (kwargs.priority != null) edgeExtra.priority = needInt(kwargs.priority, -20, 20, 'priority', line, col)
  if (kwargs.loopLimit != null) edgeExtra.loopLimit = needInt(kwargs.loopLimit, 0, 99, 'loop_limit', line, col)
  for (let index = 0; index < outputs.length; index += 1) {
    const extra = { ...edgeExtra }
    if (kwargs.sequential === true) extra.priority = 20 - index
    compiler.addEdge(agentId, outputs[index].id, 'target', extra, line, col)
  }
  connectAgentInputs(compiler, kwargs.inputs || [], agentId, outputs, line, col)
  connectSkills(compiler, kwargs.skills || [], agentId, line, col)
  connectTeams(compiler, kwargs.team, kwargs.teams, agentId, line, col)
  applyTeamGroups(compiler, agentId, outputs, line, col)
  compiler.lastAgentId = agentId
  if (names.length === 1) {
    const side = `${names[0]}_agent`
    if (side !== names[0] && !compiler.env.has(side)) compiler.env.set(side, { kind: 'ref', id: agentId, nodeType: 'agent', title })
  }
  const refs = outputs.map((output) => ({ kind: 'ref', id: output.id, nodeType: output.nodeType, title: output.title }))
  return kwargs.outputs != null ? refs : refs[0]
}

function agentContext(compiler, kwargs, line, col) {
  const context = {}
  if (kwargs.session !== undefined) {
    if (kwargs.session !== 'fresh' && kwargs.session !== 'reuse') throw problem(line, col, 'session must be fresh or reuse.')
    context.session = kwargs.session
  }
  if (kwargs.lane !== undefined) {
    const lane = needString(kwargs.lane, 'lane', line, col).trim()
    if (!/^[a-zA-Z0-9_-]{1,60}$/.test(lane)) throw problem(line, col, `Invalid lane ${JSON.stringify(lane)}.`)
    context.lane = lane
  }
  for (const key of CONTEXT_FLAGS) {
    if (kwargs[key] === undefined) continue
    if (typeof kwargs[key] !== 'boolean') throw problem(line, col, `${key} must be a boolean.`)
    context[key] = kwargs[key]
  }
  if (kwargs.maxChars !== undefined) context.maxChars = needInt(kwargs.maxChars, 512, 200000, 'max_chars', line, col)
  if (kwargs.maxSourceChars !== undefined) context.maxSourceChars = needInt(kwargs.maxSourceChars, 512, 200000, 'max_source_chars', line, col)
  if (kwargs.context !== undefined) {
    if (!isPlain(kwargs.context)) throw problem(line, col, 'context must be a dictionary.')
    for (const [name, item] of Object.entries(kwargs.context)) context[camelKey(name)] = item
  }
  if (compiler.collaborateTarget && compiler.collaborateIndex >= 1 && context.includeTarget !== false) context.includeTarget = true
  return Object.keys(context).length ? context : undefined
}

function asOutput(compiler, value, line, col) {
  if (value?.kind === 'ref') return { id: value.id, nodeType: value.nodeType || compiler.nodeById(value.id)?.type, title: value.title || '' }
  if (value?.kind === 'spec') return compiler.refOf(materializeSpec(compiler, value))
  if (typeof value === 'string') return compiler.refOf(materializeSpec(compiler, { kind: 'spec', nodeType: 'record', title: value, fields: {}, inputs: [], explicitId: '', preferredId: '', line, col }))
  throw problem(line, col, 'output must be an artifact.')
}

function applyRoute(node, kwargs, route, line, col) {
  const provider = kwargs.provider != null ? kwargs.provider : route.provider
  const model = kwargs.model != null ? kwargs.model : route.model
  const thinking = kwargs.thinking != null ? kwargs.thinking : route.thinking
  if (provider) node.provider = needString(provider, 'provider', line, col)
  if (model) node.model = needString(model, 'model', line, col)
  if (thinking) node.thinking = needThinking(thinking, line, col)
}

function connectAgentInputs(compiler, inputs, agentId, outputs, line, col, skipExisting = false) {
  if (!Array.isArray(inputs)) throw problem(line, col, 'inputs must be a list.')
  for (const input of inputs) {
    if (input?.kind === 'wrap') {
      connectWrap(compiler, input, agentId, skipExisting)
      continue
    }
    const source = materializeValue(compiler, input)
    if (source?.kind !== 'ref') throw problem(line, col, 'inputs entries must be nodes.')
    if (skipExisting && compiler.hasEdge(source.id, agentId, 'source', '')) continue
    compiler.addEdge(source.id, agentId, 'source', {}, line, col)
  }
}

function connectWrap(compiler, wrap, dest, skipExisting = false) {
  if (wrap.role === 'feedback' && !compiler.loopDepth) throw problem(wrap.line, wrap.col, 'feedback() is only allowed inside with loop(...).')
  const from = compiler.tryResolve(wrap.target)
  if (!from) {
    if (wrap.role !== 'feedback') throw problem(wrap.line, wrap.col, `Unresolved reference ${JSON.stringify(endpointLabel(wrap.target))}.`)
    const label = endpointLabel(wrap.target)
    if (skipExisting && compiler.pending.some((item) => item.to === dest && item.role === wrap.role && (item.type || '') === (wrap.edgeType || '') && endpointLabel(item.target) === label)) return
    compiler.pending.push({ target: wrap.target, to: dest, role: wrap.role, type: wrap.edgeType, skipExisting, line: wrap.line, col: wrap.col })
    return
  }
  if (skipExisting && compiler.hasEdge(from, dest, wrap.role, wrap.edgeType || '')) return
  compiler.addEdge(from, dest, wrap.role, { type: wrap.edgeType }, wrap.line, wrap.col)
}

function connectSkills(compiler, skills, agentId, line, col) {
  if (!Array.isArray(skills)) throw problem(line, col, 'skills must be a list.')
  const seen = new Set()
  for (const skill of skills) {
    const ref = typeof skill === 'string' ? ensureSkill(compiler, skill, line, col) : materializeValue(compiler, skill)
    if (compiler.nodeById(ref?.id)?.type !== 'skill') throw problem(line, col, 'skills entries must be skill names or skill nodes.')
    if (seen.has(ref.id)) continue
    seen.add(ref.id)
    compiler.addEdge(ref.id, agentId, 'skill', {}, line, col)
  }
}

function ensureSkill(compiler, name, line, col) {
  if (typeof name !== 'string' || !SKILL_NAME.test(name)) throw problem(line, col, `Invalid skill name ${JSON.stringify(name)}.`)
  const existing = compiler.nodes.find((node) => node.type === 'skill' && node.title === name)
  if (existing) return { kind: 'ref', id: existing.id, nodeType: 'skill', title: name }
  return materializeSpec(compiler, { kind: 'spec', nodeType: 'skill', title: name, fields: {}, inputs: [], explicitId: '', preferredId: slug(name, 'skill'), line, col })
}

function connectTeams(compiler, team, teams, agentId, line, col) {
  const values = []
  if (team != null) values.push(team)
  if (teams != null) {
    if (!Array.isArray(teams)) throw problem(line, col, 'teams must be a list.')
    values.push(...teams)
  }
  for (const value of values) {
    const ref = materializeValue(compiler, value)
    if (compiler.nodeById(ref?.id)?.type !== 'team') throw problem(line, col, 'team must be a team node.')
    if (compiler.hasEdge(ref.id, agentId, 'source', '')) continue
    compiler.addEdge(ref.id, agentId, 'source', {}, line, col)
  }
}

function applyTeamGroups(compiler, agentId, outputs, line, col) {
  for (const frame of compiler.teamGroupStack) {
    if (!compiler.hasEdge(frame.teamRef.id, agentId, 'source', '')) compiler.addEdge(frame.teamRef.id, agentId, 'source', {}, line, col)
    connectAgentInputs(compiler, frame.inputs, agentId, outputs, line, col, true)
  }
}

export function edgeWrap(compiler, node) {
  const line = node.line || 1
  const col = node.col || 0
  if ((node.args || []).some((arg) => arg.kind === 'Starred') || node.args?.length !== 1) throw problem(line, col, 'edge() requires one reference.')
  let role
  let type
  for (const keyword of node.keywords || []) {
    if (!keyword.arg) throw problem(keyword.line || line, keyword.col || col, 'edge() does not accept keyword spread.')
    const key = camelKey(keyword.arg)
    if (key === 'role') role = compiler.evalExpr(keyword.value)
    else if (key === 'type') type = compiler.evalExpr(keyword.value)
    else throw problem(keyword.line || line, keyword.col || col, `Unsupported argument ${key}.`)
  }
  if (type != null) {
    if (typeof type !== 'string') throw problem(line, col, 'Edge type must be a string.')
    const declared = compiler.edgeTypes.find((item) => item.id === type)
    if (!declared) throw problem(line, col, `Unknown edge type ${JSON.stringify(type)}.`)
    if (role && role !== declared.role) throw problem(line, col, `Edge type ${JSON.stringify(type)} has role ${declared.role}, not ${role}.`)
    role = declared.role
  }
  if (role == null) role = 'source'
  if (!ROLES.has(role)) throw problem(line, col, `Invalid edge role ${JSON.stringify(role)}.`)
  if (role === 'feedback' && !compiler.loopDepth) throw problem(line, col, 'feedback() is only allowed inside with loop(...).')
  return { kind: 'wrap', role, edgeType: type || '', target: compiler.captureEndpoint(node.args[0]), line, col }
}

export function collaborate(compiler, node, hint) {
  const line = node.line || 1
  const col = node.col || 0
  if (node.args?.length) throw problem(line, col, 'collaborate() requires target and agents keywords.')
  const raw = new Map()
  for (const keyword of node.keywords || []) {
    if (!keyword.arg) throw problem(keyword.line || line, keyword.col || col, 'collaborate() does not accept keyword spread.')
    const key = camelKey(keyword.arg)
    if (raw.has(key)) throw problem(keyword.line || line, keyword.col || col, `Duplicate argument ${key}.`)
    raw.set(key, keyword)
  }
  for (const key of raw.keys()) {
    if (!['target', 'inputs', 'agents', 'team', 'loopLimit'].includes(key)) throw problem(line, col, `Unsupported argument ${key}.`)
  }
  if (!raw.has('target') || !raw.has('agents')) throw problem(line, col, 'collaborate() requires target and agents.')
  const targetValue = compiler.evalExpr(raw.get('target').value)
  const inputs = raw.has('inputs') ? compiler.evalExpr(raw.get('inputs').value) : []
  const team = raw.has('team') ? compiler.evalExpr(raw.get('team').value) : null
  const loopKeyword = raw.get('loopLimit')
  const loopLimit = loopKeyword ? needInt(compiler.evalExpr(loopKeyword.value), 0, 99, 'loop_limit', loopKeyword.line || line, loopKeyword.col || col) : null
  if (!Array.isArray(inputs)) throw problem(line, col, 'inputs must be a list.')
  const agentsNode = raw.get('agents').value
  if (!agentsNode || (agentsNode.kind !== 'List' && agentsNode.kind !== 'Tuple')) {
    throw problem(agentsNode?.line || line, agentsNode?.col || col, 'collaborate() agents must be a list of agent calls.')
  }
  const calls = agentsNode.elts || []
  if (calls.some((call) => call.kind === 'Starred')) throw problem(line, col, 'collaborate() agents cannot use starred expressions.')
  if (calls.length < 2) throw problem(line, col, 'collaborate() requires at least two agents.')
  if (calls.length > 41) throw problem(line, col, 'collaborate() supports at most 41 agents.')
  for (const call of calls) {
    if (call.kind !== 'Call' || call.func?.kind !== 'Name' || !COLLAB_AGENTS.has(call.func.id)) {
      throw problem(call.line || line, call.col || col, 'collaborate() agents must be agent, writer, planner, developer, runner, or reviewer calls.')
    }
  }
  const targetRef = sharedTarget(compiler, targetValue, hint, line, col)
  const previous = {
    target: compiler.collaborateTarget,
    index: compiler.collaborateIndex,
    count: compiler.collaborateCount,
    loopLimit: compiler.collaborateLoopLimit,
  }
  const agentIds = []
  compiler.collaborateTarget = targetRef
  compiler.collaborateCount = calls.length
  compiler.collaborateLoopLimit = loopLimit
  try {
    for (let index = 0; index < calls.length; index += 1) {
      compiler.collaborateIndex = index
      compiler.evalExpr(calls[index])
      agentIds.push(compiler.lastAgentId)
    }
  } finally {
    compiler.collaborateTarget = previous.target
    compiler.collaborateIndex = previous.index
    compiler.collaborateCount = previous.count
    compiler.collaborateLoopLimit = previous.loopLimit
  }
  connectSharedInputs(compiler, inputs, agentIds, targetRef, line, col)
  if (team != null) for (const agentId of agentIds) connectTeams(compiler, team, null, agentId, line, col)
  return targetRef
}

function sharedTarget(compiler, value, hint, line, col) {
  if (value?.kind === 'spec') {
    if (hint?.names?.length === 1 && !value.explicitId && !value.preferredId) value.preferredId = hint.names[0]
    return materializeSpec(compiler, value)
  }
  if (value?.kind === 'ref') return value
  throw problem(line, col, 'collaborate() target must be an artifact.')
}

function connectSharedInputs(compiler, inputs, agentIds, _targetRef, line, col) {
  for (const input of inputs) {
    if (input?.kind === 'wrap') {
      for (const agentId of agentIds) connectWrap(compiler, input, agentId, true)
      continue
    }
    const source = materializeValue(compiler, input)
    if (source?.kind !== 'ref') throw problem(line, col, 'inputs entries must be nodes.')
    for (const agentId of agentIds) {
      if (compiler.hasEdge(source.id, agentId, 'source', '')) continue
      compiler.addEdge(source.id, agentId, 'source', {}, line, col)
    }
  }
}

export function link(compiler, args, kwargs, line, col) {
  rejectUnknown(kwargs, ['role', 'type', 'priority', 'loopLimit'], line, col)
  if (args.length !== 2) throw problem(line, col, 'link() requires a source and a target.')
  let role = kwargs.role || 'source'
  if (kwargs.type != null) {
    if (typeof kwargs.type !== 'string') throw problem(line, col, 'Edge type must be a string.')
    const declared = compiler.edgeTypes.find((item) => item.id === kwargs.type)
    if (!declared) throw problem(line, col, `Unknown edge type ${JSON.stringify(kwargs.type)}.`)
    if (kwargs.role && kwargs.role !== declared.role) throw problem(line, col, `Edge type ${JSON.stringify(kwargs.type)} has role ${declared.role}, not ${kwargs.role}.`)
    role = declared.role
  }
  if (!ROLES.has(role)) throw problem(line, col, `Invalid edge role ${JSON.stringify(role)}.`)
  if (role === 'feedback' && !compiler.loopDepth) throw problem(line, col, 'feedback() is only allowed inside with loop(...).')
  const from = compiler.idFromValue(args[0], line, col, role === 'feedback')
  const to = compiler.idFromValue(args[1], line, col, false)
  if (!to) throw problem(line, col, 'link() is missing its target.')
  const extra = {}
  if (kwargs.type) extra.type = kwargs.type
  if (kwargs.priority != null) extra.priority = needInt(kwargs.priority, -20, 20, 'priority', line, col)
  if (kwargs.loopLimit != null) extra.loopLimit = needInt(kwargs.loopLimit, 0, 99, 'loop_limit', line, col)
  if (!from) {
    compiler.pending.push({ target: { kind: 'resolved', value: args[0], line, col }, to, role, type: kwargs.type, line, col })
    return null
  }
  compiler.addEdge(from, to, role, extra, line, col)
  return null
}

export function materializeValue(compiler, value, assignName = '') {
  if (value?.kind === 'spec') {
    if (assignName && !value.explicitId && !value.preferredId) value.preferredId = assignName
    return materializeSpec(compiler, value)
  }
  if (value?.kind === 'wrap') {
    if (value.role !== 'feedback') throw problem(value.line, value.col, 'Edge wrappers must be used in inputs or link().')
    if (!compiler.lastAgentId) throw problem(value.line, value.col, 'feedback() requires an agent.')
    connectWrap(compiler, value, compiler.lastAgentId)
    return null
  }
  if (Array.isArray(value)) return value.map((item) => materializeValue(compiler, item))
  return value
}

export function materializeSpec(compiler, spec) {
  const id = spec.explicitId ? compiler.claim(spec.explicitId, spec.line, spec.col) : compiler.allocate(spec.preferredId || spec.title || spec.nodeType)
  const node = { id, type: spec.nodeType, title: spec.title || '' }
  applyFields(node, spec.fields, spec.line, spec.col)
  if (node.type === 'agent' && !node.role) node.role = 'writer'
  if (!node.folderId && compiler.folderStack.length) node.folderId = compiler.folderStack.at(-1)
  if (node.folderId === '') delete node.folderId
  compiler.pushNode(node, spec.line, spec.col)
  const ref = { kind: 'ref', id, nodeType: node.type, title: node.title }
  for (const input of spec.inputs || []) {
    if (input?.kind === 'wrap') connectWrap(compiler, input, id)
    else {
      const source = materializeValue(compiler, input)
      if (source?.kind !== 'ref') throw problem(spec.line, spec.col, 'inputs entries must be nodes.')
      compiler.addEdge(source.id, id, 'source', {}, spec.line, spec.col)
    }
  }
  if (node.type === 'agent') applyTeamGroups(compiler, id, [], spec.line, spec.col)
  return ref
}

function applyFields(node, fields, line, col) {
  for (const [key, value] of Object.entries(fields || {})) {
    if (value == null) continue
    if (key === 'context') {
      if (!isPlain(value)) throw problem(line, col, 'context must be a dictionary.')
      const context = {}
      for (const [name, item] of Object.entries(value)) context[camelKey(name)] = item
      node.context = context
      continue
    }
    if (key === 'data') {
      if (!isPlain(value)) throw problem(line, col, 'data must be a dictionary.')
      node.data = plainClone(value, line, col)
      continue
    }
    if (key === 'checks') {
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw problem(line, col, 'checks must be a list of strings.')
      if (node.type !== 'agent') throw problem(line, col, 'checks belong on an agent.')
      node.checks = [...value]
      continue
    }
    if (key === 'role') {
      if (node.type !== 'agent') throw problem(line, col, 'role belongs on an agent.')
      if (typeof value !== 'string' || !value.trim()) throw problem(line, col, 'role must be text.')
      node.role = value
      continue
    }
    if (key === 'dispatch') {
      if (value !== 'shared' && value !== 'split') throw problem(line, col, 'dispatch must be shared or split.')
      if (value === 'split') node.dispatch = 'split'
      continue
    }
    if (key === 'frozen' || key === 'collapsed' || key === 'useUpstream') {
      if (typeof value !== 'boolean') throw problem(line, col, `${key} must be a boolean.`)
      if (value === true || key === 'useUpstream') node[key] = value
      continue
    }
    if (key === 'thinking') {
      node.thinking = needThinking(value, line, col)
      if (!node.thinking) delete node.thinking
      continue
    }
    if (key === 'provider' || key === 'model' || key === 'when' || key === 'until') {
      const text = needString(value, key, line, col)
      if (text) node[key] = text
      continue
    }
    if (key === 'report') {
      if (value !== 'auto' && value !== 'always' && value !== 'never') throw problem(line, col, 'report must be auto, always, or never.')
      if (value !== 'auto') node.report = value
      continue
    }
    if (key === 'body' || key === 'prompt' || key === 'folderId' || key === 'templateId') {
      if (typeof value !== 'string') throw problem(line, col, `${key} must be text.`)
      if (value) node[key] = value
      continue
    }
    if (key === 'subscribe') {
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw problem(line, col, `${key} must be a list of strings.`)
      node[key] = [...value]
      continue
    }
    if (key === 'cards') {
      if (!isPlain(value)) throw problem(line, col, 'cards must be a dictionary.')
      node.cards = plainClone(value, line, col)
      continue
    }
    throw problem(line, col, `Unsupported argument ${key}.`)
  }
}

export function rejectUnknown(kwargs, allowed, line, col) {
  for (const key of Object.keys(kwargs)) {
    if (!allowed.includes(key)) {
      if ((key === 'kind' || key === 'nodeType') && allowed.includes('type')) {
        throw problem(line, col, `Unsupported argument ${key}. Use artifact("Title", type=...) or input_node("Title", type=...) for custom node types.`)
      }
      throw problem(line, col, `Unsupported argument ${key}. Allowed: ${allowed.join(', ')}.`)
    }
  }
}

export function needString(value, label, line, col) {
  if (typeof value !== 'string') throw problem(line, col, `${label} must be text.`)
  return value
}

export function needThinking(value, line, col) {
  if (typeof value !== 'string' || !THINKING.has(value)) throw problem(line, col, 'thinking must be low, medium, high, xhigh, max, or empty.')
  return value
}

export function needRound(value, line, col) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw problem(line, col, 'max_rounds must be an integer greater than or equal to 1.')
  return value
}

function needInt(value, min, max, label, line, col) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw problem(line, col, `${label} must be an integer from ${min} to ${max}.`)
  }
  return value
}

export function truthy(value) {
  if (value == null || value === false || value === 0 || value === '') return false
  if (Array.isArray(value)) return value.length > 0
  if (isPlain(value)) return Object.keys(value).length > 0
  return true
}
