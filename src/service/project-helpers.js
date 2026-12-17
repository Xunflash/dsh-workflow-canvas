import { existsSync } from 'node:fs'
import path from 'node:path'
import { autoReadyIds } from '../../logic.js'
import { resolveWorkspacePath } from '../runtime/worker-tools.js'
import { cwdFromAgent } from '../../workspace.js'

export function orchestrationFile(cwd, file, ext = '.json') {
  const exts = Array.isArray(ext) ? ext : [ext]
  if (!cwd || typeof file !== 'string' || file.includes('\0') || !exts.some((suffix) => file.endsWith(suffix))) return ''
  const root = path.resolve(cwd)
  const resolved = path.resolve(root, file)
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) return ''
  return resolveWorkspacePath(root, path.relative(root, resolved))
}

export function sessionCwd(app, sessionId, seen = new Set()) {
  try {
    if (typeof sessionId !== 'string' || !sessionId || seen.has(sessionId)) return ''
    seen.add(sessionId)
    const registry = app?.agents?.get ? app.agents : app?.get?.('agents')
    const agent = registry?.get?.(sessionId)
    const session = agent?.session || app?.get?.('sessions')?.get?.(sessionId)
    if (!session) return ''
    const workingDirectory = typeof app?.get === 'function' ? app.get('workingDirectory') : undefined
    const parent = session.header?.parentSession
    if (parent) return sessionCwd(app, parent, seen)
    return cwdFromAgent({ session }, workingDirectory)
  } catch {
    return ''
  }
}

export function upstreamLinks(incoming) {
  const list = Array.isArray(incoming?.upstream) ? incoming.upstream : []
  return list.map((item) => {
    if (typeof item === 'string') return { id: item, role: '' }
    if (!item || typeof item !== 'object') return null
    const id = typeof item.id === 'string' ? item.id : ''
    return id ? { id, role: typeof item.role === 'string' ? item.role : '', type: item.type, priority: item.priority, loopLimit: item.loopLimit } : null
  }).filter(Boolean)
}

export function summarizeEdge(edge) {
  return { id: edge.id, from: edge.from, to: edge.to, role: edge.role, scope: edge.scope, ...(edge.type ? { type: edge.type } : {}) }
}

export function canvasPausedFlag(data) {
  return data?.paused === true || data?.settings?.paused === true
}

export function effectivePaused(data, project) {
  if (typeof project?.paused === 'boolean') return project.paused
  return canvasPausedFlag(data)
}

export function sessionOwnsProject(project, sessionId) {
  const owner = typeof project?.executionSessionId === 'string' ? project.executionSessionId : ''
  if (!sessionId) return !owner
  return owner === sessionId
}

export function canControlProject(project, sessionId) {
  const owner = typeof project?.executionSessionId === 'string' ? project.executionSessionId : ''
  if (owner && owner !== (sessionId || '')) return false
  return true
}

export function initialProjectPaused(data, sessionId, ignoreId = '') {
  if (!canvasPausedFlag(data)) return false
  const projects = Object.values(data?.projects || {}).filter((project) => project?.id !== ignoreId)
  const foreign = projects.some((project) => {
    const owner = project?.executionSessionId || ''
    return owner && owner !== (sessionId || '')
  })
  const own = projects.some((project) => sessionOwnsProject(project, sessionId))
  if (foreign && !own) return false
  return undefined
}

export function pointedProject(data, sessionId) {
  const projects = data?.projects || {}
  const selected = sessionId && data?.activeProjectBySession?.[sessionId]
  if (selected && projects[selected]) return projects[selected]
  if (sessionId) {
    const owned = Object.values(projects).find((project) => project?.executionSessionId === sessionId)
    if (owned) return owned
  }
  const active = projects[data?.activeProjectId]
  if (!active) return null
  const owner = active.executionSessionId || ''
  if (sessionId && owner && owner !== sessionId) return null
  if (!sessionId && owner) return null
  return active
}

function idleShell(node) {
  return Boolean(node) && ['idle', ''].includes(node.status || 'idle') && !node.error && !node.frozen && node.paused !== true
}

export function explicitProjectId(projectId) {
  return typeof projectId === 'string' && projectId.trim() ? projectId.trim() : ''
}

export function isPristineBlankProject(project, sessionId) {
  if (!project || !['未命名剧场', 'Untitled theater', ''].includes(String(project.title || '').trim())) return false
  if (project.workflow?.enabled || project.scaffoldPaused === true) return false
  if ((project.nodeTypes || []).length || (project.edgeTypes || []).length || (project.agentRoles || []).length) return false
  const nodes = project.nodes || []
  const edges = project.edges || []
  const leads = nodes.filter((node) => node.type === 'lead')
  if (leads.length > 1) return false
  if (leads.some((node) => !idleShell(node) || String(node.body || '').trim() || String(node.prompt || '').trim())) return false
  if (nodes.some((node) => node.type !== 'lead' && node.type !== 'skill')) return false
  if (nodes.some((node) => node.type === 'skill' && !idleShell(node))) return false
  const leadIds = new Set(leads.map((node) => node.id))
  for (const edge of edges) {
    if (edge.role !== 'skill') return false
    const from = nodes.find((node) => node.id === edge.from)
    if (!from || from.type !== 'skill' || !leadIds.has(edge.to)) return false
  }
  const emptyShell = nodes.length === 0 && edges.length === 0
  if (!emptyShell && ((project.events || []).length || (project.diagnostics || []).length)) return false
  const owner = project.executionSessionId || ''
  if (owner && owner !== (sessionId || '') && !emptyShell) return false
  if (!sessionId && owner && !emptyShell) return false
  return true
}

export function hasGitRepository(cwd) {
  if (typeof cwd !== 'string' || !cwd) return false
  let current = path.resolve(cwd)
  const root = path.parse(current).root
  while (current) {
    try {
      if (existsSync(path.join(current, '.git'))) return true
    } catch {}
    if (current === root) return false
    const parent = path.dirname(current)
    if (parent === current) return false
    current = parent
  }
  return false
}

export function workflowRoundPending(project, autoRetry) {
  const workflow = project?.workflow
  if (!workflow?.enabled || !['running', 'revising'].includes(workflow.status)) return false
  if ((project.nodes || []).some((node) => node.status !== 'skipped' && node.status === 'generating')) return true
  return autoReadyIds(project, {}, autoRetry).length > 0
}

export function formatNode(node) {
  const title = node.title.trim() || node.type
  return [
    `【${node.type}·${title}】`,
    node.prompt ? `提示词：\n${node.prompt}` : '',
    node.body ? `正文：\n${node.body}` : '',
    `模型：${node.model || '默认'}；思考强度：${node.thinking || '默认'}；状态：${node.status}`,
    node.media?.remoteUrl ? `媒体：${node.media.remoteUrl}` : node.media?.id ? `媒体：本地${node.media.kind}` : '',
    node.type === 'team' ? `团队频道：${(node.channel || []).length} 条消息。${node.body || ''}` : '',
    node.collaboration?.skillNames?.length ? `Skills：${node.collaboration.skillNames.join(', ')}。${node.collaboration.skillNote || ''}` : '',
    node.lastRequest?.prompt ? `上次实际发送的提示词：\n${node.lastRequest.prompt}` : '',
  ].filter(Boolean).join('\n')
}
