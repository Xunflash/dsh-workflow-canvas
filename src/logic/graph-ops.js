import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { TEXT_TYPES, resolveNodeType } from '../../node-types.js'
import { compileAgentContext } from '../runtime/context.js'
import { currentInputEdge, feedbackAllowed } from '../workflow/round-feedback.js'
import { SKILL_TRACE_SOURCES, blankNode, cleanSkillTrace, mainAgentNode, normalizeEdge, normalizeProject, reaches } from './normalize.js'
import { collectUpstream, skillNamesOn, writerAgent } from './query.js'
import { EDGE_ROLES, asText } from './shared.js'

const LEAD_SKILLS = [
  { title: 'theater-canvas', body: '画布基础用法。主智能体按它创建节点和连线。' },
]

export function ensureLeadSkills(project) {
  if (!project?.nodes) return project
  if (project.leadSkillsInitialized) return project
  const lead = project.nodes.find((node) => node.type === 'lead')
  if (!lead) return project
  let current = project
  LEAD_SKILLS.forEach((spec, index) => {
    let skill = current.nodes.find((node) => node.type === 'skill' && node.title === spec.title)
    if (!skill) {
      skill = blankNode('skill', Math.max(24, lead.x - 360), lead.y + index * 192)
      skill.title = spec.title
      skill.body = spec.body
      current.nodes.push(skill)
    } else if (!skill.body.trim() || skill.body === '剧场画布的用法。主智能体按它创建节点和连线。') {
      skill.body = spec.body
    }
    const linked = (current.edges || []).some((edge) => edge.from === skill.id && edge.to === lead.id && edge.role === 'skill')
    if (!linked) {
      const next = connectNodes(current, skill.id, lead.id, 'skill')
      if (next.ok) {
        const added = next.project.edges.at(-1)
        if (added && added.from === skill.id && added.to === lead.id && added.role === 'skill') added.autoSkill = true
        current = next.project
      }
    }
  })
  current.leadSkillsInitialized = true
  return current
}

export function withMainAgent(project) {
  if (!(project.nodes || []).some((node) => node.type === 'lead')) project.nodes.push(mainAgentNode())
  return ensureLeadSkills(project)
}

export const THEATER_TOOL_ALLOW = ['theater_canvas', 'read', 'read_image', 'glob']

export const CANVAS_WORKER_TOOLS = ['edit_node', 'team_post', 'read_file', 'write_file', 'run_check', 'run_skill_script', 'git_read']

export const CANVAS_TEAM_TOOLS = ['send_message', 'list_agents', 'spawn_teammate', 'interrupt_agent', 'team_task_create', 'team_task_get', 'team_task_list', 'team_task_update', 'team_post']

export function theaterToolDenial(preset, name, args, cwd, isLead = false) {
  if (preset !== 'theater') return undefined
  if (isLead) {
    if (!['read', 'read_image', 'glob', 'grep'].includes(name) || !cwd) return undefined
    const target = name === 'glob' || name === 'grep' ? args?.path : (args?.file_path || args?.path)
    if (!target) return undefined
    const root = path.resolve(cwd)
    const file = path.resolve(root, String(target))
    if (file !== root && !file.startsWith(`${root}${path.sep}`)) return '读取当前工作区里的文件。'
    const store = path.join(root, '.ai-theater')
    if (file === store || file.startsWith(`${store}${path.sep}`)) return '画布用 theater_canvas 的 get_project 查看，不要读取画布存储文件。'
    return undefined
  }
  if (name === 'wait_agent') return '不要 wait_agent。写完就 team_post 一句，再用 edit_node 写入，然后结束。画布会继续，不要在这里空等。'
  if (name !== 'team_post' && CANVAS_TEAM_TOOLS.includes(name)) return '不要调用团队编排工具。只用 team_post。'
  if (CANVAS_WORKER_TOOLS.includes(name)) return undefined
  if (!THEATER_TOOL_ALLOW.includes(name)) return '用 theater_canvas，并用 read、read_image、glob 读取当前工作区里的文件。'
  if (name === 'theater_canvas' || !cwd) return undefined
  const target = name === 'glob' ? args?.path : (args?.file_path || args?.path)
  if (!target) return undefined
  const root = path.resolve(cwd)
  const file = path.resolve(root, String(target))
  if (file !== root && !file.startsWith(`${root}${path.sep}`)) return '读取当前工作区里的文件。'
  const store = path.join(root, '.ai-theater')
  if (file === store || file.startsWith(`${store}${path.sep}`)) return '画布用 theater_canvas 的 get_project 查看，不要读取画布存储文件。'
  return undefined
}

export function connectNodes(project, from, to, role, options = {}, workflow = project.workflow) {
  const declared = options.type ? project.edgeTypes?.find((item) => item.id === options.type) : null
  if (options.type && (!declared || role && role !== declared.role)) return { ok: false, error: 'edge-type-mismatch' }
  role = declared?.role || role
  if (role === 'feedback' && !feedbackAllowed(workflow)) return { ok: false, error: 'feedback-requires-graph-loop' }
  const next = normalizeProject(project, undefined, { contextEdges: false })
  if (!next.nodes.some((node) => node.id === from) || !next.nodes.some((node) => node.id === to)) {
    return { ok: false, error: 'no-node' }
  }
  if (from === to || (currentInputEdge({ role }) && reaches(next.edges.filter(currentInputEdge), to, from))) return { ok: false, error: 'cycle' }
  const fromNode = next.nodes.find((node) => node.id === from)
  const toNode = next.nodes.find((node) => node.id === to)
  if (toNode?.type === 'lead' && fromNode?.type !== 'skill') return { ok: false, error: 'lead-skill' }
  if (fromNode?.type === 'lead' && role !== 'skill' && next.edges.some((edge) => edge.from === from && edge.to !== to && edge.role !== 'skill')) {
    return { ok: false, error: 'lead-line' }
  }
  const existing = next.edges.find((edge) => edge.from === from && edge.to === to && (edge.role === 'feedback') === (role === 'feedback'))
  if (existing) {
    if (EDGE_ROLES.includes(role)) {
      next.edges = next.edges.map((edge) => edge.id === existing.id ? normalizeEdge({ ...edge, role, type: options.type || (edge.role === role ? edge.type : ''), priority: options.priority ?? edge.priority, loopLimit: options.loopLimit ?? edge.loopLimit }, fromNode) : edge)
    }
    return { ok: true, project: next }
  }
  next.edges.push(normalizeEdge({ id: randomUUID(), from, to, role, type: options.type, priority: options.priority, loopLimit: options.loopLimit }, fromNode))
  next.updatedAt = Date.now()
  return { ok: true, project: next }
}

function changedProductionText(patch, node, key) {
  if (patch?.[key] === undefined) return false
  const proposed = asText(patch[key])
  const current = typeof node?.[key] === 'string' ? node[key] : ''
  if (proposed === current) return false
  if (proposed.trim()) return true
  return Boolean(current.trim())
}

export function leadProductionWrite(project, patch) {
  if (!patch || typeof patch !== 'object' || !patch.id) return false
  const nodes = project?.nodes || []
  const node = nodes.find((item) => item.id === patch.id)
  if (!node) return false
  const agents = new Map(nodes.filter((item) => item.type === 'agent').map((item) => [item.id, item]))
  const owners = (project?.edges || []).filter((edge) => edge?.role === 'target' && edge.to === node.id && agents.has(edge.from))
  if (!owners.length && !['child', 'model'].includes(node.writer?.source)) return false
  return changedProductionText(patch, node, 'body') || changedProductionText(patch, node, 'prompt')
}

export function composePrompt(project, node) {
  const own = resolveNodeType(node.type, project)?.group === 'text' ? (node.body || node.prompt || '') : (node.prompt || '')
  return own.trim()
}

export function upstreamMedia(project, nodeId, kind) {
  return collectUpstream(project, nodeId).filter((node) => node.media && node.media.kind === kind && (node.media.id || node.media.remoteUrl))
}

export function mediaRecord(item) {
  if (!item || typeof item !== 'object') return null
  const media = item.media && typeof item.media === 'object' ? item.media : (item.type ? null : item)
  if (!media) return null
  const id = typeof media.id === 'string' ? media.id : ''
  const remoteUrl = typeof media.remoteUrl === 'string' ? media.remoteUrl : ''
  if (!id && !remoteUrl) return null
  return {
    id,
    remoteUrl,
    mime: typeof media.mime === 'string' ? media.mime : '',
    kind: media.kind === 'video' ? 'video' : media.kind === 'audio' ? 'audio' : 'image',
  }
}

export function planGeneration(project, node) {
  const prompt = composePrompt(project, node).trim()
  const definition = resolveNodeType(node.type, project)
  if (!definition) return { ok: false, error: 'unknown-node-type' }
  if (node.type === 'team' || node.type === 'skill' || node.type === 'folder' || node.type === 'lead' || definition.group === 'config') return { ok: false, error: 'reserved' }
  if (definition.executor === 'skill-script') {
    return {
      ok: true,
      kind: 'skill-script',
      prompt,
      endpoint: `skill-script:${definition.script?.skill || ''}/${definition.script?.name || ''}`,
      params: { script: definition.script || null },
    }
  }
  if (!prompt) return { ok: false, error: 'need-prompt' }
  if (definition.group === 'text') {
    return {
      ok: true,
      kind: 'text',
      prompt,
      provider: node.provider.trim(),
      model: node.model.trim(),
      thinking: node.thinking,
      endpoint: 'llm.stream',
      params: { provider: node.provider.trim(), model: node.model.trim(), thinking: node.thinking },
    }
  }
  return { ok: false, error: 'bad-type' }
}

export function recordSkillTrace(project, node, origins) {
  const allowed = new Set(skillNamesOn(project, node))
  const bags = origins && typeof origins === 'object' && !Array.isArray(origins) ? origins : {}
  const rough = []
  for (const source of SKILL_TRACE_SOURCES) {
    const raw = bags[source]
    if (!Array.isArray(raw)) continue
    for (const name of raw) {
      if (typeof name !== 'string') continue
      const text = name.trim()
      if (!text || !allowed.has(text)) continue
      rough.push({ name: text, source })
    }
  }
  const trace = cleanSkillTrace(rough)
  if (node && typeof node === 'object') node.skillTrace = trace
  return trace
}

function leadOwnsSkill(project, skill) {
  return (project?.edges || []).some((edge) => edge.role === 'skill' && edge.from === skill?.id && (project.nodes || []).some((node) => node.id === edge.to && node.type === 'lead'))
}

function canonicalSkill(project, name, catalog) {
  const matches = (project.nodes || []).filter((node) => node.type === 'skill' && node.title === name)
  let skill = matches.find((node) => !leadOwnsSkill(project, node))
  if (!skill) {
    skill = blankNode('skill', 80, 80)
    skill.title = name
    skill.body = (catalog || []).find((item) => item.name === name)?.description || ''
    project.nodes.push(skill)
  }
  skill.folderId = ''
  for (const extra of matches) {
    if (extra.id === skill.id || leadOwnsSkill(project, extra)) continue
    for (const edge of project.edges) {
      if (edge.role === 'skill' && edge.from === extra.id) edge.from = skill.id
    }
  }
  const pairs = new Set()
  project.edges = project.edges.filter((edge) => {
    const key = `${edge.from}->${edge.to}:${edge.role}`
    if (pairs.has(key)) return false
    pairs.add(key)
    return true
  })
  const referenced = new Set()
  for (const edge of project.edges) {
    referenced.add(edge.from)
    referenced.add(edge.to)
  }
  project.nodes = project.nodes.filter((node) => {
    if (node.type !== 'skill' || node.title !== name || node.id === skill.id || leadOwnsSkill(project, node)) return true
    return referenced.has(node.id)
  })
  return skill
}

export function devTeamMembers(project) {
  const nodes = new Map((project?.nodes || []).map((node) => [node.id, node]))
  const teams = new Set()
  for (const edge of project?.edges || []) {
    const from = nodes.get(edge.from)
    const to = nodes.get(edge.to)
    const team = from?.type === 'team' ? from : to?.type === 'team' ? to : null
    const agent = from?.type === 'agent' ? from : to?.type === 'agent' ? to : null
    if (team && agent && ['developer', 'runner', 'reviewer'].includes(agent.role)) teams.add(team.id)
  }
  const members = new Set()
  for (const edge of project?.edges || []) {
    const from = nodes.get(edge.from)
    const to = nodes.get(edge.to)
    const team = from?.type === 'team' ? from : to?.type === 'team' ? to : null
    const agent = from?.type === 'agent' ? from : to?.type === 'agent' ? to : null
    if (team && agent && teams.has(team.id)) members.add(agent.id)
  }
  return members
}

export function shareSkillNodes(project, agent, names, catalog = []) {
  if (!project || !agent || !['agent', 'lead', 'team'].includes(agent.type) && !resolveNodeType(agent.type, project)?.executable) return project
  const listed = new Set((catalog || []).map((skill) => skill.name))
  const known = [...new Set((names || []).map((name) => String(name).trim()).filter((name) => name && (!listed.size || listed.has(name))))]
  const live = (project.nodes || []).find((node) => node.id === agent.id) || agent
  live.collaboration = { ...(live.collaboration || {}), skillNames: known }
  for (const name of known) {
    const skill = canonicalSkill(project, name, catalog)
    if (!project.edges.some((edge) => edge.from === skill.id && edge.to === live.id)) {
      project.edges.push({
        id: randomUUID(),
        from: skill.id,
        to: live.id,
        fromSide: 'right',
        toSide: 'left',
        role: 'skill',
        scope: 'global',
      })
    }
  }
  live.collaboration.skillNames = skillNamesOn(project, live)
  return project
}

export function compilePacket(project, node, skillBodies = [], target = null) {
  const author = node?.type === 'agent' ? node : writerAgent(project, node?.id) || node
  return compileAgentContext(project, author, skillBodies, target || node).packet
}

export function parseExitCard(text) {
  const match = String(text || '').match(/\{[\s\S]*\}/)
  if (!match) return ''
  try {
    const parsed = JSON.parse(match[0])
    return typeof parsed?.exit === 'string' ? parsed.exit.trim().slice(0, 400) : ''
  } catch {
    return ''
  }
}

function jsonObjectSlices(text) {
  const source = String(text || '')
  const found = []
  for (let start = 0; start < source.length; start += 1) {
    if (source[start] !== '{') continue
    let depth = 0
    let inString = false
    let escaped = false
    for (let end = start; end < source.length; end += 1) {
      const char = source[end]
      if (inString) {
        if (escaped) escaped = false
        else if (char === '\\') escaped = true
        else if (char === '"') inString = false
        continue
      }
      if (char === '"') inString = true
      else if (char === '{') depth += 1
      else if (char === '}') {
        depth -= 1
        if (depth === 0) {
          found.push(source.slice(start, end + 1))
          start = end
          break
        }
      }
    }
  }
  return found
}

function lastJsonObject(text) {
  const slices = jsonObjectSlices(text)
  for (let index = slices.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(slices[index])
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {

    }
  }
  return null
}

export function parseNodeDraft(text, type, project) {
  const parsed = lastJsonObject(text)
  if (!parsed) return null
  const verdict = ['pass', 'unchanged', 'revise'].includes(parsed.verdict) ? parsed.verdict : ''
  if (verdict === 'pass' || verdict === 'unchanged') return { verdict }
  if (resolveNodeType(type, project)?.group === 'text') {
    if (typeof parsed.body !== 'string' || !parsed.body.trim()) return null
    return { body: parsed.body.trim(), verdict: verdict || 'revise' }
  }
  if (typeof parsed.prompt !== 'string' || !parsed.prompt.trim()) return null
  if (typeof parsed.intent !== 'string') return null
  if (!Array.isArray(parsed.subscribe) || parsed.subscribe.some((item) => typeof item !== 'string')) return null
  return {
    prompt: parsed.prompt.trim(),
    intent: parsed.intent.trim(),
    subscribe: [...new Set(parsed.subscribe.map((item) => item.trim()).filter(Boolean))].slice(0, 40),
    identity: typeof parsed.identity === 'string' ? parsed.identity.trim() : '',
    verdict: verdict || 'revise',
  }
}

export function renderProjectContext(project) {
  if (!project) return '剧场画布还没有项目。'
  const lines = [
    '剧场模式上下文：以下是当前画布项目的全部节点。',
    `项目：${project.title || project.id}`,
  ]
  for (const node of project.nodes) {
    const parts = [`[${node.type}] ${node.title || node.id}`]
    if (node.prompt) parts.push(`提示词：\n${node.prompt}`)
    if (node.body) parts.push(`正文：\n${node.body}`)
    if (node.model) parts.push(`模型：${node.model}`)
    if (node.thinking) parts.push(`思考强度：${node.thinking}`)
    if (node.media?.remoteUrl) parts.push(`媒体：${node.media.remoteUrl}`)
    else if (node.media?.id) parts.push(`媒体：本地${node.media.kind}`)
    const team = node.collaboration || {}
    if (team.teamEnabled) parts.push(`团队：已勾选。${team.teamNote || ''}`)
    if (team.skillNames?.length) parts.push(`Skills：${team.skillNames.join(', ')}`)
    lines.push(parts.join('\n'))
  }
  if (project.edges?.length) {
    const names = new Map(project.nodes.map((node) => [node.id, node.title || node.id.slice(0, 8)]))
    lines.push(`连线：\n${project.edges.map((edge) => `${names.get(edge.from) || edge.from} -> ${names.get(edge.to) || edge.to}`).join('\n')}`)
  }
  return lines.join('\n\n')
}

export function placeFileText(patch, excerpt, fallbackType = 'record') {
  if (!excerpt) return patch
  const type = patch?.type || fallbackType || 'record'
  if (TEXT_TYPES.includes(type) || type === 'record') return { ...patch, body: excerpt, prompt: '' }
  return { ...patch, prompt: excerpt }
}

export function summarizeProject(project) {
  return {
    id: project.id,
    title: project.title,
    updatedAt: project.updatedAt,
    nodeCount: project.nodes.length,
    edgeCount: project.edges.length,
  }
}

export function summarizeNode(node) {
  return {
    id: node.id,
    type: node.type,
    title: node.title,
    x: node.x,
    y: node.y,
    folderId: node.folderId || '',
    collapsed: node.collapsed === true,
    status: node.status,
    model: node.model,
    thinking: node.thinking,
    promptChars: node.prompt.length,
    bodyChars: node.body.length,
    promptExcerpt: node.prompt.slice(0, 500),
    bodyExcerpt: node.body.slice(0, 500),
    hasMedia: Boolean(node.media),
    collaboration: node.collaboration,
  }
}
