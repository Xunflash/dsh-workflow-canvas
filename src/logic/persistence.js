import { resolveNodeType } from '../../node-types.js'
import { cleanDiagnostics, cleanEvents, cleanWorkflow } from '../workflow/model.js'
import { cleanSchedulerRetry, nextAttempt, retryDeadline } from '../runtime/retry-policy.js'
import { blankNode, cleanBlockingAlert, cleanSkillAssignments, cleanSkillFiles, mergeNodeData } from './normalize.js'
import { cleanResumeAt } from './shared.js'

const SERVER_GENERATION_FIELDS = ['status', 'error', 'media', 'output', 'poster', 'images', 'lastRequest', 'cards', 'inputHash', 'attempts', 'resumeAt', 'slots', 'subscribe', 'review', 'channel', 'runs', 'liveSessionId']

export function keepServerGeneration(stored, incoming) {
  const previous = new Map((stored?.nodes || []).map((node) => [node.id, node]))
  for (const node of incoming?.nodes || []) {
    const old = previous.get(node.id)
    if (!old) {
      const fresh = blankNode(node.type, 80, 80, incoming)
      const declared = resolveNodeType(fresh.type, incoming)?.defaults || {}
      for (const key of SERVER_GENERATION_FIELDS) {
        if (['cards', 'subscribe', 'tuned'].includes(key)) continue
        if (key === 'status') node.status = 'idle'
        else if (key === 'error') node.error = ''
        else if (key === 'media') node.media = null
        else if (key === 'attempts') node.attempts = 0
        else if (key === 'resumeAt') node.resumeAt = ''
        else node[key] = fresh[key]
      }
      if (!String(node.title ?? '').trim() && String(declared.title ?? '').trim()) node.title = String(declared.title)
      if (!String(node.prompt ?? '').trim() && String(declared.prompt ?? '').trim()) node.prompt = String(declared.prompt)
      if (!String(node.body ?? '').trim() && String(declared.body ?? '').trim()) node.body = String(declared.body)
      if (declared.data != null) node.data = mergeNodeData(declared.data, node.data)
      continue
    }
    for (const key of SERVER_GENERATION_FIELDS) node[key] = key === 'resumeAt' ? cleanResumeAt(old[key]) : old[key]
    if (!String(node.body || '').trim() && String(old.body || '').trim()) node.body = old.body
  }
  return incoming
}

export function mergeClientSave(stored, incoming, seen) {
  incoming.schedulerRetry = cleanSchedulerRetry(stored?.schedulerRetry)
  const blockingAlert = cleanBlockingAlert(stored?.blockingAlert)
  if (blockingAlert) incoming.blockingAlert = blockingAlert
  else delete incoming.blockingAlert
  incoming.leadSkillsInitialized = stored?.leadSkillsInitialized === true
  incoming.executionSessionId = stored?.executionSessionId || ''
  incoming.workflow = cleanWorkflow(stored?.workflow)
  incoming.templateDraft = stored?.templateDraft === true
  incoming.scaffoldPaused = stored?.scaffoldPaused === true
  incoming.autoRun = stored?.autoRun === true
  if (typeof stored?.paused === 'boolean') incoming.paused = stored.paused
  else delete incoming.paused
  for (const key of ['workflowBinding', 'capabilityState']) {
    if (stored?.[key]) incoming[key] = structuredClone(stored[key])
    else delete incoming[key]
  }
  if (stored?.evolution) incoming.evolution = structuredClone(stored.evolution)
  else delete incoming.evolution
  for (const key of ['nodeTypes', 'edgeTypes', 'agentRoles']) {
    if (Array.isArray(stored?.[key])) incoming[key] = structuredClone(stored[key])
    else delete incoming[key]
  }
  if (stored && Object.hasOwn(stored, 'skillAssignments')) incoming.skillAssignments = cleanSkillAssignments(stored.skillAssignments)
  else delete incoming.skillAssignments
  if (stored && Object.hasOwn(stored, 'skillFiles')) incoming.skillFiles = cleanSkillFiles(stored.skillFiles)
  else delete incoming.skillFiles
  incoming.events = cleanEvents(stored?.events)
  incoming.diagnostics = cleanDiagnostics(stored?.diagnostics)
  keepServerGeneration(stored, incoming)
  const previousEdges = new Map((stored?.edges || []).map((edge) => [edge.id, edge]))
  for (const edge of incoming?.edges || []) {
    const old = previousEdges.get(edge.id)
    const same = old?.role === 'target' && edge.role === old.role && edge.from === old.from && edge.to === old.to
    for (const key of ['readHash', 'targetHash', 'selfStamp', 'sourceStamp', 'loopCount', 'verdict']) {
      edge[key] = same ? old[key] : key === 'loopCount' ? 0 : ''
    }
  }
  const seenNodes = Array.isArray(seen?.nodeIds) ? new Set(seen.nodeIds) : null
  const seenEdges = Array.isArray(seen?.edgeIds) ? new Set(seen.edgeIds) : null
  const nodeIds = new Set((incoming.nodes || []).map((node) => node.id))
  for (const node of stored?.nodes || []) {
    if (nodeIds.has(node.id)) continue
    if (seenNodes?.has(node.id)) continue
    incoming.nodes.push(node)
    nodeIds.add(node.id)
  }
  const edgeIds = new Set((incoming.edges || []).map((edge) => edge.id))
  for (const edge of stored?.edges || []) {
    if (edgeIds.has(edge.id)) continue
    if (seenEdges?.has(edge.id)) continue
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) continue
    incoming.edges.push(edge)
    edgeIds.add(edge.id)
  }
  return incoming
}

export function recoverStaleGenerations(data, now = Date.now(), active = () => false) {
  let changed = false
  for (const project of Object.values(data?.projects || {})) {
    for (const node of project.nodes || []) {
      if (node.status !== 'generating' || active(project, node)) continue
      const started = Number(node.lastRequest?.at) || 0
      if (!started) {
        node.lastRequest = { ...(node.lastRequest || {}), at: now }
        changed = true
        continue
      }
      const limit = node.type === 'agent' ? 20 * 60 * 1000 : 4 * 60 * 1000
      if (now - started < limit) continue
      node.status = 'error'
      node.error = '生成超时，网关没有返回结果'
      node.attempts = nextAttempt(node.attempts)
      node.resumeAt = retryDeadline(node.attempts, now)
      changed = true
    }
  }
  return changed
}
