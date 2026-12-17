import { createHash } from 'node:crypto'
import { agentRole, cleanNodeData, getAgentRole, resolveNodeType } from '../../node-types.js'
import { declarativeExecutionHash, declarativeExecutionInputs } from '../canvas/declarative-node.js'
import { cleanContextPolicy, compileAgentContext } from '../runtime/context.js'
import { conditionRefs } from '../workflow/condition.js'
import { currentInputEdge } from '../workflow/round-feedback.js'
import { skillNamesOn } from './query.js'

export function contentStamp(node) {
  const fields = [node?.body || '', node?.prompt || '', node?.media?.id || '', node?.media?.remoteUrl || '', JSON.stringify(cleanNodeData(node?.data) || {}), JSON.stringify(cleanNodeData(node?.output) || {})]
  const images = node?.images || []
  if (images.length && (images.length > 1 || images[0].id !== node?.media?.id || images[0].remoteUrl !== node?.media?.remoteUrl)) fields.push(JSON.stringify(images.map((image) => [image.id, image.remoteUrl])))
  return createHash('sha256').update(fields.join('\n')).digest('hex')
}

function ownWrite(project, readerId, sourceId) {
  const edge = (project?.edges || []).find((item) => item.role === 'target' && item.from === readerId && item.to === sourceId)
  if (!edge?.selfStamp) return false
  const source = (project?.nodes || []).find((item) => item.id === sourceId)
  const stamp = contentStamp(source)
  return edge.selfStamp === stamp || Boolean(edge.targetHash
    && project.edges.some((peer) => peer.role === 'target' && peer.to === sourceId && peer.from !== readerId && peer.targetHash && peer.selfStamp === stamp))
}

const SKILL_SCRIPT_RESULT_KEYS = new Set(['renderState', 'measuredSec', 'durationSec', 'qaPassed'])

function skillScriptResultField(key, definition) {
  if (SKILL_SCRIPT_RESULT_KEYS.has(key) || (typeof key === 'string' && /(?:Url|URI|url|uri)$/.test(key))) return true
  const fields = Array.isArray(definition?.card?.fields) ? definition.card.fields : []
  return fields.some((field) => (field?.display === 'media' || field?.display === 'image')
    && Array.isArray(field.path) && field.path[0] === 'data' && field.path.length === 2 && field.path[1] === key)
}

function skillScriptHashData(data, definition) {
  const clean = cleanNodeData(data)
  const source = clean && typeof clean === 'object' && !Array.isArray(clean) ? clean : {}
  if (definition?.executor !== 'skill-script') return source
  const next = {}
  for (const [key, value] of Object.entries(source)) {
    if (!skillScriptResultField(key, definition)) next[key] = value
  }
  return next
}

export function nodeInputHash(project, node, skillChecksums = {}) {
  const definition = resolveNodeType(node.type, project)
  const behaviorHash = declarativeExecutionHash(definition)
  const hashedData = skillScriptHashData(node.data, definition)
  const stampedTargets = new Set()
  for (const edge of project?.edges || []) {
    if (edge.role === 'target' && edge.from === node.id && edge.selfStamp) stampedTargets.add(edge.to)
  }
  const normalized = {
    ...project,
    nodes: (project?.nodes || []).map((source) => source.type === 'team' ? { ...source, channel: [] } : stampedTargets.has(source.id) && ownWrite(project, node.id, source.id) ? {
      ...source,
      body: '[self-output]',
      prompt: resolveNodeType(source.type, project)?.group === 'text' ? source.prompt : '[self-output]',
      data: { self: true },
      output: { self: true },
      slots: (source.slots || []).map((slot) => ({ id: slot.id, text: '[self-output]' })),
      cards: { identity: '[self-output]', intent: '[self-output]', exit: '[self-output]' },
      media: source.media ? { kind: source.media.kind, id: 'self-output' } : null,
      images: source.images?.length ? [{ kind: 'image', id: 'self-output' }] : [],
      poster: source.poster ? { kind: source.poster.kind, id: 'self-output' } : null,
    } : source).map((source) => !behaviorHash || source.type === 'skill' ? source : { ...source, title: '' }),
  }
  if (definition?.executor === 'skill-script') {
    const ownIndex = normalized.nodes.findIndex((source) => source.id === node.id)
    const own = ownIndex >= 0 ? normalized.nodes[ownIndex] : null
    const masked = own?.data && own.data.self === true && Object.keys(own.data).length === 1
    if (own && !masked) normalized.nodes[ownIndex] = { ...own, data: hashedData }
  }
  const live = { ...(normalized.nodes.find((item) => item.id === node.id) || node), output: {} }
  if (definition?.executor === 'skill-script' && !(live.data && live.data.self === true && Object.keys(live.data).length === 1)) live.data = hashedData
  const policy = cleanContextPolicy(node.context)
  const skills = policy.includeSkills ? skillNamesOn(project, node).sort().map((name) => ({ name, body: `checksum:${skillChecksums[name] || ''}` })) : []
  const context = compileAgentContext(normalized, live, skills)
  const manifests = []
  if (node.type === 'agent') {
    const targets = (project?.edges || []).filter((edge) => edge.role === 'target' && edge.from === node.id).map((edge) => edge.to).sort()
    for (const id of targets) {
      const target = normalized.nodes.find((item) => item.id === id)
      if (target) manifests.push(compileAgentContext(normalized, live, skills, target).manifest.hash)
    }
  }
  if (!manifests.length) manifests.push(context.manifest.hash)
  const whenDeps = conditionRefs(node.when).sort().map((refId) => {
    const refNode = (project?.nodes || []).find((item) => item.id === refId)
    return `whenRef:${refId}:${refNode?.status || ''}:${refNode ? contentStamp(refNode) : ''}`
  })
  const lines = [
    ...manifests,
    `type:${node.type || ''}`,
    ...(behaviorHash ? [`behavior:${behaviorHash}`] : []),
    ...(behaviorHash ? [`inputs:${JSON.stringify(declarativeExecutionInputs(definition, { node, project, context }))}`] : []),
    `data:${JSON.stringify(hashedData)}`,
    ...(node.when ? [`when:${node.when}`] : []),
    ...(node.until ? [`until:${node.until}`] : []),
    ...whenDeps,
    ...(node.type === 'agent' ? [`role:${JSON.stringify(getAgentRole(agentRole(node.role), project))}`, `checks:${(node.checks || []).join('\n')}`] : []),
    `provider:${node.provider || ''}`,
    `model:${node.model || ''}`,
    `thinking:${node.thinking || ''}`,
  ]
  return { hash: createHash('sha256').update(lines.join('\n')).digest('hex'), unspecified: !(node.subscribe?.length) }
}

export function sourceStampOf(project, agentId) {
  const byId = new Map((project?.nodes || []).map((node) => [node.id, node]))
  const lines = []
  for (const edge of project?.edges || []) {
    if (edge.to !== agentId || !currentInputEdge(edge) || edge.role === 'skill') continue
    const node = byId.get(edge.from)
    if (!node) continue
    lines.push([edge.role || 'source', edge.from, node.body || '', node.prompt || '', node.media?.id || ''].join('\n'))
  }
  lines.sort()
  return createHash('sha256').update(lines.join('\n---\n')).digest('hex')
}

export function targetInputHash(project, agent, targetId, skillChecksums = {}) {
  return nodeInputHash({ ...project, edges: project.edges.filter((edge) => edge.role !== 'target' || edge.from !== agent.id || edge.to === targetId) }, agent, skillChecksums).hash
}

export function adoptRunHash(edges, agentId, before, after) {
  if (!before || !after || before === after) return edges
  for (const edge of edges || []) {
    if (edge.role === 'target' && edge.from === agentId && edge.readHash === before) edge.readHash = after
  }
  return edges
}

export {
  ownWrite,
}
