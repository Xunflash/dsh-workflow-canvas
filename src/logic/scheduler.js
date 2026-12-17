import { randomUUID } from 'node:crypto'
import { cleanNodeData, hasOutputValue, resolveNodeType } from '../../node-types.js'
import { cleanContextPolicy, compileAgentContext } from '../runtime/context.js'
import { classifyNodeError, retryAllowed, retryBlocked, retryDue, retryLimit, retryPending } from '../runtime/retry-policy.js'
import { conditionRefs, evaluateCondition } from '../workflow/condition.js'
import { needsGraphValue } from '../workflow/graph-loop.js'
import { currentInputEdge, feedbackAllowed, splitWorkers } from '../workflow/round-feedback.js'
import { contentStamp, nodeInputHash, ownWrite, targetInputHash } from './hashing.js'
import { blankNode, normalizeProject, placeLayerNode } from './normalize.js'
import { teamsFor, writerAgent } from './query.js'
import { clampInt } from './shared.js'

export function executionPlan(project, nodeId, { targetSources = true, targetId = '' } = {}) {
  const nodes = new Map((project?.nodes || []).map((node) => [node.id, node]))
  if (!nodes.has(nodeId)) return { ok: false, error: 'no-node' }
  const incoming = new Map()
  const delayed = new Map()
  for (const edge of project?.edges || []) {
    if (edge.role === 'target') continue
    const collection = edge.role === 'feedback' ? delayed : incoming
    const list = collection.get(edge.to) || []
    list.push(edge.from)
    collection.set(edge.to, list)
  }
  const visiting = new Set()
  const visited = new Set()
  const ordered = []
  let cycle = false
  let missingContext = false
  let unavailableType = ''
  function walk(id) {
    if (cycle || missingContext || unavailableType || visited.has(id)) return
    if (visiting.has(id)) {
      cycle = true
      return
    }
    visiting.add(id)
    const node = nodes.get(id)
    const definition = node ? resolveNodeType(node.type, project) : null
    if (node && !definition) { unavailableType = node.type; return }
    if (!node?.frozen && node?.type !== 'team') {
      for (const worker of splitWorkers(project, node)) walk(worker.id)
      const targets = node.type === 'agent' ? (project.edges || []).filter((edge) => edge.role === 'target' && edge.from === id).map((edge) => edge.to) : []
      const scoped = id === nodeId && targetId ? [targetId] : targets
      for (const from of incoming.get(id) || []) if (!targets.includes(from)) walk(from)
      if (node.type === 'agent' && (id !== nodeId || targetSources)) {
        for (const subject of scoped) {
          for (const from of incoming.get(subject) || []) if (!targets.includes(from)) walk(from)
        }
      }
      const context = cleanContextPolicy(node?.context)
      if (context.mode === 'explicit' && (id !== nodeId || targetSources || targetId || !targets.length)) {
        const excluded = new Set(context.excludeNodeIds)
        for (const from of context.nodeIds) {
          if (excluded.has(from)) continue
          const subjects = scoped.length ? scoped : [id]
          if (!subjects.some((subject) => incoming.get(id)?.includes(from) || incoming.get(subject)?.includes(from)
            || !(delayed.get(id)?.includes(from) || delayed.get(subject)?.includes(from)))) continue
          if (!nodes.has(from)) {
            missingContext = true
            break
          }
          if (!targets.includes(from) || id === nodeId && targetId && from !== targetId) walk(from)
        }
      }
    }
    visiting.delete(id)
    visited.add(id)
    if (node && (definition.executable || definition.group === 'config')) {
      ordered.push({ id, title: node.title || '', type: node.type, skip: node.frozen === true })
    }
  }
  walk(nodeId)
  if (unavailableType) return { ok: false, error: 'unknown-node-type', detail: unavailableType }
  if (missingContext) return { ok: false, error: 'no-node-context' }
  if (cycle) return { ok: false, error: 'cycle' }
  return { ok: true, nodes: ordered }
}

export const REWRITE_CONFIRM_AT = 2

function hasCreated(node) {
  if (!node || (node.status !== 'done' && node.status !== 'generating')) return false
  return Boolean(node.media?.id || node.media?.remoteUrl || node.images?.length || hasOutputValue(node.body) || hasOutputValue(node.prompt) || hasOutputValue(node.output) || hasOutputValue(node.data))
}

export function finishedRewrites(project, agentIds) {
  const ids = new Set(agentIds || [])
  const byId = new Map((project?.nodes || []).map((node) => [node.id, node]))
  const victims = []
  const seen = new Set()
  for (const edge of project?.edges || []) {
    if (edge.role !== 'target' || !ids.has(edge.from)) continue
    const target = byId.get(edge.to)
    if (!target || seen.has(target.id) || !hasCreated(target, project)) continue
    seen.add(target.id)
    victims.push(target)
  }
  return victims
}

export function rewritesOf(project, sourceIds) {
  const ids = [...new Set((Array.isArray(sourceIds) ? sourceIds : [sourceIds]).filter(Boolean))]
  const agents = new Map()
  for (const sourceId of ids) {
    for (const agent of readersOf(project, sourceId)) agents.set(agent.id, agent)
  }
  for (const node of project?.nodes || []) {
    if (node.templateId && agents.has(node.templateId)) agents.set(node.id, node)
  }
  const victims = new Map()
  const byId = new Map((project?.nodes || []).map((node) => [node.id, node]))
  for (const id of ids) {
    const node = byId.get(id)
    if (hasCreated(node, project)) victims.set(node.id, node)
  }
  for (const agent of agents.values()) {
    if ((agent.inputHash || '') === nodeInputHash(project, agent).hash) continue
    for (const edge of project?.edges || []) {
      if (edge.role !== 'target' || edge.from !== agent.id) continue
      const target = byId.get(edge.to)
      if (hasCreated(target, project)) victims.set(target.id, target)
    }
  }
  return [...victims.values()]
}

export function readersOf(project, sourceId) {
  const readers = []
  for (const node of project?.nodes || []) {
    if (node.type !== 'agent' && !resolveNodeType(node.type, project)?.executable) continue
    if (conditionRefs(node.when).includes(sourceId) || conditionRefs(node.until).includes(sourceId)) {
      readers.push(node)
      continue
    }
    const targets = (project?.edges || []).filter((edge) => edge.role === 'target' && edge.from === node.id).map((edge) => (project.nodes || []).find((target) => target.id === edge.to)).filter(Boolean)
    const packets = [compileAgentContext(project, node), ...targets.map((target) => compileAgentContext(project, node, [], target))]
    if (packets.some(({ manifest }) => [...manifest.sources, ...manifest.teams].some((source) => source.id === sourceId))) readers.push(node)
  }
  return readers
}

export function reviewRun(project, nodeId, skillChecksums = {}, options = {}) {
  const plan = executionPlan(project, nodeId, options)
  if (!plan.ok) return plan
  const byId = new Map((project?.nodes || []).map((node) => [node.id, node]))
  let unspecified = false
  const nodes = plan.nodes.map((item) => {
    if (item.skip) return { ...item, action: 'skip', unspecified: false }
    const node = byId.get(item.id)
    const current = nodeInputHash(project, node, skillChecksums)
    if (current.unspecified) unspecified = true
    const stored = node?.inputHash || ''
    const missingOutput = requiresExecutorOutput(project, node) && node.status === 'done' && !finishedOutput(node, project)
    const missingTarget = node.type === 'agent' && project.edges.some((edge) => {
      if (edge.role !== 'target' || edge.from !== node.id) return false
      const target = byId.get(edge.to)
      if (!target || target.frozen) return false
      return feedbackAllowed(project.workflow) && textOutputEmpty(target, project)
        || isMediaNode(target, project) && target.status === 'error' && retryPending(target)
    })
    const loopSettled = project.workflow?.enabled && project.workflow.mode === 'loop' && node.status === 'done'
      && stored === current.hash
      && project.edges.filter((edge) => edge.role === 'target' && edge.from === node.id).every((edge) => finishedOutput(byId.get(edge.to), project))
    const pendingWrite = node.type === 'agent' && node.status === 'done' && !loopSettled && pendingTargetEdges(project, node, skillChecksums).length > 0
    const stale = missingOutput || missingTarget || pendingWrite || (node?.status === 'idle' && node.type === 'agent') || node?.status === 'error' || (stored ? current.hash !== stored : true) || mediaAwaitingOutput(project, node, skillChecksums)
    return { ...item, action: stale ? 'stale' : 'ready', unspecified: current.unspecified }
  })
  return {
    ok: true,
    nodes,
    note: unspecified ? '还没指定切片，这份上游改任何一处都会让它过期。' : '',
  }
}

function writeSettled(edge, readHash, project) {
  const verdict = edge?.verdict || ''
  if (verdict !== 'pass' && verdict !== 'unchanged' && verdict !== 'limit') return false
  if (!edge?.sourceStamp || !project) return true
  if (edge.readHash === readHash) return true
  return terminalPictureEdge(project, edge)
}

function targetSettled(project, agent, edge, read, skillChecksums) {
  const target = project.nodes.find((node) => node.id === edge.to)
  if (target?.frozen) return true
  if (textOutputEmpty(target, project)) return false
  if (agent.status === 'done' && agent.inputHash === read && finishedOutput(target, project)
    && project.edges.some((peer) => peer.role === 'target' && peer.to === edge.to && peer.from !== edge.from)) return true
  if (!edge.targetHash) return writeSettled(edge, read, project)
  return target?.status === 'done' && ownWrite(project, agent.id, target.id) && edge.targetHash === targetInputHash(project, agent, target.id, skillChecksums)
    && (feedbackAllowed(project.workflow) || ['pass', 'unchanged', 'limit'].includes(edge.verdict) || agent.status === 'idle'
      || agent.status === 'done' && agent.inputHash === read && finishedOutput(target, project))
}

function blockedByHigherWriter(project, edge, skillChecksums, autoRetry) {
  const byId = new Map((project?.nodes || []).map((node) => [node.id, node]))
  let earlier = true
  for (const other of project.edges) {
    if (other === edge) earlier = false
    if (other.role !== 'target' || other.to !== edge.to || other.from === edge.from) continue
    const agent = byId.get(other.from)
    if (!agent) continue
    if (agent.status === 'generating') return true
    const rank = (other.priority || 0) - (edge.priority || 0)
    if (rank < 0 || rank === 0 && !earlier) continue
    if (!targetWriteReady(project, agent.id, edge.to, skillChecksums, [], autoRetry)) continue
    if ((feedbackAllowed(project.workflow) || agent.resumeAt || agent.attempts > 0) && retryPending(agent, autoRetry)) return true
    if (agent.frozen || agent.paused || agent.status === 'error' || agent.status === 'skipped') continue
    const read = nodeInputHash(project, agent, skillChecksums).hash
    if (!targetSettled(project, agent, other, read, skillChecksums)) return true
  }
  return false
}

export function settleWriteBack(edge, readHash, beforeStamp, afterStamp, verdict, attemptBudget) {
  const rawLimit = Number(edge?.loopLimit)
  const limitMissing = edge?.loopLimit == null || edge?.loopLimit === '' || !Number.isFinite(rawLimit)

  const limit = !limitMissing && rawLimit > 0 ? clampInt(rawLimit, 1, 99, 1) : null
  const prior = edge?.readHash === readHash ? clampInt(edge?.loopCount, 0, 99, 0) : 0
  const count = Math.min(99, prior + 1)
  let next = verdict === 'pass' || verdict === 'unchanged' || verdict === 'revise' ? verdict : 'revise'
  if (next !== 'pass' && beforeStamp === afterStamp) next = 'unchanged'
  if (limit != null && next !== 'pass' && next !== 'unchanged' && count >= limit) next = 'limit'
  return {
    readHash,
    selfStamp: afterStamp || beforeStamp,
    loopCount: count,
    verdict: next,
    review: next === 'limit' && limit > 1 ? 'needs-review' : '',
  }
}

export function pendingTargetEdges(project, agent, skillChecksums = {}) {
  if (!agent) return []
  const read = nodeInputHash(project, agent, skillChecksums).hash
  return (project?.edges || [])
    .filter((edge) => edge.role === 'target' && edge.from === agent.id)
    .filter((edge) => !targetSettled(project, agent, edge, read, skillChecksums))
}

export function openTargetEdges(project, agent, skillChecksums = {}, autoRetry = null) {
  return pendingTargetEdges(project, agent, skillChecksums)
    .filter((edge) => !blockedByHigherWriter(project, edge, skillChecksums, autoRetry))
    .sort((a, b) => (b.priority || 0) - (a.priority || 0))
}

export function splitAgentNodes(project, agentId) {
  const next = normalizeProject(project)
  const agent = next.nodes.find((node) => node.id === agentId)
  const targets = next.edges.filter((edge) => edge.role === 'target' && edge.from === agentId)
  if (!agent || agent.type !== 'agent' || agent.dispatch !== 'split' || agent.templateId || targets.length < 2) {
    return { project: next, created: [] }
  }
  const incoming = next.edges.filter((edge) => edge.to === agentId && edge.role !== 'target')
  const teams = new Set(next.nodes.filter((node) => node.type === 'team').map((node) => node.id))
  const memberships = next.edges.filter((edge) => edge.from === agentId && currentInputEdge(edge) && teams.has(edge.to))
  next.edges = next.edges.filter((edge) => !(edge.role === 'target' && edge.from === agentId))
  const created = []
  for (const edge of targets) {
    const target = next.nodes.find((node) => node.id === edge.to)
    let worker = next.nodes.find((node) => node.type === 'agent' && node.templateId === agentId && next.edges.some((item) => item.role === 'target' && item.from === node.id && item.to === edge.to))
    if (!worker) {
      worker = blankNode('agent', agent.x, agent.y)
      worker.title = `${agent.title || '智能体'} · ${target?.title || '下游'}`.slice(0, 80)
      worker.prompt = agent.prompt
      worker.body = agent.body
      worker.context = cleanContextPolicy(agent.context)
      worker.subscribe = [...(agent.subscribe || [])]
      worker.collaboration = structuredClone(agent.collaboration)
      worker.skillMode = agent.skillMode
      worker.data = cleanNodeData(agent.data) || {}
      worker.provider = agent.provider
      worker.model = agent.model
      worker.thinking = agent.thinking
      worker.dispatch = 'shared'
      worker.role = agent.role
      worker.checks = Array.isArray(agent.checks) ? agent.checks.slice(0, 4) : []
      worker.templateId = agentId
      next.nodes.push(worker)
      created.push(worker.id)
      for (const link of incoming) {
        next.edges.push({ ...link, id: randomUUID(), to: worker.id })
      }
      for (const link of memberships) next.edges.push({ ...link, id: randomUUID(), from: worker.id })
    }
    next.edges.push({
      id: randomUUID(),
      from: worker.id,
      to: edge.to,
      fromSide: 'right',
      toSide: 'left',
      role: 'target',
      scope: 'global',
      priority: edge.priority || 0,

      loopLimit: edge.loopLimit >= 1 && edge.loopLimit <= 99 ? edge.loopLimit : 0,
    })
    placeLayerNode(next, worker.id)
  }
  return { project: normalizeProject(next), created }
}

function requiresExecutorOutput(project, node) {
  const definition = resolveNodeType(node.type, project)
  return definition?.autoRun && (definition.group === 'text' || definition.group === 'media' || project.workflow?.enabled && project.workflow.mode === 'loop' && node.type !== 'agent' && needsGraphValue(project, node))
}

function textOutputEmpty(node, project) {
  const definition = resolveNodeType(node?.type, project)
  return node?.status === 'done' && definition?.group === 'text'
    && !hasOutputValue(node.body) && !hasOutputValue(node.output)
    && !(!definition.behavior && definition.configFields?.length > 0 && hasOutputValue(node.data))
}

export function finishedOutput(node, project, activeWriterId = '') {
  if (!node) return false
  if (node.status === 'skipped') return true
  if (!node.frozen && node.status !== 'done') return false
  if (!node.frozen && (project?.edges || []).some((edge) => edge.role === 'target' && edge.to === node.id && edge.from !== activeWriterId && project.nodes.some((writer) => writer.id === edge.from && writer.status === 'generating'))) return false
  const definition = resolveNodeType(node.type, project)
  if (!definition) return false
  if (hasMediaArtifact(node)) return true
  if (definition.group === 'config' && !definition.executable && hasOutputValue(node.data)) return true
  if (definition.group === 'text' || definition.group === 'config' || definition.group === 'media' || definition.executable) {
    return hasOutputValue(node.body) || hasOutputValue(node.output) || (!definition.behavior && definition.configFields?.length > 0 && hasOutputValue(node.data))
  }
  return false
}

const UNTIL_STACK = new Set()

function agentSealed(project, node, skillChecksums = {}) {
  if (node?.type !== 'agent' || node.status !== 'done' || !node.until) return false
  if (UNTIL_STACK.has(node.id)) return true
  return untilSatisfied(project, node, skillChecksums)
}

function agentSourceOpen(project, run, selfId, byId, skillChecksums, activeWriterId = '') {
  for (const item of run?.nodes || []) {
    if (item.id === selfId) continue
    const node = byId.get(item.id)
    if (node?.type !== 'agent') continue
    const outputs = project.edges.filter((edge) => edge.role === 'target' && edge.from === node.id)
    if (!outputs.length && splitWorkers(project, node).length) continue
    if (outputs.length && outputs.every((edge) => byId.get(edge.to)?.frozen && finishedOutput(byId.get(edge.to), project, activeWriterId))) continue
    if (!node.frozen && node.status !== 'done' && node.status !== 'skipped') return true
    if (!node.frozen && !agentSealed(project, node, skillChecksums) && node.inputHash && node.inputHash !== nodeInputHash(project, node, skillChecksums).hash) return true
    if (node.status !== 'skipped' && outputs.some((edge) => !finishedOutput(byId.get(edge.to), project, activeWriterId))) return true
  }
  return false
}

function waitingOn(project, run, selfId, targeted, skillChecksums = {}, activeWriterId = '') {
  if (!run?.ok) return true
  const byId = new Map((project.nodes || []).map((item) => [item.id, item]))
  if (agentSourceOpen(project, run, selfId, byId, skillChecksums, activeWriterId)) return true
  if (upstreamOpen(project, run, selfId, targeted, skillChecksums, activeWriterId)) return true
  return run.nodes.some((item) => {
    if (item.id === selfId) return false
    const node = byId.get(item.id)
    if (!node) return true
    if (node.type === 'agent') return false
    const definition = resolveNodeType(node.type, project)
    if (!node.frozen && ['error', 'generating'].includes(node.status)) return true
    if (!node.frozen) {
      if (node.inputHash && node.inputHash !== nodeInputHash(project, node, skillChecksums).hash) return true
      const writes = (project.edges || []).filter((edge) => edge.role === 'target' && edge.to === node.id && edge.from !== activeWriterId)
      if (writes.some((edge) => {
        const writer = byId.get(edge.from)
        if (!writer || writer.frozen) return false
        if (writer.status === 'done' || writer.status === 'skipped') return !agentSealed(project, writer, skillChecksums) && writer.inputHash && writer.inputHash !== nodeInputHash(project, writer, skillChecksums).hash
        return !(writer.status === 'idle' && writer.inputHash && edge.targetHash
          && edge.selfStamp === contentStamp(node) && edge.targetHash === targetInputHash(project, writer, node.id, skillChecksums))
      })) return true
    }
    if (!targeted.has(node.id) && !definition?.autoRun) {
      if (definition?.group === 'text') return !hasOutputValue(node.body) && !hasOutputValue(node.prompt) && !hasOutputValue(node.output)
      if (!definition?.executable) return false
    }
    if (finishedOutput(node, project, activeWriterId)) return false
    return true
  })
}

function upstreamOpen(project, run, selfId, targeted, skillChecksums = {}, activeWriterId = '') {
  if (!run?.ok) return false
  const byId = new Map((project?.nodes || []).map((node) => [node.id, node]))
  const seenNodes = new Set()
  const seenWriters = new Set()
  const targetsOf = (writerId) => {
    const ids = new Set()
    for (const edge of project?.edges || []) if (edge.role === 'target' && edge.from === writerId) ids.add(edge.to)
    return ids
  }
  const nodeOpen = (node) => {
    if (!node || node.frozen || node.id === selfId) return false
    const definition = resolveNodeType(node.type, project)
    if (node.status === 'generating' || node.status === 'error') return true
    if (node.inputHash && node.inputHash !== nodeInputHash(project, node, skillChecksums).hash) return true
    if (node.type === 'agent' || node.status === 'done' || node.status === 'skipped') return false
    if (!targeted.has(node.id) && !definition?.autoRun) {
      if (definition?.group === 'text') return !hasOutputValue(node.body) && !hasOutputValue(node.prompt) && !hasOutputValue(node.output)
      if (!definition?.executable) return false
    }
    if (!definition?.executable && !targeted.has(node.id)) return false
    return !finishedOutput(node, project, activeWriterId)
  }
  const writerSettled = (writer, edge, target) => Boolean(writer?.status === 'idle' && writer.inputHash && edge?.targetHash && target
    && edge.selfStamp === contentStamp(target) && edge.targetHash === targetInputHash(project, writer, target.id, skillChecksums))
  const writerOpen = (writer, edge, target) => {
    if (!writer || writer.frozen || writer.id === selfId) return false
    if (writer.status === 'generating' || writer.status === 'error') return true
    if (!agentSealed(project, writer, skillChecksums) && writer.inputHash && writer.inputHash !== nodeInputHash(project, writer, skillChecksums).hash) return true
    if (writer.status === 'done' || writer.status === 'skipped' || writerSettled(writer, edge, target)) return false
    return true
  }
  const walkWriter = (writer, edge, target) => {
    if (!writer || writer.frozen || writer.id === selfId || seenWriters.has(writer.id)) return false
    seenWriters.add(writer.id)
    if (writerOpen(writer, edge, target)) return true
    const ownTargets = targetsOf(writer.id)
    for (const worker of splitWorkers(project, writer)) if (walkNode(worker)) return true
    for (const inputEdge of project?.edges || []) {
      if (inputEdge.to !== writer.id || !currentInputEdge(inputEdge) || inputEdge.role === 'skill' || inputEdge.role === 'feedback') continue
      if (inputEdge.from === selfId || ownTargets.has(inputEdge.from)) continue
      if (walkNode(byId.get(inputEdge.from))) return true
    }
    return false
  }
  const walkNode = (node) => {
    if (!node || node.frozen || node.id === selfId || seenNodes.has(node.id) || ['team', 'lead', 'folder', 'skill'].includes(node.type)) return false
    seenNodes.add(node.id)
    if (nodeOpen(node)) return true
    for (const edge of project?.edges || []) {
      if (edge.to !== node.id || edge.from === selfId) continue
      if (edge.role === 'target') {
        if (edge.from === activeWriterId) continue
        if (walkWriter(byId.get(edge.from), edge, node)) return true
        continue
      }
      if (!currentInputEdge(edge) || edge.role === 'skill' || edge.role === 'feedback') continue
      if (walkNode(byId.get(edge.from))) return true
    }
    return false
  }
  for (const item of run.nodes || []) {
    if (item.id === selfId) continue
    const node = byId.get(item.id)
    if (!node || node.frozen || ['team', 'lead', 'folder', 'skill'].includes(node.type)) continue
    if (walkNode(node)) return true
  }
  return false
}

export function dependenciesReady(project, run, nodeId, skillChecksums) {
  const targeted = new Set(project.edges.filter((edge) => edge.role === 'target').map((edge) => edge.to))
  return !waitingOn(project, run, nodeId, targeted, skillChecksums)
}

export function targetWriteReady(project, agentId, targetId, skillChecksums = {}, pendingTargetIds = [], autoRetry = null, now = Date.now()) {
  const target = project.nodes.find((node) => node.id === targetId)
  if (!target || target.frozen || target.paused || target.status === 'generating') return false
  if (isMediaNode(target, project) && target.status === 'error' && (!retryPending(target, autoRetry) || !retryDue(target, now))) return false
  const targeted = new Set((project.edges || []).filter((edge) => edge.role === 'target').map((edge) => edge.to))
  const targetPlan = executionPlan(project, targetId)
  const writerPlan = executionPlan(project, agentId, { targetSources: false, targetId })
  return [[targetPlan, targetId], [writerPlan, agentId]].every(([plan, self]) =>
    !plan.nodes?.some((node) => node.id !== self && pendingTargetIds.includes(node.id))
    && !waitingOn(project, plan, self, targeted, skillChecksums, agentId))
}

export function leadSettleText(lines, busy, failed, workflow = null) {
  const head = `子智能体返回：\n${lines.join('\n')}`
  const stage = busy ? '这一阶段还有节点在写。'
    : failed ? '这一阶段有节点失败，失败结果留在画布上，可以重试。' : '这一阶段的节点已经写完。'
  if (workflow?.enabled !== true) return `${head}\n${stage}`
  const status = workflow.status
  const next = status === 'awaiting-acceptance'
    ? '工作流正在等待验收，尚未完成。使用 workflow_status 核对评审证据，再按用户授权绑定并执行验收。'
    : status === 'complete'
      ? '工作流状态为 complete。使用 workflow_status 核对会话与验收证据，然后汇报结果。'
      : status === 'exhausted'
        ? '工作流已达到最大轮次，停止自动迭代。使用 workflow_status 查看未解决问题，报告阻塞并等待用户决策。'
        : status === 'paused'
          ? '工作流已暂停。使用 workflow_status 查看当前证据；需要继续时按用户授权恢复，仍受全局运行控制约束。'
          : status === 'running' || status === 'revising'
            ? '工作流已启用。使用 workflow_status 核对当前轮次、会话和诊断；后续调度以工作流状态和全局运行控制为准。'
            : '工作流尚未运行。使用 workflow_status 核对配置和状态，再决定后续动作。'
  return `${head}\n${stage}\n${next}`
}

export function clampRetry(value) {
  return retryLimit(value)
}

export function attemptsStillOpen(attempts, autoRetry) {
  return retryAllowed(attempts, autoRetry)
}

function semanticFailure(target) {
  if (retryBlocked(target) || target?.review === 'needs-review') return true
  const error = String(target?.error || '')
  if (/\b(?:checks-not-completed|review-evidence-required|no-workspace-changes|workspace-write-failed)\b/.test(error)) return true
  return /:\s*exit\s+\d+\b/.test(error)
}

export function shouldReport(target, agent, busy, autoRetry = null, workflow = null, hasPending = false) {
  if (!target) return false
  if (target.status === 'error' && attemptsStillOpen(target.attempts, autoRetry)) {
    const transient = !semanticFailure(target) && classifyNodeError(target.error, target).tier === 'transient'
    if (transient || !feedbackAllowed(workflow)) return false
  }
  const mode = agent?.report === 'always' || agent?.report === 'never' ? agent.report : (target.report === 'always' || target.report === 'never' ? target.report : 'auto')
  if (mode === 'never') return false
  if (mode === 'always') return true
  if (target.status === 'error' || target.review === 'needs-review') return true
  if (hasPending && (!workflow?.enabled || ['running', 'revising'].includes(workflow.status))) return false
  return !busy
}

export function siblingTargetGenerating(project, node) {
  if (!node || node.status !== 'error' || semanticFailure(node)) return false
  if (classifyNodeError(node.error, node).tier !== 'transient') return false
  const writer = writerAgent(project, node.id)
  if (!writer) return false
  const targetIds = new Set()
  for (const edge of project?.edges || []) if (edge.role === 'target' && edge.from === writer.id) targetIds.add(edge.to)
  if (!targetIds.has(node.id)) return false
  return (project?.nodes || []).some((item) => item.id !== node.id && targetIds.has(item.id) && !item.frozen && item.status === 'generating')
}

export function prepareRetry(project, nodeId) {
  const node = (project?.nodes || []).find((item) => item.id === nodeId)
  if (!node || ['lead', 'skill', 'folder', 'team'].includes(node.type)) return ''
  const agent = node.type === 'agent' ? node : writerAgent(project, node.id)
  const subject = agent || node
  subject.status = 'idle'
  subject.error = ''
  subject.attempts = 0
  subject.resumeAt = ''
  subject.paused = false
  subject.inputHash = ''
  if (agent && agent.id !== node.id) {
    node.status = 'idle'
    node.error = ''
    node.attempts = 0
    node.resumeAt = ''
  }
  if (agent) {
    for (const edge of project.edges || []) {
      if (edge.role !== 'target' || edge.from !== agent.id) continue
      if (node.type !== 'agent' && edge.to !== node.id) continue
      edge.loopCount = 0
      edge.verdict = ''
      edge.readHash = ''
      edge.targetHash = ''
      edge.selfStamp = ''
      edge.sourceStamp = ''
    }
  }
  return subject.id
}

function teamInputsReady(project, peer, teamId) {
  const byId = new Map((project?.nodes || []).map((node) => [node.id, node]))
  const targeted = new Set((project?.edges || []).filter((edge) => edge.role === 'target').map((edge) => edge.to))
  const inputs = (project?.edges || []).filter((edge) => edge.to === peer.id && currentInputEdge(edge) && edge.role !== 'skill' && edge.from !== teamId)
  for (const edge of inputs) {
    const node = byId.get(edge.from)
    if (!node) return false
    if (['team', 'lead', 'folder', 'skill'].includes(node.type)) continue
    if (node.frozen) continue
    if (node.status === 'generating' || node.status === 'error') return false
    if (node.status === 'done') continue
    const definition = resolveNodeType(node.type, project)
    const staticInput = definition?.executable === false && !targeted.has(node.id) && (hasOutputValue(node.body) || hasOutputValue(node.prompt) || hasOutputValue(node.output) || hasOutputValue(node.data))
    if (!staticInput) return false
  }
  const plan = executionPlan(project, peer.id)
  if (!plan.ok) return false
  return !upstreamOpen(project, plan, peer.id, targeted, {}, '')
}

export function teamPostDecision(channel, speaker, text, status) {
  if (status === 'done') return { ok: true, stopped: true, message: '节点已经写完，不要再发团队消息' }
  const mine = (Array.isArray(channel) ? channel : []).filter((item) => item?.from === speaker)
  if (mine.some((item) => item.text === text)) return { ok: true, duplicate: true, message: '这句话已经发过，不要再发' }
  return null
}

export function ifUndeliveredScheduleNodeIds(project, teamId, speakerNodeId) {
  const nodes = project?.nodes || []
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const speaker = byId.get(speakerNodeId)
  if (speaker?.status === 'done') return []
  const leadSession = String(project?.executionSessionId || '').trim()
  const seen = new Set()
  const ids = []
  for (const peer of nodes) {
    if (peer?.type !== 'agent' || peer.id === speakerNodeId || seen.has(peer.id)) continue
    if (!teamsFor(project, peer.id).some((item) => item.id === teamId)) continue
    seen.add(peer.id)
    if (peer.status !== 'idle') continue
    const sessionId = String(peer.liveSessionId || '').trim()
    const live = sessionId && sessionId !== leadSession ? sessionId : ''
    const boundToLead = Boolean(leadSession) && sessionId === leadSession
    if (!live && !boundToLead) continue
    if (teamInputsReady(project, peer, teamId)) ids.push(peer.id)
  }
  return ids
}

export function teamDeliveryPlan(project, teamId, speakerNodeId, text) {
  const nodes = project?.nodes || []
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const speaker = byId.get(speakerNodeId)
  const team = byId.get(teamId)
  const decision = teamPostDecision(team?.channel, speaker?.title || '子智能体', String(text || '').trim(), speaker?.status)
  if (decision?.stopped || decision?.duplicate) {
    return { stopped: decision.stopped === true, duplicate: decision.duplicate === true, deliver: [], scheduleNodeIds: [], ifUndeliveredScheduleNodeIds: [] }
  }
  const leadSession = String(project?.executionSessionId || '').trim()
  const seen = new Set()
  const deliver = []
  const scheduleNodeIds = []
  for (const peer of nodes) {
    if (peer?.type !== 'agent' || peer.id === speakerNodeId || seen.has(peer.id)) continue
    if (!teamsFor(project, peer.id).some((item) => item.id === teamId)) continue
    seen.add(peer.id)
    if (peer.status === 'done') continue
    const sessionId = String(peer.liveSessionId || '').trim()
    const live = sessionId && sessionId !== leadSession ? sessionId : ''
    if ((peer.status === 'generating' || peer.status === 'idle') && live) {
      deliver.push({ nodeId: peer.id, sessionId: live })
      continue
    }
    if (peer.status !== 'idle') continue
    if (teamInputsReady(project, peer, teamId)) scheduleNodeIds.push(peer.id)
  }
  return {
    stopped: false,
    duplicate: false,
    deliver,
    scheduleNodeIds,
    ifUndeliveredScheduleNodeIds: ifUndeliveredScheduleNodeIds(project, teamId, speakerNodeId),
  }
}

function resetForRound(node) {
  node.status = 'idle'
  node.error = ''
  node.attempts = 0
  node.resumeAt = ''
  node.paused = false
  node.inputHash = ''
  node.liveSessionId = ''
}

export function advanceDevRound(project) {
  const nodes = project?.nodes || []
  const titled = (title, type) => nodes.find((node) => node.title === title && node.type === type)
  const record = nodes.find((node) => node.type === 'record' && node.status === 'done' && String(node.body || '').trim())
  const reviews = ['评审甲结论', '评审乙结论', '评审丙结论'].map((title) => titled(title, 'record'))
  if (!record || reviews.some((node) => !node || node.status !== 'done' || !String(node.body || '').trim())) return false
  const verdicts = reviews.map((node) => String(node.body).trim().split('\n')[0].trim().toLowerCase())
  if (verdicts.every((line) => line === 'pass' || line.startsWith('pass '))) return false
  const devs = ['规格', '实现', '测试', '提交'].map((title) => titled(title, 'agent'))
  const reviewers = ['评审甲', '评审乙', '评审丙'].map((title) => titled(title, 'agent'))
  if ([...devs, ...reviewers].some((node) => !node || node.status === 'generating')) return false
  const note = reviews.map((node) => `${node.title}：\n${String(node.body).trim()}`).join('\n\n')
  const marker = '上一轮评审（必须处理）：'
  for (const agent of devs) {
    const base = String(agent.body || '').split(`\n\n${marker}`)[0].trim()
    agent.body = `${base}\n\n${marker}\n${note}`.slice(0, 8000)
  }
  const targets = new Set()
  for (const agent of [...devs, ...reviewers]) {
    resetForRound(agent)
    for (const edge of project.edges || []) {
      if (edge.role !== 'target' || edge.from !== agent.id) continue
      targets.add(edge.to)
      edge.loopCount = 0
      edge.verdict = ''
      edge.readHash = ''
      edge.targetHash = ''
      edge.selfStamp = ''
      edge.sourceStamp = ''
    }
  }
  for (const node of nodes) {
    if (!targets.has(node.id) || node.id === record.id) continue
    node.body = ''
    node.prompt = ''
    resetForRound(node)
  }
  return true
}

function isMediaNode(node, project) {
  return Boolean(node && resolveNodeType(node.type, project)?.group === 'media')
}

function hasMediaArtifact(node) {
  return Boolean(node?.media?.id || node?.media?.remoteUrl || node?.images?.length)
}

function promptOnlyMedia(node, project) {
  return Boolean(isMediaNode(node, project) && String(node.prompt || '').trim() && !hasMediaArtifact(node))
}

function terminalStamp(edge) {
  const verdict = edge?.verdict || ''
  return (verdict === 'pass' || verdict === 'unchanged' || verdict === 'limit') && Boolean(edge.sourceStamp)
}

function terminalPictureEdge(project, edge) {
  if (!terminalStamp(edge)) return false
  const writer = (project?.nodes || []).find((node) => node.id === edge.from)
  if (!writer || writer.status === 'generating') return false
  const target = (project?.nodes || []).find((node) => node.id === edge.to)
  return promptOnlyMedia(target, project)
}

export function settledMediaWrite(project, node, skillChecksums = {}) {
  if (!isMediaNode(node, project) || !String(node.prompt || '').trim()) return false
  const edges = (project?.edges || []).filter((edge) => edge.role === 'target' && edge.to === node.id)
  if (!edges.length) return false
  const byId = new Map((project?.nodes || []).map((item) => [item.id, item]))
  const settled = (edge) => {
    const writer = byId.get(edge.from)
    if (!writer) return false
    const verdict = edge?.verdict || ''
    if (verdict !== 'pass' && verdict !== 'unchanged' && verdict !== 'limit') return false
    if (!edge.sourceStamp) return false
    return edge.readHash === nodeInputHash(project, writer, skillChecksums).hash
  }
  if (edges.some((edge) => byId.get(edge.from)?.status === 'generating')) return false
  const live = edges.filter((edge) => {
    const writer = byId.get(edge.from)
    return writer && !writer.frozen && !writer.paused && writer.status !== 'error'
  })
  if (!live.length) return edges.some(settled)
  return live.every(settled)
}

export function terminalLiveMediaWrite(project, node) {
  if (!promptOnlyMedia(node, project)) return false
  const edges = (project?.edges || []).filter((edge) => edge.role === 'target' && edge.to === node.id)
  if (!edges.length) return false
  const byId = new Map((project?.nodes || []).map((item) => [item.id, item]))
  if (edges.some((edge) => byId.get(edge.from)?.status === 'generating')) return false
  const live = edges.filter((edge) => {
    const writer = byId.get(edge.from)
    return writer && !writer.frozen && !writer.paused && writer.status !== 'error'
  })
  if (!live.length) return false
  return live.every(terminalStamp)
}

function mediaAwaitingOutput(project, node, skillChecksums) {
  if (!isMediaNode(node, project) || hasMediaArtifact(node)) return false
  const edges = (project?.edges || []).filter((edge) => edge.role === 'target' && edge.to === node.id)
  if (!edges.length) return false
  const byId = new Map((project?.nodes || []).map((item) => [item.id, item]))
  if (edges.some((edge) => byId.get(edge.from)?.status === 'generating')) return true
  if (node.status === 'error' && (node.attempts || 0) > 0) return false
  return settledMediaWrite(project, node, skillChecksums) || terminalLiveMediaWrite(project, node)
}

export function runFailureClosed(node, autoRetry) {
  if (!node || node.status !== 'error') return false
  if (retryBlocked(node)) return true
  return !attemptsStillOpen(node.attempts, autoRetry)
}

function whenRefsOpen(project, node, targeted, skillChecksums = {}, expr = node?.when) {
  const refs = conditionRefs(expr)
  if (!refs.length) return false
  return upstreamOpen(project, { ok: true, nodes: refs.map((id) => ({ id })) }, node.id, targeted, skillChecksums)
}

export function untilSatisfied(project, node, skillChecksums = {}) {
  if (!node?.until) return false
  const evaluated = evaluateCondition(node.until, project)
  if (!evaluated.ok || !evaluated.matched) return false
  if (UNTIL_STACK.has(node.id)) return true
  UNTIL_STACK.add(node.id)
  try {
    const targeted = new Set((project?.edges || []).filter((edge) => edge.role === 'target').map((edge) => edge.to))
    return !whenRefsOpen(project, node, targeted, skillChecksums, node.until)
  } finally {
    UNTIL_STACK.delete(node.id)
  }
}

export function evaluateConditionalSkips(project, skillChecksums = {}) {
  const skipped = []
  const unskipped = []
  let changed = false
  const byId = new Map((project?.nodes || []).map((node) => [node.id, node]))
  const targeted = new Set((project?.edges || []).filter((edge) => edge.role === 'target').map((edge) => edge.to))
  for (let pass = 0; pass < 24; pass += 1) {
    let passChanged = false
    for (const node of project?.nodes || []) {
      if (!node?.when || node.frozen || node.paused || node.status === 'generating') continue
      const definition = resolveNodeType(node.type, project)
      if (node.type !== 'agent' && !definition?.executable) continue
      if (whenRefsOpen(project, node, targeted, skillChecksums)) continue
      const evaluated = evaluateCondition(node.when, project)
      if (!evaluated.ok) continue
      if (evaluated.matched) {
        if (node.status === 'skipped') {
          node.status = 'idle'
          node.inputHash = ''
          node.error = ''
          unskipped.push({ id: node.id, when: node.when })
          passChanged = true
          changed = true
        }
        if (node.type === 'agent' && node.status !== 'skipped') {
          for (const edge of project.edges || []) {
            if (edge.role !== 'target' || edge.from !== node.id) continue
            const target = byId.get(edge.to)
            if (target && !target.frozen && target.status === 'skipped') {
              target.status = 'idle'
              target.inputHash = ''
              target.error = ''
              passChanged = true
              changed = true
            }
          }
        }
        continue
      }
      const hash = nodeInputHash(project, node, skillChecksums).hash
      const alreadySkipped = node.status === 'skipped'
      if (alreadySkipped && node.inputHash === hash) continue
      if (!alreadySkipped || node.inputHash !== hash) {
        node.status = 'skipped'
        node.error = ''
        node.inputHash = hash
        if (!alreadySkipped) skipped.push({ id: node.id, when: node.when })
        passChanged = true
        changed = true
      }
      if (node.type === 'agent') {
        for (const edge of project.edges || []) {
          if (edge.role !== 'target' || edge.from !== node.id) continue
          const target = byId.get(edge.to)
          if (!target || target.frozen || target.status === 'generating') continue
          const writers = (project.edges || []).filter((item) => item.role === 'target' && item.to === target.id)
            .map((item) => byId.get(item.from)).filter((writer) => writer && !writer.frozen)
          if (writers.length && writers.every((writer) => writer.status === 'skipped')) {
            const targetHash = nodeInputHash(project, target, skillChecksums).hash
            if (target.status !== 'skipped' || target.inputHash !== targetHash) {
              const targetWasSkipped = target.status === 'skipped'
              target.status = 'skipped'
              target.error = ''
              target.inputHash = targetHash
              if (!targetWasSkipped) skipped.push({ id: target.id, when: target.when || '' })
              passChanged = true
              changed = true
            }
          }
        }
      }
    }
    if (!passChanged) break
  }
  return { changed, skipped, unskipped }
}

export function autoReadyIds(project, skillChecksums = {}, autoRetry = null, now = Date.now()) {
  const ids = []
  const targeted = new Set((project?.edges || []).filter((edge) => edge.role === 'target').map((edge) => edge.to))
  const retryable = (node) => !runFailureClosed(node, autoRetry) && retryDue(node, now)
  const byId = new Map((project?.nodes || []).map((item) => [item.id, item]))

  for (const node of project?.nodes || []) {
    const definition = resolveNodeType(node.type, project)
    if (!definition?.executable || !definition.autoRun || node.type === 'agent') continue
    if (node.frozen || node.paused || node.status === 'generating' || node.status === 'skipped') continue
    if (node.when) {
      if (whenRefsOpen(project, node, targeted, skillChecksums)) continue
      const evaluated = evaluateCondition(node.when, project)
      if (!evaluated.ok || !evaluated.matched) continue
    }
    if (node.until && (node.status === 'done' || (node.runs?.length || 0) > 0) && untilSatisfied(project, node, skillChecksums)) continue

    if (targeted.has(node.id) && !settledMediaWrite(project, node, skillChecksums) && !terminalLiveMediaWrite(project, node)) continue
    if (node.status === 'error' && !retryable(node)) continue
    const run = reviewRun(project, node.id, skillChecksums)
    if (!run.ok) continue
    const self = run.nodes.find((item) => item.id === node.id)
    if (!self || self.action !== 'stale') continue
    if (waitingOn(project, run, node.id, targeted, skillChecksums)) continue
    ids.push(node.id)
  }
  const agents = []
  for (const node of project?.nodes || []) {
    if (node.type !== 'agent' || node.frozen || node.paused || node.status === 'generating' || node.status === 'skipped') continue
    if (node.when) {
      if (whenRefsOpen(project, node, targeted, skillChecksums)) continue
      const evaluated = evaluateCondition(node.when, project)
      if (!evaluated.ok || !evaluated.matched) continue
    }
    if (node.until && (node.status === 'done' || (node.runs?.length || 0) > 0) && untilSatisfied(project, node, skillChecksums)) continue
    if (node.status === 'error' && !retryable(node)) continue
    if (project.workflow?.enabled && project.workflow.mode === 'loop' && node.status === 'done'
      && node.inputHash === nodeInputHash(project, node, skillChecksums).hash
      && project.edges.filter((edge) => edge.role === 'target' && edge.from === node.id).every((edge) => finishedOutput(byId.get(edge.to), project))) continue
    const edges = openTargetEdges(project, node, skillChecksums, autoRetry)
    if (!edges.length) continue
    if (!edges.some((edge) => targetWriteReady(project, node.id, edge.to, skillChecksums, edges.map((item) => item.to), autoRetry, now))) continue
    agents.push({ id: node.id, priority: edges[0].priority || 0 })
  }
  agents.sort((a, b) => b.priority - a.priority)
  return [...agents.map((item) => item.id), ...ids]
}
