import { randomUUID } from 'node:crypto'
import { agentRole, bindProjectExecutors, cleanChecks, cleanNodeData, resolveNodeType, validNodeType } from '../../node-types.js'
import { layoutGraph, separateNodes } from '../canvas/layout.js'
import { edgeRole } from '../canvas/graph-types.js'
import { validSkillSelector } from '../canvas/type-skills.js'
import { cleanContextPolicy } from '../runtime/context.js'
import { attemptCount, cleanSchedulerRetry } from '../runtime/retry-policy.js'
import { explicitContextEdges } from '../workflow/graph-admission.js'
import { cleanDiagnostics, cleanEvents, cleanWorkflow, reportDiagnostic } from '../workflow/model.js'
import { restoreOrchestrationNodeTypes, validateOrchestrationNodeTypes } from '../workflow/node-type-template.js'
import { currentInputEdge } from '../workflow/round-feedback.js'
import { EDGE_ROLES, NODE_GAP, NODE_HEIGHT, NODE_WIDTH, THINKING, asText, clampInt, cleanCards, cleanChannel, cleanNames, cleanResumeAt, cleanRuns, cleanSlots, clip, finite, teamMemberName } from './shared.js'

export function blankNode(type, x = 80, y = 80, project) {
  const kind = validNodeType(type) ? type : 'record'
  const registered = resolveNodeType(kind, project)
  const defaults = { ...(registered?.defaults || {}) }
  for (const key of ['status', 'error', 'media', 'poster', 'attempts', 'resumeAt', 'lastRequest', 'inputHash', 'runs', 'review', 'channel', 'liveSessionId', 'images', 'slots', 'paused', 'frozen']) delete defaults[key]
  const node = {
    id: randomUUID(),
    type: kind,
    x: finite(x, 80),
    y: finite(y, 80),
    title: '',
    body: '',
    prompt: '',
    provider: '',
    model: '',
    thinking: '',
    useUpstream: true,
    status: 'idle',
    error: '',
    media: null,
    images: [],
    poster: null,
    lastRequest: null,
    folderId: '',
    collapsed: false,
    frozen: false,
    cards: { identity: '', intent: '', exit: '' },
    slots: [],
    subscribe: [],
    inputHash: '',
    attempts: 0,
    resumeAt: '',
    runs: [],
    review: '',
    channel: [],
    liveSessionId: '',
    paused: false,
    report: 'auto',
    collaboration: {
      teamEnabled: kind === 'team',
      teamNote: '',
      skillNames: [],
      skillNote: '',
    },
    skillMode: 'free',
    skillAssignments: {},
    skillTrace: [],
  }
  return {
    ...node,
    ...defaults,
    id: node.id,
    type: kind,
    x: node.x,
    y: node.y,
    status: 'idle',
    error: '',
    media: null,
    poster: null,
    attempts: 0,
    resumeAt: '',
    lastRequest: null,
    inputHash: '',
    runs: [],
    review: '',
    channel: [],
    liveSessionId: '',
    images: [],
    slots: [],
    paused: false,
    frozen: false,
    skillTrace: [],
    data: cleanNodeData(defaults.data) || {},
    output: {},
    context: cleanContextPolicy(defaults.context),
  }
}

export function mainAgentNode() {
  const node = blankNode('lead', 420, 180)
  node.title = '主智能体'
  return node
}

export function blankProject(title = '') {
  return {
    id: randomUUID(),
    title: clip(title, 80),
    updatedAt: Date.now(),
    viewport: { x: 48, y: 48, zoom: 1 },
    nodes: [],
    edges: [],
    autoRun: true,
    paused: false,
  }
}

const ALERT_ACTIONS = ['settings', 'inspect', 'resume']

export function cleanBlockingAlert(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const id = typeof value.id === 'string' ? value.id.trim().slice(0, 80) : ''
  const code = typeof value.code === 'string' ? value.code.trim().slice(0, 80) : ''
  const at = typeof value.at === 'string' && Number.isFinite(Date.parse(value.at)) ? new Date(Date.parse(value.at)).toISOString() : ''
  if (!id || !code || !at) return null
  const severity = value.severity === 'fatal' ? 'fatal' : 'blocked'
  return {
    id,
    code,
    severity,
    nodeId: typeof value.nodeId === 'string' ? value.nodeId.slice(0, 80) : '',
    nodeTitle: typeof value.nodeTitle === 'string' ? value.nodeTitle.slice(0, 120) : '',
    message: typeof value.message === 'string' ? value.message.slice(0, 800) : '',
    action: ALERT_ACTIONS.includes(value.action) ? value.action : 'inspect',
    pausedCanvas: value.pausedCanvas === true,
    at,
  }
}

export function cleanSkillAssignments(value) {
  if (!value || typeof value !== 'object') return {}
  const result = {}
  for (const type of Object.keys(value).filter(validSkillSelector)) {
    const names = Array.isArray(value[type]) ? value[type].map((name) => clip(String(name), 80)).filter(Boolean).slice(0, 8) : []
    if (Array.isArray(value[type])) result[type] = names
  }
  return result
}

const SKILL_FILE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/

const MAX_SKILL_FILES = 12

const MAX_SKILL_FILE_BODY = 16000

export function cleanSkillFiles(value) {
  if (!Array.isArray(value)) return []
  const files = []
  const seen = new Set()
  for (const item of value) {
    if (!plainRecord(item)) continue
    const name = item.name
    const body = item.body
    if (typeof name !== 'string' || !SKILL_FILE_NAME.test(name)) continue
    if (typeof body !== 'string' || body.length > MAX_SKILL_FILE_BODY) continue
    if (seen.has(name)) continue
    seen.add(name)
    files.push({ name, body })
    if (files.length === MAX_SKILL_FILES) break
  }
  return files
}

function plainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function cleanMedia(value) {
  if (!value || typeof value !== 'object') return null
  const id = typeof value.id === 'string' && /^[a-zA-Z0-9-]{16,80}$/.test(value.id) ? value.id : ''
  const remoteUrl = typeof value.remoteUrl === 'string' && /^https?:\/\//i.test(value.remoteUrl) ? value.remoteUrl.slice(0, 2000) : ''
  if (!id && !remoteUrl) return null
  const kind = value.kind === 'video' ? 'video' : value.kind === 'audio' ? 'audio' : 'image'
  const mime = typeof value.mime === 'string' ? value.mime.slice(0, 80) : ''
  return { id, kind, mime, remoteUrl }
}

function cleanLastRequest(value) {
  if (!value || typeof value !== 'object') return null
  return {
    at: finite(value.at, Date.now()),
    kind: clip(value.kind, 40),
    model: clip(value.model, 120),
    thinking: clip(value.thinking, 40),
    prompt: asText(value.prompt),
    endpoint: clip(value.endpoint, 160),
    note: clip(value.note, 400),
    params: value.params && typeof value.params === 'object' ? value.params : {},
  }
}

function plainDataObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function mergePlainData(defaults, provided) {
  const merged = { ...defaults }
  for (const [key, value] of Object.entries(provided)) {
    merged[key] = plainDataObject(value) && plainDataObject(merged[key]) ? mergePlainData(merged[key], value) : value
  }
  return merged
}

const SKILL_TRACE_SOURCES = ['type', 'assignment', 'role', 'group', 'team', 'match', 'edge', 'carried']

function cleanSkillTrace(value) {
  if (!Array.isArray(value)) return []
  const trace = []
  const seen = new Set()
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    if (typeof item.name !== 'string' || !SKILL_TRACE_SOURCES.includes(item.source)) continue
    const name = clip(item.name, 80).trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    trace.push({ name, source: item.source })
    if (trace.length >= 12) break
  }
  return trace
}

function cleanWriter(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { source: '', sessionId: '' }
  const rawSession = value.sessionId
  const sessionId = typeof rawSession === 'string' ? rawSession : ''
  if (value.source === 'child' && sessionId.length > 0 && sessionId.length <= 80) return { source: 'child', sessionId }
  if (value.source === 'model' && (rawSession === undefined || rawSession === '')) return { source: 'model', sessionId: '' }
  return { source: '', sessionId: '' }
}

export function mergeNodeData(defaults, caller) {
  const base = plainDataObject(defaults) ? cleanNodeData(defaults) || {} : {}
  if (caller == null) return base
  if (!plainDataObject(caller)) return {}
  const provided = cleanNodeData(caller)
  if (!plainDataObject(provided)) return base
  return mergePlainData(base, provided)
}

export function normalizeNode(input, index = 0, project) {
  const type = validNodeType(input?.type) ? input.type : 'record'
  const registered = resolveNodeType(type, project)
  const rejected = project?.nodeTypeErrors?.some((item) => item.id === type)
  const restored = registered && input?.error === 'unknown-node-type'
  const base = blankNode(type, 80 + (index % 4) * 40, 80 + Math.floor(index / 4) * 40, project)
  const callerData = input && typeof input === 'object' && Object.prototype.hasOwnProperty.call(input, 'data') ? input.data : undefined
  input = { ...base, ...input }
  const id = typeof input?.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(input.id) ? input.id : base.id
  const collaboration = input?.collaboration && typeof input.collaboration === 'object' ? input.collaboration : {}
  const skillNames = Array.isArray(collaboration.skillNames)
    ? collaboration.skillNames.map((name) => clip(String(name), 80)).filter(Boolean).slice(0, 12)
    : []
  const images = Array.isArray(input?.images) ? input.images.map(cleanMedia).filter(Boolean).slice(0, 4) : []
  return {
    ...base,
    id,
    type,
    x: finite(input?.x, base.x),
    y: finite(input?.y, base.y),
    title: clip(input?.title, 80),
    body: asText(input?.body),
    prompt: asText(input?.prompt),
    provider: clip(input?.provider, 120),
    model: clip(input?.model, 120),
    thinking: THINKING.includes(input?.thinking) ? input.thinking : '',
    useUpstream: input?.useUpstream !== false,
    status: rejected ? 'error' : restored ? 'idle' : ['idle', 'generating', 'done', 'error', 'skipped'].includes(input?.status) ? input.status : 'idle',
    error: rejected ? 'unknown-node-type' : restored ? '' : clip(input?.error, 800),
    when: clip(input?.when, 400),
    until: clip(input?.until, 400),
    media: cleanMedia(input?.media),
    poster: cleanMedia(input?.poster),
    images,
    lastRequest: cleanLastRequest(input?.lastRequest),
    folderId: typeof input?.folderId === 'string' ? input.folderId : '',
    collapsed: input?.collapsed === true,
    frozen: input?.frozen === true,
    cards: cleanCards(input?.cards),
    slots: cleanSlots(input?.slots),
    subscribe: cleanNames(input?.subscribe, 40),
    inputHash: restored ? '' : clip(input?.inputHash, 80),
    attempts: restored ? 0 : attemptCount(input?.attempts),
    resumeAt: restored ? '' : cleanResumeAt(input?.resumeAt),
    paused: input?.paused === true,
    report: input?.report === 'always' || input?.report === 'never' ? input.report : 'auto',
    review: input?.review === 'needs-review' ? 'needs-review' : '',
    dispatch: type === 'agent' && input?.dispatch === 'split' ? 'split' : 'shared',
    role: type === 'agent' ? agentRole(input?.role) : '',
    checks: type === 'agent' ? cleanChecks(input?.checks) : [],
    templateId: type === 'agent' ? clip(input?.templateId, 80) : '',
    teamName: type === 'agent' ? teamMemberName(input?.teamName, input?.id) : '',
    liveSessionId: type === 'agent' ? clip(input?.liveSessionId, 80) : '',
    channel: type === 'team' ? cleanChannel(input?.channel) : [],
    runs: cleanRuns(input?.runs),
    collaboration: {
      teamEnabled: Boolean(collaboration.teamEnabled) || type === 'team',
      teamNote: asText(collaboration.teamNote),
      skillNames,
      skillNote: asText(collaboration.skillNote),
    },
    skillMode: input?.skillMode === 'preset' ? 'preset' : 'free',
    skillAssignments: cleanSkillAssignments(input?.skillAssignments),
    skillTrace: cleanSkillTrace(input?.skillTrace),
    writer: cleanWriter(input?.writer),
    data: callerData === undefined
      ? (base.data && typeof base.data === 'object' && !Array.isArray(base.data) ? cleanNodeData(base.data) || {} : {})
      : (callerData && typeof callerData === 'object' && !Array.isArray(callerData) ? cleanNodeData(callerData) || {} : {}),
    output: input?.output && typeof input.output === 'object' ? cleanNodeData(input.output) : {},
    context: cleanContextPolicy(input?.context),
  }
}

export function normalizeProject(input, executors, options = {}) {
  if (input?.nodes?.length > 2000 || input?.edges?.length > 12000) throw new Error('graph-capacity-exceeded:2000-nodes:12000-edges')
  const project = blankProject(input?.title || '')
  bindProjectExecutors(project, executors)
  if (typeof input?.id === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(input.id)) project.id = input.id
  project.title = clip(input?.title, 80)
  project.leadSkillsInitialized = input?.leadSkillsInitialized === true
  project.executionSessionId = typeof input?.executionSessionId === 'string' ? clip(input.executionSessionId, 160) : ''
  project.workflow = cleanWorkflow(input?.workflow)
  const automaticLoop = project.workflow.enabled && project.workflow.mode === 'loop'
  project.templateDraft = !automaticLoop && input?.templateDraft === true
  project.scaffoldPaused = input?.scaffoldPaused === true
  project.autoRun = automaticLoop || input?.autoRun === true
  if (typeof input?.paused === 'boolean') project.paused = input.paused
  else delete project.paused
  for (const key of ['edgeTypes', 'agentRoles']) if (Array.isArray(input?.[key])) project[key] = cleanNodeData(input[key])
  project.schedulerRetry = cleanSchedulerRetry(input?.schedulerRetry)
  const blockingAlert = cleanBlockingAlert(input?.blockingAlert)
  if (blockingAlert) project.blockingAlert = blockingAlert
  if (input && typeof input === 'object' && Object.hasOwn(input, 'skillAssignments')) {
    project.skillAssignments = cleanSkillAssignments(input.skillAssignments)
  }
  if (input && typeof input === 'object' && Object.hasOwn(input, 'skillFiles')) {
    project.skillFiles = cleanSkillFiles(input.skillFiles)
  }
  if (input?.workflowBinding?.capabilityId && validNodeType(input.workflowBinding.capabilityId)) project.workflowBinding = cleanNodeData(input.workflowBinding)
  if (input?.capabilityState && typeof input.capabilityState === 'object') project.capabilityState = cleanNodeData(input.capabilityState)
  if (Array.isArray(input?.nodeTypes)) {

    const typeOptions = Array.isArray(executors) ? { executors } : undefined
    const applied = options.registerNodeTypes === false
      ? { ...validateOrchestrationNodeTypes(input.nodeTypes, typeOptions), types: structuredClone(input.nodeTypes) }
      : restoreOrchestrationNodeTypes(input.nodeTypes, typeOptions)
    project.nodeTypes = applied.types
    if (applied.errors.length) project.nodeTypeErrors = applied.errors
  }
  project.events = cleanEvents(input?.events)
  project.diagnostics = cleanDiagnostics(input?.diagnostics)
  project.updatedAt = finite(input?.updatedAt, Date.now())
  const zoom = finite(input?.viewport?.zoom, 1)
  project.viewport = {
    x: finite(input?.viewport?.x, 48),
    y: finite(input?.viewport?.y, 48),
    zoom: Math.min(2.5, Math.max(0.02, zoom)),
  }
  const nodes = Array.isArray(input?.nodes) ? input.nodes.map((node, index) => normalizeNode(node, index, project)) : []
  const ids = new Set(nodes.map((node) => node.id))
  const seen = new Set()
  const unique = []
  for (const node of nodes) {
    if (seen.has(node.id)) continue
    seen.add(node.id)
    unique.push(node)
  }
  const folderIds = new Set(unique.filter((node) => node.type === 'folder').map((node) => node.id))
  for (const node of unique) {
    if (node.type === 'folder' || node.folderId === node.id || !folderIds.has(node.folderId)) node.folderId = ''
  }
  project.nodes = unique
  for (const diagnostic of project.diagnostics) {
    if (diagnostic.kind === 'node-type' && !project.nodeTypeErrors?.some((item) => unique.some((node) => node.id === diagnostic.nodeId && node.type === item.id))) diagnostic.status = 'resolved'
  }
  for (const error of project.nodeTypeErrors || []) {
    for (const node of unique.filter((item) => item.type === error.id)) reportDiagnostic(project, { kind: 'node-type', nodeId: node.id, message: `${error.id}: ${error.error}${error.detail ? ': ' + error.detail : ''}` })
  }
  const edges = []
  const edgeIds = new Set()
  const pairs = new Set()
  const inputEdges = Array.isArray(input?.edges) ? input.edges.map((edge) => edge && ({ ...edge, role: edgeRole(edge, project) })) : []
  for (const edge of options.contextEdges === false ? inputEdges : explicitContextEdges(unique, inputEdges)) {
    if (!edge || !ids.has(edge.from) || !ids.has(edge.to) || edge.from === edge.to) continue
    const pair = `${edge.from}->${edge.to}${edge.role === 'feedback' ? ':feedback' : ''}`
    if (pairs.has(pair)) continue
    pairs.add(pair)
    const id = typeof edge.id === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(edge.id) && !edgeIds.has(edge.id)
      ? edge.id
      : randomUUID()
    edgeIds.add(id)
    const normalized = normalizeEdge({ ...edge, role: edgeRole(edge, project) }, unique.find((node) => node.id === edge.from), id)
    if (normalized.role === 'skill' && typeof edge.autoSkill !== 'boolean') {
      const name = unique.find((node) => node.id === edge.from)?.title
      const target = unique.find((node) => node.id === edge.to)
      if (target?.skillTrace.some((entry) => entry.name === name && !['edge', 'carried'].includes(entry.source))) normalized.autoSkill = true
    }
    edges.push(normalized)
  }
  project.edges = withoutCycles(edges)
  if (options.layoutMissing) project.nodes = layoutNodes(unique, project.edges, project.nodeTypes)
  return project
}

export function normalizeEdge(edge, fromNode, id = edge?.id) {
  const role = EDGE_ROLES.includes(edge?.role)
    ? edge.role
    : fromNode?.type === 'skill' ? 'skill' : 'source'

  const rawLimit = Number(edge?.loopLimit)
  const limitMissing = edge?.loopLimit == null || edge?.loopLimit === '' || !Number.isFinite(rawLimit)
  const loopLimit = role !== 'target'
    ? 1
    : limitMissing || rawLimit === 0
      ? 0
      : clampInt(rawLimit, 1, 99, 1)
  return {
    id,
    from: edge.from,
    to: edge.to,
    fromSide: edge.fromSide === 'left' ? 'left' : 'right',
    toSide: edge.toSide === 'right' ? 'right' : 'left',
    role,
    ...(edge.type ? { type: clip(edge.type, 31) } : {}),
    ...(role === 'skill' && typeof edge?.autoSkill === 'boolean' ? { autoSkill: edge.autoSkill } : {}),
    scope: edge?.scope === 'hop' ? 'hop' : 'global',
    priority: role === 'target' ? clampInt(edge?.priority, -20, 20, 0) : 0,
    loopLimit,
    loopCount: role === 'target' ? clampInt(edge?.loopCount, 0, 99, 0) : 0,
    readHash: role === 'target' ? clip(edge?.readHash, 80) : '',
    targetHash: role === 'target' ? clip(edge?.targetHash, 80) : '',
    selfStamp: role === 'target' ? clip(edge?.selfStamp, 80) : '',
    sourceStamp: role === 'target' ? clip(edge?.sourceStamp, 80) : '',
    verdict: role === 'target' && ['pass', 'unchanged', 'revise', 'limit'].includes(edge?.verdict) ? edge.verdict : '',
  }
}

function withoutCycles(edges) {
  const kept = []
  for (const edge of edges) {
    if (currentInputEdge(edge) && reaches(kept.filter(currentInputEdge), edge.to, edge.from)) continue
    kept.push(edge)
  }
  return kept
}

function reaches(edges, start, target) {
  const seen = new Set()
  const queue = [start]
  while (queue.length) {
    const id = queue.pop()
    if (id === target) return true
    if (!id || seen.has(id)) continue
    seen.add(id)
    for (const edge of edges) if (edge.from === id) queue.push(edge.to)
  }
  return false
}

function overlaps(x, y, occupied) {
  return occupied.some((item) => x < item.x + NODE_WIDTH + NODE_GAP
    && x + NODE_WIDTH + NODE_GAP > item.x
    && y < item.y + NODE_HEIGHT + NODE_GAP
    && y + NODE_HEIGHT + NODE_GAP > item.y)
}

export function canvasOccupants(nodes) {
  const collapsed = new Set((nodes || []).filter((node) => node.type === 'folder' && node.collapsed).map((node) => node.id))
  return (nodes || []).filter((node) => node.type !== 'folder' && !(node.folderId && collapsed.has(node.folderId)))
}

export function placeGeneratedNode(nodes, sourceId, preferred) {
  const source = nodes.find((node) => node.id === sourceId && node.type !== 'folder')
  const start = source
    ? { x: source.x + NODE_WIDTH + NODE_GAP, y: source.y }
    : { x: finite(preferred?.x, 80), y: finite(preferred?.y, 80) }
  const occupied = canvasOccupants(nodes)
  let y = start.y
  while (overlaps(start.x, y, occupied)) {
    y = Math.max(...occupied
      .filter((item) => start.x < item.x + NODE_WIDTH + NODE_GAP && start.x + NODE_WIDTH + NODE_GAP > item.x)
      .map((item) => item.y + NODE_HEIGHT + NODE_GAP))
  }
  return { x: start.x, y }
}

export function placeAt(nodes, x, y) {
  if (!overlaps(x, y, canvasOccupants(nodes))) return { x, y }
  return placeGeneratedNode(nodes, '', { x, y })
}

export function layoutNodes(nodes, edges = [], definitions = []) {
  return layoutGraph(nodes, edges, definitions)
}

export function structuralColumn(project, nodeId) {
  const byId = new Map((project?.nodes || []).map((node) => [node.id, node]))
  const memo = new Map()
  function column(id) {
    if (memo.has(id)) return memo.get(id)
    memo.set(id, 0)
    const parents = []
    for (const edge of project?.edges || []) {
      if (edge.to !== id || edge.role === 'skill' || edge.role === 'previous' || !currentInputEdge(edge)) continue
      const source = byId.get(edge.from)
      if (!source || source.type === 'skill' || source.type === 'folder' || source.type === 'lead') continue
      parents.push(edge.from)
    }
    const value = parents.length ? 1 + Math.max(...parents.map(column)) : 0
    memo.set(id, value)
    return value
  }
  return column(nodeId)
}

const COLUMN_GAP = 220

export function placeLayerNode(project, nodeId) {
  const node = project?.nodes?.find((item) => item.id === nodeId)
  if (!node || node.type === 'skill' || node.type === 'folder' || node.type === 'lead') return node
  const column = structuralColumn(project, nodeId)
  const lead = project.nodes.find((item) => item.type === 'lead')
  const origin = lead ? lead.x + NODE_WIDTH + COLUMN_GAP : 80
  const x = origin + column * (NODE_WIDTH + COLUMN_GAP)
  const siblings = project.nodes.filter((item) => item.id !== node.id && item.type !== 'skill' && item.type !== 'folder' && item.x === x)
  node.x = x
  node.y = 80 + siblings.length * (NODE_HEIGHT + NODE_GAP)
  separateNodes([...project.nodes.filter((item) => item.id !== node.id), node], project.nodeTypes)
  return node
}

export {
  SKILL_TRACE_SOURCES,
  cleanSkillTrace,
  reaches,
}
