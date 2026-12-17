import { getAgentRole, readNodeTypeReference } from '../../node-types.js'
import { validateGraphTypes } from '../canvas/graph-types.js'
import { validSkillSelector } from '../canvas/type-skills.js'
import { normalizeDeclarativeSpec } from '../canvas/declarative-node.js'
import { MAX_AUTHORED_NODE_TYPES, applyOrchestrationNodeTypes, exportableNodeTypes, readDeclaredSkills } from './node-type-template.js'

export { applyOrchestrationNodeTypes }

export const ORCHESTRATION_KIND = 'theater-orchestration'

const RUNTIME_FIELDS = ['status', 'error', 'media', 'poster', 'images', 'videoRequestId', 'lastRequest', 'inputHash', 'attempts', 'resumeAt', 'runs', 'liveSessionId', 'writer', 'review', 'output', 'channel']

function workflowConfig(workflow) {
  if (workflow?.mode === 'loop') return { enabled: workflow.enabled === true, mode: 'loop', maxRounds: workflow.maxRounds }
  return { enabled: true, workerIds: workflow.workerIds, reviewIds: workflow.reviewIds, recordId: workflow.recordId, maxRounds: workflow.maxRounds, requireAcceptance: workflow.requireAcceptance,
    ...(workflow.acceptance ? { acceptance: { projectId: workflow.acceptance.projectId, nodeIds: [...workflow.acceptance.nodeIds] } } : {}) }
}

function capabilitySettings(project) {
  if (!project.workflowBinding?.capabilityId || !project.capabilityState) return {}
  const { managed, concurrency, retryLimit } = project.capabilityState
  const config = {}
  if (typeof managed === 'boolean') config.managed = managed
  if (Number.isSafeInteger(concurrency) && concurrency >= 1) config.concurrency = concurrency
  if (retryLimit === null || Number.isSafeInteger(retryLimit) && retryLimit >= 0) config.retryLimit = retryLimit
  return Object.keys(config).length ? { capabilityState: config } : {}
}

export function stripDefaultLeadSkills(orchestration) {
  if (!orchestration || typeof orchestration !== 'object') return orchestration
  const rawNodes = Array.isArray(orchestration.nodes) ? orchestration.nodes : []
  const rawEdges = Array.isArray(orchestration.edges) ? orchestration.edges : []
  const nodeIds = new Set(rawNodes.map((node) => node.id))
  const byId = new Map(rawNodes.map((node) => [node.id, node]))
  const isDefaultLeadSkillEdge = (edge) => {
    if (edge?.role !== 'skill' || nodeIds.has(edge.to)) return false
    const source = byId.get(edge.from)
    if (!source || source.type !== 'skill') return false
    return edge.autoSkill === true || source.title === 'theater-canvas'
  }
  const strippedSkillIds = new Set()
  for (const edge of rawEdges) {
    if (!isDefaultLeadSkillEdge(edge)) continue
    const otherEdges = rawEdges.filter((item) => item !== edge && (item.from === edge.from || item.to === edge.from))
    if (!otherEdges.length) strippedSkillIds.add(edge.from)
  }
  if (!strippedSkillIds.size) return orchestration
  return {
    ...orchestration,
    nodes: rawNodes.filter((node) => !strippedSkillIds.has(node.id)),
    edges: rawEdges.filter((edge) => !isDefaultLeadSkillEdge(edge) && !strippedSkillIds.has(edge.from) && !strippedSkillIds.has(edge.to)),
  }
}

export function exportOrchestration(project, settings, skillFiles) {
  const leadIds = new Set((project?.nodes || []).filter((node) => node.type === 'lead').map((node) => node.id))
  const nodeTypes = exportableNodeTypes(project)
  const skillAssignments = exportSkillAssignments(assignmentSource(project, settings))

  const portableSkills = exportSkillFiles(skillFiles)
  return {
    kind: ORCHESTRATION_KIND,
    version: 1,
    title: project?.title || '',
    nodes: (project?.nodes || []).filter((node) => node.type !== 'lead').map(stripNode),
    edges: (project?.edges || []).filter((edge) => !leadIds.has(edge.from) || edge.role === 'skill').filter((edge) => !leadIds.has(edge.to) || edge.role === 'skill').map((edge) => ({
      id: edge.id, from: edge.from, to: edge.to, role: edge.role,
      ...(edge.type ? { type: edge.type } : {}),
      ...(edge.role === 'skill' && typeof edge.autoSkill === 'boolean' ? { autoSkill: edge.autoSkill } : {}),
      ...(edge.role === 'target' ? { priority: edge.priority, loopLimit: edge.loopLimit } : {}),
    })),
    ...(nodeTypes.length ? { nodeTypes } : {}),
    ...(project.edgeTypes?.length ? { edgeTypes: structuredClone(project.edgeTypes) } : {}),
    ...(project.agentRoles?.length ? { agentRoles: structuredClone(project.agentRoles) } : {}),
    ...(project?.scaffoldPaused === true || (project?.workflow?.enabled && project.workflow.status === 'paused') ? { autoRun: false } : {}),
    ...(project?.workflow?.enabled ? { workflow: workflowConfig(project.workflow) } : {}),
    ...(project?.workflowBinding?.capabilityId ? { workflowBinding: { capabilityId: project.workflowBinding.capabilityId, templateId: project.workflowBinding.templateId, version: project.workflowBinding.version } } : {}),
    ...capabilitySettings(project),
    ...(skillAssignments ? { skillAssignments } : {}),
    ...(portableSkills ? { skillFiles: portableSkills } : {}),
  }
}

export function nodesWithLead(nodes, edges) {
  const ids = new Set((nodes || []).map((node) => node.id))
  if ((nodes || []).some((node) => node.type === 'lead')) return nodes
  const missing = new Set()
  for (const edge of edges || []) {
    if (edge.to && !ids.has(edge.to)) missing.add(edge.to)
    if (edge.from && !ids.has(edge.from)) missing.add(edge.from)
  }
  if (missing.size !== 1) return nodes
  const id = [...missing][0]
  const links = (edges || []).filter((edge) => edge.from === id || edge.to === id)
  if (!links.length || links.some((edge) => edge.to !== id || edge.role !== 'skill'
    || !(nodes || []).some((node) => node.id === edge.from && node.type === 'skill'))) return nodes
  return [...(nodes || []), { id, type: 'lead', title: '主智能体' }]
}

export function readOrchestration(value) {
  const file = typeof value === 'string' ? JSON.parse(value) : value
  if (!file || file.kind !== ORCHESTRATION_KIND || file.version !== 1) return { ok: false, error: 'orchestration-kind', detail: 'Expected { kind: "theater-orchestration", version: 1 }.' }
  const types = validateGraphTypes(file, getAgentRole)
  if (!types.ok) return types
  const assignments = readSkillAssignments(file)
  if (!assignments.ok) return assignments
  const skillAssignments = assignments.map ? { skillAssignments: assignments.map } : {}
  const files = readSkillFiles(file)
  if (!files.ok) return files
  const skillFiles = files.list ? { skillFiles: files.list } : {}
  if (typeof file.templateId === 'string' && file.templateId) {
    const declared = readTemplateNodeTypes(file)
    if (!declared.ok) return declared
    if (!Object.hasOwn(file, 'nodes') && !Object.hasOwn(file, 'edges')) return {
      ok: true,
      templateId: file.templateId,
      input: file.input && typeof file.input === 'object' ? file.input : {},
      ...skillAssignments,
      ...skillFiles,
      ...(Object.hasOwn(declared, 'nodeTypes') ? { nodeTypes: declared.nodeTypes } : {}),
      ...(Array.isArray(file.edgeTypes) ? { edgeTypes: file.edgeTypes } : {}),
      ...(Array.isArray(file.agentRoles) ? { agentRoles: file.agentRoles } : {}),
    }
  }
  if (!Array.isArray(file.nodes) || !Array.isArray(file.edges)) return { ok: false, error: 'orchestration-graph-required', detail: 'nodes and edges must both be arrays.' }
  if (Array.isArray(file.nodeTypes) && (file.nodeTypes.length > MAX_AUTHORED_NODE_TYPES || file.nodeTypes.some((item) => item && ['behavior', 'script', 'card', 'reference'].some((key) => Object.hasOwn(item, key))))) {
    const declared = readTemplateNodeTypes(file)
    if (!declared.ok) return declared
  }
  return {
    ok: true,
    title: file.title || '',
    ...(typeof file.autoRun === 'boolean' ? { autoRun: file.autoRun } : {}),
    nodes: file.nodes.map(stripImportedNode),
    edges: file.edges,
    workflow: file.workflow?.mode === 'loop' ? workflowConfig(file.workflow) : file.workflow,
    workflowBinding: file.workflowBinding,
    ...capabilitySettings(file),
    ...(Array.isArray(file.nodeTypes) ? { nodeTypes: file.nodeTypes } : {}),
    ...(Array.isArray(file.edgeTypes) ? { edgeTypes: file.edgeTypes } : {}),
    ...(Array.isArray(file.agentRoles) ? { agentRoles: file.agentRoles } : {}),
    ...skillAssignments,
    ...skillFiles,
  }
}

const DECLARED_TYPE_ID = /^[a-z][a-z0-9-]{0,30}$/
const DECLARED_FIELD = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/
const DECLARED_ACCENT = /^#[0-9A-Fa-f]{6}$/
const DECLARED_GROUPS = new Set(['text', 'config', 'media', 'agent'])
const DECLARED_BUILTINS = new Set(['record', 'agent', 'lead', 'team', 'skill', 'folder'])
const DECLARED_ACTIONS = new Set(['generate', 'preview', 'discuss', 'delete', 'fold'])
const DECLARED_ITEM_KEYS = new Set(['id', 'group', 'title', 'labelKey', 'menu', 'defaults', 'executor', 'autoRun', 'admitted', 'configFields', 'appearance', 'skills', 'behavior', 'script', 'card', 'reference'])
const DECLARED_MENU_KEYS = new Set(['fields', 'actions'])
const DECLARED_RESERVED = new Set(['constructor', 'prototype', '__proto__'])

function readTemplateNodeTypes(file) {
  if (!file || typeof file !== 'object' || !Object.hasOwn(file, 'nodeTypes')) return { ok: true }
  const list = file.nodeTypes
  if (!Array.isArray(list)) return { ok: false, error: 'bad-node-type', detail: 'nodeTypes must be an array of node type declarations.' }
  const seen = new Set()
  let authored = 0
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index]
    const id = item && typeof item === 'object' && typeof item.id === 'string' ? item.id : ''
    const where = `nodeTypes[${index}]${id ? ` "${id}"` : ''}`
    if (id && seen.has(id)) return { ok: false, error: 'duplicate-node-type', detail: `${where} repeats id "${id}".` }
    if (id) seen.add(id)
    const error = declaredNodeTypeError(item)
    if (error) return { ok: false, error: error.error, detail: `${where}: ${error.detail}` }
    if (!readNodeTypeReference(item)?.reference && ++authored > MAX_AUTHORED_NODE_TYPES) return { ok: false, error: 'too-many-node-types', detail: `${where} exceeds the limit of ${MAX_AUTHORED_NODE_TYPES} authored node types.` }
  }
  return { ok: true, nodeTypes: list }
}

function declaredNodeTypeError(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: 'bad-node-type', detail: 'Node type must be a plain object.' }
  if (Object.getPrototypeOf(item) !== Object.prototype) return { error: 'bad-node-type', detail: 'Node type must be a plain JSON object.' }
  for (const key of Object.keys(item)) {
    if (!DECLARED_ITEM_KEYS.has(key)) return { error: 'bad-node-type', detail: `Unsupported key "${key}".` }
    if (!Object.hasOwn(Object.getOwnPropertyDescriptor(item, key), 'value')) return { error: 'bad-node-type', detail: `Key "${key}" must be a JSON value, not an accessor.` }
  }

  const skills = readDeclaredSkills(item)
  if (skills.error) return { error: 'bad-node-type', detail: skills.detail || 'Invalid skills list.' }
  const id = item.id
  if (typeof id !== 'string' || !DECLARED_TYPE_ID.test(id)) return { error: 'bad-node-type', detail: `Invalid node type id ${JSON.stringify(id)}.` }
  if (DECLARED_BUILTINS.has(id)) return { error: 'builtin-node-type', detail: `Id "${id}" is reserved by a built-in node type.` }
  const reference = readNodeTypeReference(item)
  if (reference) return reference.error ? { error: reference.error, detail: referenceDiagnostic(id, reference.error) } : null
  if (!DECLARED_GROUPS.has(item.group)) return { error: 'bad-node-group', detail: `Group ${JSON.stringify(item.group)} must be text, config, media, or agent.` }
  const appearance = declaredAppearanceError(item)
  if (appearance) return appearance
  if ('title' in item && typeof item.title !== 'string') return { error: 'bad-node-type', detail: 'title must be a string.' }
  if ('labelKey' in item && typeof item.labelKey !== 'string') return { error: 'bad-node-type', detail: 'labelKey must be a string.' }
  if ('autoRun' in item && typeof item.autoRun !== 'boolean') return { error: 'bad-node-type', detail: 'autoRun must be a boolean.' }
  if ('admitted' in item && typeof item.admitted !== 'boolean') return { error: 'bad-node-type', detail: 'admitted must be a boolean.' }
  if (typeof item.title === 'string' && item.title.trim() && !cleanDeclaredLabel(item.title)) return { error: 'bad-node-type', detail: 'title must be visible text of at most 80 characters.' }
  if (typeof item.labelKey === 'string' && item.labelKey.trim() && !cleanDeclaredLabel(item.labelKey)) return { error: 'bad-node-type', detail: 'labelKey must be visible text of at most 80 characters.' }
  let executor = ''
  if ('executor' in item) {
    if (typeof item.executor !== 'string') return { error: 'bad-executor', detail: 'executor must be a string.' }
    executor = item.executor
  }
  if ((item.group === 'media' || item.group === 'agent') && executor === 'upstream-text') return { error: 'bad-executor', detail: `Executor "upstream-text" is not valid for group "${item.group}".` }
  if (executor !== '' && !DECLARED_TYPE_ID.test(executor)) return { error: 'bad-executor', detail: `Executor ${JSON.stringify(executor)} is not a valid executor id.` }
  if ('menu' in item) {
    const menu = declaredMenuError(item.menu)
    if (menu) return menu
  }
  if ('defaults' in item) {
    const parsed = pureDeclaredJson(item.defaults)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: 'bad-defaults', detail: 'defaults must be a plain JSON object without reserved keys or non-JSON values.' }
  }
  const normalized = normalizeDeclarativeSpec(item)
  if (!normalized.ok) return { error: normalized.error, detail: normalized.detail }
  if (!normalized.value.behavior && executor === 'declarative-text') return { error: 'bad-behavior', detail: 'Executor "declarative-text" requires a behavior declaration.' }
  return null
}

function referenceDiagnostic(id, error) {
  if (error === 'bad-node-reference') return `Node type "${id}" reference must be { kind: "installed", version: 1 }.`
  if (error === 'installed-node-type-unavailable') return `Installed node type "${id}" is not available in this runtime.`
  if (error === 'registered-node-type') return `Node type "${id}" does not match the registered installed declaration.`
  return `Node type "${id}" reference was rejected (${error}).`
}

function declaredMenuError(menu) {
  if (!menu || typeof menu !== 'object' || Array.isArray(menu) || Object.getPrototypeOf(menu) !== Object.prototype) return { error: 'bad-menu', detail: 'menu must be a plain object with fields and/or actions.' }
  for (const key of Object.keys(menu)) {
    if (!DECLARED_MENU_KEYS.has(key)) return { error: 'bad-menu', detail: `Unsupported menu key "${key}".` }
  }
  if ('fields' in menu && !namedDeclaredList(menu.fields, (name) => DECLARED_FIELD.test(name) && !DECLARED_RESERVED.has(name))) return { error: 'bad-menu', detail: declaredListDetail(menu.fields, (name) => DECLARED_FIELD.test(name) && !DECLARED_RESERVED.has(name), 'menu.fields') }
  if ('actions' in menu && !namedDeclaredList(menu.actions, (name) => DECLARED_ACTIONS.has(name))) return { error: 'bad-menu', detail: declaredListDetail(menu.actions, (name) => DECLARED_ACTIONS.has(name), 'menu.actions') }
  return null
}

function declaredListDetail(list, accept, label) {
  if (!Array.isArray(list)) return `${label} must be an array.`
  if (list.length > 40) return `${label} exceeds 40 entries.`
  const seen = new Set()
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index]
    if (typeof item !== 'string' || !accept(item)) return `${label}[${index}] ${JSON.stringify(item)} is not allowed.`
    if (seen.has(item)) return `${label}[${index}] duplicates "${item}".`
    seen.add(item)
  }
  return `${label} is invalid.`
}

function declaredAppearanceError(item) {
  if (!('appearance' in item)) return null
  const appearance = item.appearance
  if (!appearance || typeof appearance !== 'object' || Array.isArray(appearance) || Object.getPrototypeOf(appearance) !== Object.prototype) return { error: 'bad-appearance', detail: 'appearance must be a plain object with accent and/or mark.' }
  const keys = Reflect.ownKeys(appearance)
  if (keys.length < 1 || keys.length > 2 || keys.some((key) => key !== 'accent' && key !== 'mark')) return { error: 'bad-appearance', detail: `appearance keys must be accent and/or mark, not ${keys.map((key) => String(key)).join(', ') || 'empty'}.` }
  if (keys.includes('accent')) {
    const descriptor = Object.getOwnPropertyDescriptor(appearance, 'accent')
    const accent = descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : undefined
    if (typeof accent !== 'string' || accent.length !== 7 || !DECLARED_ACCENT.test(accent)) return { error: 'bad-appearance', detail: 'appearance.accent must be a #RRGGBB color.' }
  }
  if (keys.includes('mark')) {
    const descriptor = Object.getOwnPropertyDescriptor(appearance, 'mark')
    const mark = descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : undefined
    if (typeof mark !== 'string') return { error: 'bad-appearance', detail: 'appearance.mark must be text.' }
    const text = mark.trim()
    if (!text || text.length > 8 || /[\u0000-\u001f\u007f-\u009f]/.test(text)) return { error: 'bad-appearance', detail: 'appearance.mark must be 1–8 visible characters.' }
  }
  return null
}

function cleanDeclaredLabel(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (!text || text.length > 80 || /[\u0000-\u001f]/.test(text)) return ''
  return text
}

function namedDeclaredList(list, accept) {
  if (!Array.isArray(list) || list.length > 40) return null
  const names = []
  const seen = new Set()
  for (const item of list) {
    if (typeof item !== 'string' || !accept(item) || seen.has(item)) return null
    seen.add(item)
    names.push(item)
  }
  return names
}

function pureDeclaredJson(value, depth = 0) {
  if (depth > 16) return undefined
  if (value === null) return null
  const kind = typeof value
  if (kind === 'string' || kind === 'boolean') return value
  if (kind === 'number') return Number.isFinite(value) ? value : undefined
  if (kind !== 'object') return undefined
  if (Array.isArray(value)) {
    const copy = []
    for (const item of value) {
      if (item === undefined) return undefined
      const next = pureDeclaredJson(item, depth + 1)
      if (next === undefined) return undefined
      copy.push(next)
    }
    return copy
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return undefined
  const copy = {}
  for (const key of Object.keys(value)) {
    if (DECLARED_RESERVED.has(key)) return undefined
    const next = pureDeclaredJson(value[key], depth + 1)
    if (next === undefined) return undefined
    copy[key] = next
  }
  return copy
}

const SKILL_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/

function isSkillName(value) {
  return typeof value === 'string' && SKILL_NAME.test(value)
}

const MAX_ASSIGNMENT_TYPES = 40
const MAX_ASSIGNMENT_SKILLS = 8

function assignmentSource(project, settings) {
  if (settings !== undefined) {
    if (!isPlainObject(settings) || !Object.hasOwn(settings, 'skillAssignments')) return undefined
    return settings.skillAssignments
  }
  return project?.skillAssignments
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function exportSkillAssignments(value) {
  if (!isPlainObject(value)) return null
  const map = {}
  for (const type of Object.keys(value)) {
    if (Object.keys(map).length >= MAX_ASSIGNMENT_TYPES) break
    if (!validSkillSelector(type)) continue
    const names = uniqueSkillNames(value[type], false)
    if (Array.isArray(value[type])) map[type] = names
  }
  return Object.keys(map).length ? map : null
}

function readSkillAssignments(file) {
  if (!file || typeof file !== 'object' || !Object.hasOwn(file, 'skillAssignments')) return { ok: true, map: null }
  const parsed = strictSkillAssignments(file.skillAssignments)
  if (parsed.detail) return { ok: false, error: 'bad-skill-assignments', detail: parsed.detail }
  return { ok: true, map: Object.keys(parsed.value).length ? parsed.value : null }
}

const MAX_SKILL_FILES = 12
const MAX_SKILL_FILE_BODY = 16000

function exportSkillFiles(value) {
  if (!Array.isArray(value) || !value.length) return null
  const list = collectSkillFiles(value, false)
  return list.length ? list : null
}

function readSkillFiles(file) {
  if (!file || typeof file !== 'object' || !Object.hasOwn(file, 'skillFiles')) return { ok: true, list: null }
  const list = collectSkillFiles(file.skillFiles, true)
  if (!list) return { ok: false, error: 'bad-skill-files', detail: skillFileProblem(file.skillFiles) }
  return { ok: true, list }
}

function collectSkillFiles(value, strict) {
  if (!Array.isArray(value)) return strict ? null : []
  if (strict && value.length > MAX_SKILL_FILES) return null
  const list = []
  const seen = new Set()
  for (const item of value) {
    const entry = skillFileEntry(item, strict)
    if (!entry || seen.has(entry.name)) {
      if (strict) return null
      continue
    }
    seen.add(entry.name)
    list.push(entry)
    if (!strict && list.length === MAX_SKILL_FILES) break
  }
  return list
}

function skillFileEntry(item, strict) {
  if (!isPlainObject(item)) return null
  if (strict && (Object.keys(item).length !== 2 || !Object.hasOwn(item, 'name') || !Object.hasOwn(item, 'body'))) return null
  if (!isSkillName(item.name)) return null
  if (typeof item.body !== 'string' || item.body.length > MAX_SKILL_FILE_BODY) return null
  return { name: item.name, body: item.body }
}

function strictSkillAssignments(value) {
  if (Array.isArray(value)) return { detail: 'skillAssignments must be an object map { [selector]: string[] }, not an array.' }
  if (!isPlainObject(value)) return { detail: 'skillAssignments must be an object map { [selector]: string[] }, not a non-plain object.' }
  const types = Object.keys(value)
  if (types.length > MAX_ASSIGNMENT_TYPES) return { detail: `skillAssignments has ${types.length} selectors; the limit is ${MAX_ASSIGNMENT_TYPES}.` }
  const map = {}
  for (const type of types) {
    if (!validSkillSelector(type)) return { detail: `Invalid skill selector "${type}". Expected a node type id, group:<group>, role:<role>, or team:<id>.` }
    const names = uniqueSkillNames(value[type], true)
    if (!names) return { detail: skillNameProblem(type, value[type]) }
    map[type] = names
  }
  return { value: map }
}

function skillNameProblem(type, value) {
  if (!Array.isArray(value)) return `Skills for "${type}" must be an array of skill names.`
  if (value.length > MAX_ASSIGNMENT_SKILLS) return `Selector "${type}" lists ${value.length} skills; the limit is ${MAX_ASSIGNMENT_SKILLS}.`
  const invalid = value.find((name) => !isSkillName(name))
  return `Invalid skill name ${JSON.stringify(invalid)} for selector "${type}".`
}

function skillFileProblem(value) {
  if (!Array.isArray(value)) return 'skillFiles must be an array of { name, body } entries.'
  if (value.length > MAX_SKILL_FILES) return `skillFiles exceeds the limit of ${MAX_SKILL_FILES} files.`
  const seen = new Set()
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index]
    if (!isPlainObject(item)) return `skillFiles[${index}] must be a plain object.`
    const unexpected = Object.keys(item).filter((key) => key !== 'name' && key !== 'body')
    if (Object.keys(item).length !== 2 || !Object.hasOwn(item, 'name') || !Object.hasOwn(item, 'body')) {
      return unexpected.length ? `skillFiles[${index}] contains unexpected key "${unexpected[0]}"; only name and body are allowed.` : `skillFiles[${index}] must contain name and body.`
    }
    if (!isSkillName(item.name)) return `skillFiles[${index}] has invalid name ${JSON.stringify(item.name)}.`
    if (typeof item.body !== 'string') return `skillFiles[${index}] "${item.name}" body must be text.`
    if (item.body.length > MAX_SKILL_FILE_BODY) return `skillFiles[${index}] "${item.name}" body exceeds ${MAX_SKILL_FILE_BODY} characters.`
    if (seen.has(item.name)) return `skillFiles[${index}] duplicates skill file "${item.name}".`
    seen.add(item.name)
  }
  return 'skillFiles is invalid.'
}

function uniqueSkillNames(value, strict) {
  if (!Array.isArray(value)) return strict ? null : []
  if (strict && value.length > MAX_ASSIGNMENT_SKILLS) return null
  const names = []
  const seen = new Set()
  for (const name of value) {
    if (!isSkillName(name)) {
      if (strict) return null
      continue
    }
    if (seen.has(name)) continue
    seen.add(name)
    names.push(name)
    if (!strict && names.length === MAX_ASSIGNMENT_SKILLS) break
  }
  if (!names.length) return strict && value.length ? null : []
  return names
}

function stripImportedNode(node) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node
  return omitRuntimeFields(node)
}

function stripNode(node) {
  const copy = omitRuntimeFields(node)
  if (copy.collaboration) copy.collaboration = { skillNames: copy.collaboration.skillNames || [], skillNote: copy.collaboration.skillNote || '', teamEnabled: copy.collaboration.teamEnabled === true, teamNote: copy.collaboration.teamNote || '' }
  return copy
}

function omitRuntimeFields(node) {
  const copy = { ...node }
  for (const key of RUNTIME_FIELDS) if (!node.frozen || !['output', 'media', 'images', 'poster'].includes(key)) delete copy[key]
  return copy
}
