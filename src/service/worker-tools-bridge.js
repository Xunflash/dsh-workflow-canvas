import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { hasOutputValue, agentRole, getAgentRole, resolveNodeType } from '../../node-types.js'
import { contentStamp, scriptSlots, teamDeliveryPlan, teamPostDecision } from '../../logic.js'
import { FORBIDDEN_MCP_TOOLS } from '../canvas/graph-types.js'
import { validateDeclarativeConfig } from '../canvas/declarative-node.js'
import { CHECK_CAPABILITIES, checkCovers } from '../runtime/check-commands.js'
import { createUserMessage } from '../runtime/host-imports.js'
import { assistantText, conversationOf, sessionToolFailures, turnFailure } from '../runtime/session-events.js'
import { updateStreamPreview } from '../runtime/stream-preview.js'
import { readImageTool } from '../runtime/worker-image-tool.js'
import { gitReadTool, globTool, readFileTool, runCheckTool, runSkillScriptTool, writeFileTool } from '../runtime/worker-tools.js'
import { resolveSkillScript } from '../../workspace.js'
import { appendEvent } from '../workflow/model.js'
import { hasGitRepository } from './project-helpers.js'
import {
  boundedStructured,
  cloneJson,
  executionAbortMessage,
  fail,
  isPlainRecord,
  pickProject,
  publishDeclaredMedia,
} from './media-publisher.js'

export function createWorkerToolsBridge(deps) {
  const {
    ctx,
    store,
    liveWriters,
    childSessionTitles,
    isDisposed,
    writeNode,
    canvasFor,
    cancelRunningDownstream,
    writerBySession,
    liveWriter,
    trackGenerate,
    writerPrefix,
    armChildFault,
    takeChildFault,
    rememberWriter,
    publishAgentLiveSession,
    retainExecution,
    captureToolFailure,
  } = deps

  function nodeEditTool(getTarget, accept) {
    const boundFields = (node) => node?.id ? { nodeId: node.id, title: node.title || node.type, type: node.type } : {}
    return {
      name: 'edit_node',
      describe() {
        const node = getTarget()?.node
        const bound = node?.id ? `${node.id}（${node.title || node.type}，${node.type}）` : '当前节点'
        return `把结果写入当前这一个节点。此会话绑定 ${bound}。传入 nodeId 时必须等于该节点，省略则写入该节点。`
      },
      timeoutMs: 30000,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          nodeId: { type: 'string', description: '可选。仅当它等于本会话绑定的节点 id 时才写入；不一致则拒绝，不会改到别的节点。' },
          body: { type: 'string', description: '文本或记录节点的正文。' },
          prompt: { type: 'string', description: '可执行节点的最终提示词。' },
          subscribe: { type: 'array', items: { type: 'string' }, description: '要订阅的切片 id。' },
          verdict: { type: 'string', enum: ['pass', 'unchanged', 'revise'], description: 'pass 是通过，unchanged 是不用改，revise 是这次写了内容。' },
          data: { type: 'object', additionalProperties: true, description: '目标节点声明的结构化 data 字段（例如卡片展示字段或配置值）。声明为 media 或 image 展示的相对工作区路径会自动校验并发布为画布媒体。' },
          output: { type: 'object', additionalProperties: true, description: '目标节点的结构化输出字段。' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render(_args, value) {
          return [{ type: 'text', text: JSON.stringify(value ?? null) }]
        },
      },
      async execute(args) {
        const target = getTarget()
        const node = target?.node
        if (target?.signal?.aborted || target?.active === false) return fail('stale-run')
        if (!node) return { ok: false, error: 'no-node', message: '当前没有接上节点' }
        const requested = typeof args?.nodeId === 'string' ? args.nodeId.trim() : ''
        if (requested && requested !== node.id) {
          const bound = boundFields(node)
          return { ok: false, error: 'wrong-node', ...bound, message: `这个会话只绑定节点 ${bound.nodeId}（${bound.title}，${bound.type}），不能写入 ${requested}。` }
        }
        const structured = boundedStructured(args)
        if (!structured.ok) return structured
        const saved = draftFromEdit({ ...args, ...structured.fields }, node.type, target.project)
        if (!saved) return { ok: false, error: 'empty-output', message: '没有可写入的内容' }
        if (target.role === 'reviewer' && saved.verdict && !saved.body) saved.body = saved.verdict
        const definition = resolveNodeType(node.type, target.project)
        const hasStructuredContent = hasOutputValue(saved.data) || hasOutputValue(saved.output) || hasOutputValue(node.data) || hasOutputValue(node.output)
        if (definition?.group === 'text' && !saved.body && !node.body?.trim() && !(definition.configFields?.length > 0 && hasStructuredContent)) {
          return { ok: false, error: 'empty-output', message: '当前结果节点没有正文，不能仅提交 pass/unchanged。请用 body 写入本轮真实结果；首轮没有反馈时依据任务和已有输入提出初始方案。' }
        }
        const published = await publishDeclaredMedia(store, definition, saved.data, saved.output, target.cwd || target.canvasCwd)
        if (!published.ok) return published
        if (published.data) saved.data = published.data
        else delete saved.data
        if (published.output) saved.output = published.output
        else delete saved.output
        const written = await writeNode(canvasFor(target.sessionId, target.canvasCwd), target.projectId, node.id, async (liveProject, live) => {
          if (target.signal?.aborted || target.active === false) return fail('stale-run')
          const beforeStamp = contentStamp(live)
          const liveDefinition = resolveNodeType(live.type, liveProject) || definition
          let nextData = null
          const verdictField = liveDefinition?.configFields?.find((field) => field.key === 'verdict')
          const mirrorVerdict = Boolean(
            saved.verdict
            && verdictField
            && (!saved.data || !Object.hasOwn(saved.data, 'verdict'))
            && (verdictField.kind === 'string' || (verdictField.kind === 'enum' && Array.isArray(verdictField.values) && verdictField.values.includes(saved.verdict))),
          )
          if (saved.data || mirrorVerdict) {
            nextData = {
              ...(isPlainRecord(live.data) ? cloneJson(live.data) : {}),
              ...(saved.data || {}),
              ...(mirrorVerdict ? { verdict: saved.verdict } : {}),
            }
            if (liveDefinition?.configFields?.length) {
              const checked = validateDeclarativeConfig(liveDefinition, nextData, { applyDefaults: false })
              if (!checked.ok) return { ok: false, error: checked.error, detail: checked.detail }
              nextData = checked.value
            }
          }
          if (saved.body) {
            live.body = saved.body
            live.slots = scriptSlots(live.body)
          }
          if (saved.prompt) {
            live.prompt = saved.prompt
            if (saved.subscribe) live.subscribe = saved.subscribe
          }
          if (nextData) live.data = nextData
          if (saved.output) live.output = { ...(isPlainRecord(live.output) ? live.output : {}), ...saved.output }
          if ((saved.body || saved.prompt || saved.data || saved.output || nextData) && typeof target.childSessionId === 'string' && target.childSessionId.length > 0) {
            live.writer = { source: 'child', sessionId: target.childSessionId }
          }
          if (contentStamp(live) !== beforeStamp) await cancelRunningDownstream(liveProject, [live.id], target.sessionId, true)
          return { ok: true, message: '已写入这个节点' }
        })
        if (!written.ok) return written
        accept(saved)
        const bound = boundFields(node)
        return { ok: true, ...bound, message: `已写入节点 ${bound.nodeId}（${bound.title}）` }
      },
    }
  }

  function teamPostTool(getTarget) {
    return {
      name: 'team_post',
      description: '给连在同一个团队节点上的其他子智能体留一句短消息。正文和提示词用 edit_node 写。',
      timeoutMs: 30000,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', description: '留给其他子智能体的一句话。' },
          teamId: { type: 'string', description: '多个团队时指定团队节点 id。只有一个团队时可以省略。' },
        },
        required: ['text'],
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render(_args, value) {
          return [{ type: 'text', text: JSON.stringify(value ?? null) }]
        },
      },
      async execute(args) {
        const target = getTarget()
        const teams = target?.teams || []
        const text = String(args?.text || '').trim()
        if (!text) return { ok: false, error: 'empty', message: '没有消息' }
        const teamId = typeof args?.teamId === 'string' && args.teamId ? args.teamId : teams[0]?.id
        if (!teams.some((team) => team.id === teamId)) return { ok: false, error: 'no-team', message: '没有这个团队' }
        const speakerName = target.speaker || '子智能体'
        const current = pickProject(await canvasFor(target.sessionId, target.canvasCwd).snapshot(), target.projectId)
        const speakerNode = current?.nodes?.find((node) => node.id === target.agentId)
        const teamNode = current?.nodes?.find((node) => node.id === teamId)
        const decision = teamPostDecision(teamNode?.channel, speakerName, text, speakerNode?.status)
        if (decision) return decision
        const postedAt = new Date().toISOString()
        const written = await writeNode(canvasFor(target.sessionId, target.canvasCwd), target.projectId, teamId, (_project, live) => {
          const channel = Array.isArray(live.channel) ? [...live.channel] : []
          channel.push({ from: speakerName, text, at: postedAt })
          live.channel = channel.slice(-40)
          return { ok: true, channel: live.channel.slice(-12), postedAt }
        })
        if (!written.ok) return written

        const teamLive = written.project?.nodes?.find((node) => node.id === teamId)
        const priorChannel = (Array.isArray(teamLive?.channel) ? teamLive.channel : []).filter((entry) => !(entry?.at === postedAt && entry?.from === speakerName && entry?.text === text))
        const planProject = {
          ...written.project,
          nodes: (written.project?.nodes || []).map((node) => node.id === teamId ? { ...node, channel: priorChannel } : node),
        }
        const plan = teamDeliveryPlan(planProject, teamId, target.agentId, text)
        const deliveredSessionIds = []
        const seenPeers = new Set()
        const invokedNodeIds = new Set()
        const missedHandleIds = []
        const deliver = (item) => {
          const nodeId = typeof item?.nodeId === 'string' ? item.nodeId : ''
          if (!nodeId || nodeId === target.agentId || seenPeers.has(nodeId)) return ''
          seenPeers.add(nodeId)
          const peer = planProject.nodes.find((node) => node.id === nodeId)
          const method = peer?.status === 'idle' ? 'followup' : peer?.status === 'generating' ? 'steer' : ''
          const workerSessionId = typeof item?.sessionId === 'string' ? item.sessionId : ''
          if (!method || (workerSessionId && (workerSessionId === target.sessionId || workerSessionId === written.project?.executionSessionId))) return ''
          let handle = workerSessionId ? writerBySession(workerSessionId, target.sessionId) : null
          if (handle?.agentId && handle.agentId !== nodeId) handle = null
          if (!handle) handle = liveWriter(target.projectId, nodeId, target.sessionId)
          if (!handle?.agent || !handle.target?.active || handle.target.signal?.aborted) {
            missedHandleIds.push(nodeId)
            return ''
          }
          const agent = handle.agent
          const sessionId = handle.sessionId || agent.session?.id || agent.id || ''
          if (!sessionId || sessionId === target.sessionId || sessionId === written.project?.executionSessionId) return ''
          if (handle.projectId && handle.projectId !== target.projectId) return ''
          if (handle.agentId && handle.agentId !== nodeId) return ''
          const body = `${speakerName}：${text}`
          const message = createUserMessage({ content: [{ type: 'text', text: body }], source: { kind: 'user' } })
          let invoked = false
          try {
            if (method === 'steer' && typeof agent.steer === 'function') {
              invoked = true
              agent.steer(message)
            } else if ((method === 'steer' || method === 'followup') && typeof agent.followup === 'function') {
              invoked = true
              agent.followup(message)
            }
          } catch {
            if (invoked) invokedNodeIds.add(nodeId)
            return ''
          }
          if (!invoked) return ''
          invokedNodeIds.add(nodeId)
          return sessionId
        }
        if (!plan?.stopped && !plan?.duplicate) {
          for (const item of Array.isArray(plan?.deliver) ? plan.deliver : []) {
            const sessionId = deliver(item)
            if (sessionId && !deliveredSessionIds.includes(sessionId)) deliveredSessionIds.push(sessionId)
          }
        }
        const recorded = await writeNode(canvasFor(target.sessionId, target.canvasCwd), target.projectId, teamId, (_project, live) => {
          const channel = Array.isArray(live.channel) ? live.channel : []
          const item = [...channel].reverse().find((entry) => entry?.at === postedAt && entry?.from === speakerName && entry?.text === text)
          if (item) item.deliveredSessionIds = deliveredSessionIds
          return { ok: true, channel: channel.slice(-12) }
        })
        const scheduleNodeIds = [...new Set((Array.isArray(plan?.scheduleNodeIds) ? plan.scheduleNodeIds : []).filter((id) => typeof id === 'string' && id && id !== target.agentId))]
        if (!plan?.stopped && !plan?.duplicate && target.sessionId) {
          const started = new Set()
          const startPeer = (id) => {
            if (typeof id !== 'string' || !id || id === target.agentId || invokedNodeIds.has(id) || started.has(id)) return
            started.add(id)
            trackGenerate(target.projectId, id, target.sessionId, { selectiveTeamStart: true }).catch(() => {})
          }
          for (const id of scheduleNodeIds) startPeer(id)
          const restartIds = new Set((Array.isArray(plan?.ifUndeliveredScheduleNodeIds) ? plan.ifUndeliveredScheduleNodeIds : []).filter((id) => typeof id === 'string' && id))
          for (const id of missedHandleIds) {
            if (restartIds.has(id)) startPeer(id)
          }
        }
        return { ok: true, channel: recorded.ok ? recorded.channel || [] : written.channel || [], deliveredSessionIds }
      },
    }
  }

  function draftFromEdit(args, type, project) {
    const structured = {}
    if (isPlainRecord(args?.data)) structured.data = args.data
    if (isPlainRecord(args?.output)) structured.output = args.output
    const hasStructured = Object.keys(structured).length > 0
    const finish = (patch) => patch ? { ...patch, ...structured } : patch
    const verdict = ['pass', 'unchanged', 'revise'].includes(args?.verdict) ? args.verdict : ''
    if ((verdict === 'pass' || verdict === 'unchanged') && !args?.body?.trim() && !args?.prompt?.trim() && !hasStructured) return { verdict }
    const declared = typeof type === 'string' ? resolveNodeType(type, project) : undefined
    const body = typeof args?.body === 'string' ? args.body.trim() : ''
    if (declared?.group === 'text') {
      if (!body && !hasStructured) return null
      if (!body) return finish(verdict ? { verdict } : {})
      return finish({ body, verdict: verdict || 'revise' })
    }
    if (body || hasStructured) {
      const prompt = typeof args?.prompt === 'string' ? args.prompt.trim() : ''
      if (args?.subscribe != null && (!Array.isArray(args.subscribe) || args.subscribe.some((item) => typeof item !== 'string'))) return null
      return finish({
        ...(body ? { body } : {}),
        ...(prompt ? { prompt } : {}),
        ...(args?.subscribe ? { subscribe: [...new Set(args.subscribe.map((item) => item.trim()).filter(Boolean))].slice(0, 40) } : {}),
        verdict: verdict || 'revise',
      })
    }
    if (typeof args?.prompt !== 'string' || !args.prompt.trim()) return null
    if (args.subscribe != null && (!Array.isArray(args.subscribe) || args.subscribe.some((item) => typeof item !== 'string'))) return null
    return finish({
      prompt: args.prompt.trim(),
      subscribe: [...new Set((args.subscribe || []).map((item) => item.trim()).filter(Boolean))].slice(0, 40),
      verdict: verdict || 'revise',
    })
  }

  function installCanvasTools(childCtx, target) {
    const tools = childCtx?.get?.('tools')
    if (!target || typeof tools?.register !== 'function') return false
    try {
      return installCanvasToolsNow(childCtx, target, tools)
    } catch (error) {
      if (String(error?.message || error).includes('inactive context')) return false
      throw error
    }
  }
  function installCanvasToolsNow(childCtx, target, tools) {
    const allowed = canvasToolAllow(target)
    const capabilityKey = [...allowed].sort().join(',')
    if (childCtx.__aitBox && (childCtx.__aitBox.toolsVersion !== 10 || childCtx.__aitBox.capabilityKey !== capabilityKey)) return false
    if (!childCtx.__aitBox) {
      const box = childCtx.__aitBox = { saved: null, target, toolsVersion: 10, capabilityKey }
      const current = () => box.target
      childCtx.on?.('agent/assistant-stream', ({ frame }) => updateStreamPreview(current(), frame))
      const observe = (definition) => ({
        ...definition,
        get description() {
          const described = typeof definition.describe === 'function' ? definition.describe() : definition.description
          return typeof described === 'string' ? described : ''
        },
        async execute(args, exec) {
        const run = current()
        try {
          if (run.signal?.aborted || run.active === false) return fail('stale-run')
          const result = await definition.execute(args, exec)
          await captureToolOutcome(run, definition.name, args, result)
          return result
        } catch (error) {
          const result = fail('tool', String(error?.message || error))
          await captureToolFailure(run, definition.name, result, args)
          return result
        }
      } })
      tools.register(observe(nodeEditTool(current, (patch) => { box.saved = patch })))
      for (const definition of deps.execution.workerTools(current)) {
        if (!allowed.has(definition.name) || ['edit_node', 'read_file', 'read_image', 'write_file', 'run_check', 'run_skill_script', 'git_read', 'glob', 'team_post'].includes(definition.name)) continue
        tools.register(observe(definition))
      }
      if (allowed.has('team_post')) tools.register(observe(teamPostTool(current)))
      const factories = {
        git_read: (cwd) => gitReadTool(cwd, current().workerPolicy?.strict ? { commit: current().workerPolicy.commit, baseCommit: current().workerPolicy.baseCommit } : null),
        glob: globTool,
        read_file: readFileTool,
        read_image: (cwd) => readImageTool(cwd, { attachments: ctx.get('attachments'), llm: ctx.get('llm'), route: current().route }),
        run_check: (cwd) => runCheckTool(cwd, current().checks),
        run_skill_script: (cwd) => runSkillScriptTool(cwd, current().skillScripts, resolveSkillScript),
        write_file: writeFileTool,
      }
      for (const [name, factory] of Object.entries(factories)) {
        if (!allowed.has(name)) continue
        const schema = factory(target.cwd || '')
        tools.register(observe({ ...schema, async execute(args, exec) {
          const live = current()
          if (!live.cwd || !canvasToolAllow(live).has(name)) return fail('not-allowed')
          if (live.workerPolicy?.strict) {
            if (['read_file', 'read_image', 'write_file'].includes(name) && !live.workerPolicy.allowedFiles.includes(args?.path)) return fail('workflow-file-outside-scope')
            if (name === 'git_read' && (args?.command !== 'show' || args?.rev && args.rev !== live.workerPolicy.commit)) return fail('workflow-pinned-commit-required')
            if (name === 'git_read') args = { command: 'show', rev: live.workerPolicy.commit }
          }
          return factory(live.cwd).execute(args, exec)
        } }))
      }
      const hostMcpNames = hostMcpToolNames(target)
      if (hostMcpNames.length) {
        const hostTools = hostToolMap()
        for (const name of hostMcpNames) {
          const hostDef = hostTools.get(name)
          if (!hostDef || typeof hostDef.execute !== 'function') continue
          tools.register(observe({ ...hostDef, async execute(args, exec) {
            const live = current()
            if (!canvasToolAllow(live).has(name)) return fail('not-allowed')
            return hostDef.execute(args, exec)
          } }))
        }
      }
      tools.guard?.((exec) => {
        if (current().signal?.aborted || current().active === false) return '本次执行已结束，不能继续调用工具。'
        const allowed = canvasToolAllow(current())
        if (allowed.has(exec?.name)) return undefined
        void captureToolFailure(current(), exec?.name || '', fail('not-allowed'))
        return `只能使用 ${[...allowed].join('、')}。`
      })
      tools.restrict?.({ allow: [] })
    }
    childCtx.__aitBox.target = target
    childCtx.__aitBox.saved = null
    target.read = () => childCtx.__aitBox.saved
    return true
  }
  async function captureToolOutcome(target, name, args, result) {
    target.evidence ||= { writes: 0, checks: new Set(), gitReads: 0 }
    if (name === 'run_check' && result?.satisfied) {
      target.checkErrors ||= new Map()
      const command = result.satisfied
      if (result?.ok) {
        for (const previous of target.checkErrors.keys()) if (checkCovers(command, previous)) target.checkErrors.delete(previous)
      }
      else target.checkErrors.set(command, `${args?.command}: ${Number.isInteger(result?.code) ? `exit ${result.code}` : result?.error}\n${String(result?.output || result?.detail || result?.error || 'check failed').slice(-3000)}`)
    }
    if (name === 'write_file') {
      target.writeErrors ||= new Map()
      target.writeAttempts = (target.writeAttempts || 0) + 1
      const key = path.resolve(target.cwd, String(args?.path || '').trim())
      if (result?.ok) {
        target.writeErrors.delete(key)
        target.writeInputError = ''
        target.successfulWrites = (target.successfulWrites || 0) + 1
      } else if (['bad-path', 'not-file'].includes(result?.error)) target.writeInputError = `write_file ${args?.path}: ${result.error}`
      else target.writeErrors.set(key, `write_file ${args?.path}: ${result?.error || 'failed'}`)
    }
    if (result?.ok !== true) return captureToolFailure(target, name, result || fail('empty-result'), args)
    target.toolResults ||= []
    const detail = ['compare_videos', 'video_zoom', 'inspect_evidence'].includes(name)
      ? JSON.stringify({ caseId: result.caseId, range: result.range, inspected: result.inspected }).slice(0, 4000)
      : name === 'run_skill_script' ? `${args?.skill || ''}/${args?.script || ''}`
        : name === 'run_check' || name === 'git_read' ? [args?.command, args?.rev].filter(Boolean).join(' ') : ''
    target.toolResults.push({ name, ok: true, truncated: result.truncated === true, detail })
    if (target.workerPolicy?.strict && result.truncated) target.checkFailure = `${name}: truncated evidence`
    if (name === 'write_file' && result.changed === true) {
      target.evidence.writes += 1
      target.evidence.checks.clear()
    }
    if (name === 'run_check') {
      target.evidence.checks.add(args?.command)
      if (typeof result.satisfied === 'string') target.evidence.checks.add(result.satisfied)
    }
    if (name === 'git_read') target.evidence.gitReads += 1
    if (!['write_file', 'run_check', 'run_skill_script', 'git_read'].includes(name)) return
    await writeNode(canvasFor(target.sessionId, target.canvasCwd), target.projectId, target.agentId, (project) => {
      appendEvent(project, { kind: `tool.${name}`, nodeId: target.agentId, sessionId: target.childSessionId || '',
        message: name === 'run_check' ? `${args?.command}: exit ${result.code}` : name === 'run_skill_script' ? `${args?.skill}/${args?.script}: exit ${result.code}` : name === 'write_file' ? `${args?.path}: changed=${result.changed}` : String(args?.command || '') })
      return { ok: true }
    }).catch(() => {})
  }
  function hostToolMap() {
    const map = new Map()
    const registry = ctx.get?.('tools') || ctx.tools
    const raw = typeof registry?.list === 'function' ? registry.list() : typeof registry?.all === 'function' ? registry.all() : []
    for (const def of Array.isArray(raw) ? raw : []) {
      if (def?.name && typeof def.execute === 'function' && !FORBIDDEN_MCP_TOOLS.has(def.name)) map.set(def.name, def)
    }
    return map
  }
  function hostMcpToolNames(target) {
    const role = getAgentRole(agentRole(target?.role), target?.project)
    if (!Array.isArray(role?.mcpTools) || !role.mcpTools.length) return []
    const hostTools = hostToolMap()
    return role.mcpTools.filter((name) => !FORBIDDEN_MCP_TOOLS.has(name) && hostTools.has(name)).sort()
  }
  function canvasToolAllow(target) {
    const role = getAgentRole(agentRole(target?.role), target?.project)
    const allowed = new Set(role?.retired ? ['edit_node'] : role?.tools || ['edit_node'])
    if (!target?.teams?.length) allowed.delete('team_post')
    for (const definition of deps.execution.workerTools(() => target)) {
      if (definition?.name && /^[A-Za-z0-9_-]{1,80}$/.test(definition.name) && !['edit_node', 'read_file', 'read_image', 'write_file', 'run_check', 'run_skill_script', 'git_read', 'glob', 'team_post'].includes(definition.name)) allowed.add(definition.name)
    }
    if (target?.teams?.length) {
      allowed.add('team_post')
    }
    if (allowed.has('git_read') && !target?.workerPolicy?.strict && !hasGitRepository(target?.cwd || '')) allowed.delete('git_read')
    if (allowed.has('run_check') && !(Array.isArray(target?.checks) && target.checks.length > 0)) allowed.delete('run_check')
    if (allowed.has('run_skill_script') && !(Array.isArray(target?.skillScripts) && target.skillScripts.length > 0)) allowed.delete('run_skill_script')
    for (const name of hostMcpToolNames(target)) allowed.add(name)
    return allowed
  }
  async function childDraft(parent, packet, system, signal, target) {
    const agents = ctx.get('agents')
    if (!parent) return null
    let child = null
    let childSessionId = ''
    let handle = null
    let prompted = false
    const lane = target.context?.lane || ''
    const reuse = target.context?.session === 'reuse' || Boolean(lane)
    const capKey = [...canvasToolAllow(target)].sort().join(',')
    const writerKey = lane
      ? `lane:${target.projectId}:${target.sessionId}:${lane}:${JSON.stringify(target.route)}:${capKey}`
      : `${writerPrefix(target.projectId, target.agentId, target.sessionId)}${reuse ? '' : (target.node?.id || '')}`
    const previous = reuse ? liveWriters.get(writerKey) : null
    if (previous?.agent?.status !== 'running' && previous?.agent && previous.routeKey === JSON.stringify(target.route)) {
      child = previous.agent
      childSessionId = previous.sessionId
      if (!installCanvasTools(child.ctx, target)) child = null
    }
    const reusedLane = Boolean(child && lane)
    if (!child && typeof agents?.create !== 'function') return null
    const injectedFault = !child && takeChildFault(target?.sessionId)
    if (!child) childSessionId = `session-${randomUUID()}`
    try {
      if (!child) handle = await agents.create({
        sessionId: childSessionId,
        parentAgent: parent,
        signal,
        meta: {
          origin: 'subagent',
          parentSession: parent.session?.header?.id || parent.id,
          delegationDepth: (parent.session?.header?.delegationDepth || 0) + 1,
          cwd: target.cwd || parent.session?.header?.cwd,
          title: childSessionLabel(target),
        },
        setup(childCtx, agent) {
          const route = target.route || parentRoute(parent)
          const role = getAgentRole(agentRole(target?.role), target?.project)?.base || agentRole(target?.role)
          const session = agent?.session || childCtx?.session
          try {
            session?.append?.('subagent/descriptor', {
              version: 3,
              mode: 'continuable',
              provider: 'ai-theater-canvas',
              label: String(target?.node?.title || '剧场节点').slice(0, 80),
              ...(route?.provider ? { agentProvider: String(route.provider) } : {}),
              ...(route?.model ? { agentModel: String(route.model) } : {}),
              ...(route?.reasoningEffort ? { agentReasoningEffort: String(route.reasoningEffort) } : {}),
            })
          } catch {}
          const prompts = childCtx.systemPrompt
          if (prompts && typeof prompts.section === 'function') {
            const baseOrder = typeof prompts.getSectionOrder === 'function' ? prompts.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') : 0
            prompts.section({
              name: 'deployment:persona-prefix',
              order: baseOrder,
              interpolate: false,
              text: target.workerPolicy?.strict && role === 'reviewer'
                ? `你是独立技能评审。上下文为全新会话，只审查固定提交 ${target.workerPolicy.commit} 和提供的评测证据。用 git_read show 读取该提交，完成后 edit_node 写入 pass 或 revise 及具体原因。不能看其他评审或团队讨论。缺证据/截断必须 revise。`
                : '你是剧场画布的内部子智能体。严格只使用当前授权工具在工作区内完成分配任务，不触碰 .ai-theater、.git、node_modules，不使用 shell。完成后必须用 edit_node 写回结果。连着团队时仅在有新事实或阻塞时用 team_post 留言。表达采用自然完整的人话：先给明确结论，再写清事实、关键选择与未验证项。',
            })
          }
          if (route && typeof childCtx.on === 'function') {
            childCtx.on('system-prompt/assemble', async (_assembly, _context, next) => {
              const assembled = await next()
              return { ...assembled, variables: { ...assembled.variables, provider: route.provider, model: route.model } }
            })
            childCtx.on('agent/request', async (_payload, next) => {
              const resolved = await next()
              return {
                ...resolved,
                provider: route.provider,
                model: route.model,
                ...(route.reasoningEffort ? { reasoningEffort: route.reasoningEffort } : {}),
              }
            })
          }
          const tools = childCtx.get('tools')
          if (target) installCanvasToolsNow(childCtx, target, tools)
        },
      })
      if (handle) child = handle.agent
    } catch (error) {
      if (injectedFault) armChildFault(target?.sessionId)
      return { error: String(error?.message || error).slice(0, 400) }
    }
    if (injectedFault) {
      target.childSessionId = childSessionId
      target.active = false
      return { error: 'child-fault', sessionId: childSessionId }
    }
    try {
      const remembered = { agent: child, dispose: handle?.dispose?.bind(handle) || previous?.dispose, sessionId: childSessionId,
        cwd: target.canvasCwd, ownerSessionId: target.sessionId, projectId: target.projectId, agentId: target.agentId, routeKey: JSON.stringify(target.route), target }
      target.childSessionId = childSessionId
      if (target?.agentId) rememberWriter(writerKey, remembered)
      if (target?.agentId && target.sessionId && target.projectId) {
        await writeNode(canvasFor(target.sessionId, target.canvasCwd), target.projectId, target.agentId, (_project, live) => {
          live.liveSessionId = childSessionId
          return { ok: true }
        }).catch(() => {})
      }
      const eventStart = prompted ? target.eventStart || 0 : child.session?.snapshotEvents?.().length || 0
      target.eventStart = eventStart
      if (!prompted) rememberChildDescriptor(parent, child, target)
      if (!prompted) {
        const prefixText = !reusedLane && target.sharedPrefix?.text ? `${target.sharedPrefix.text}\n\n` : ''
        child.followup(createUserMessage({
          content: [{ type: 'text', text: reusedLane ? `[泳道 ${lane} 下一节点：${target.speaker}]\n${system}\n\n${packet}` : `${prefixText}${system}\n\n${packet}` }],
          source: { kind: 'user' },
        }))
      }
      async function waitSaved() {
        let saved = null
        const started = Date.now()
        let sawRunning = false
        while (!signal.aborted) {
          const next = target?.read?.()
          if (next && next !== saved) {
            saved = next
          }
          if (child.status === 'running') sawRunning = true
          if (turnFailure(child.session, eventStart)) break
          const idle = sawRunning && child.status === 'idle'
          const ended = child.session?.snapshotEvents?.().slice(eventStart).some((event) => event.type === 'turn/end')
          if (idle || ended && child.status !== 'running') break
          if (!sawRunning && Date.now() - started > 120000) break
          const elapsed = Date.now() - started
          const waitMs = elapsed < 400 ? 20 : elapsed < 2000 ? 60 : 200
          await new Promise((resolve) => {
            const onAbort = () => { clearTimeout(timer); resolve() }
            const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, waitMs)
            signal.addEventListener('abort', onAbort, { once: true })
          })
        }
        return saved
      }
      let saved = null
      try {
        saved = await waitSaved()
        if (!saved && !turnFailure(child.session, eventStart) && !signal.aborted && typeof child.followup === 'function') {
          child.followup(createUserMessage({
            content: [{ type: 'text', text: `用 edit_node 把结果写入节点 ${target.node?.id || ''}（${target.node?.title || target.node?.type || '当前节点'}，${target.node?.type || ''}）。正文写 body，结构化字段写 data 或 output。写入后这一步结束。` }],
            source: { kind: 'user' },
          }))
          saved = await waitSaved()
        }
        if (signal.aborted && !saved) throw signal.reason
      } catch (error) {
        if (signal.aborted) return { error: executionAbortMessage(signal), transcript: conversationOf(child.session, eventStart), sessionId: childSessionId }
        return { error: String(error?.message || error).slice(0, 400), sessionId: childSessionId }
      }
      const transcript = conversationOf(child.session, eventStart)
      for (const failure of sessionToolFailures(child.session, eventStart)) await captureToolFailure(target, failure.name, fail('session-tool', failure.message))
      if (signal.aborted) return { error: executionAbortMessage(signal), transcript, sessionId: childSessionId }
      const effort = target.route?.reasoningEffort || parentRoute(parent)?.reasoningEffort || ''
      const failure = turnFailure(child.session, eventStart)
      const evidence = target.evidence || { writes: 0, checks: new Set(), gitReads: 0 }
      const tools = getAgentRole(target.role, target.project)?.tools || []
      const checkError = [...(target.checkErrors?.values() || []), ...(target.writeErrors?.values() || [])].join('\n')
      const writeError = target.writeInputError || (target.writeAttempts && !target.successfulWrites ? 'workspace-write-failed' : '')
      if (failure || target.checkFailure || checkError || writeError) return { error: failure || target.checkFailure || checkError || writeError, transcript, effort, sessionId: childSessionId }
      const missing = target.workerPolicy?.strict && tools.includes('write_file') && !evidence.writes ? 'no-workspace-changes'
        : tools.includes('run_check') && target.checks?.some((check) => !CHECK_CAPABILITIES.has(check) && !evidence.checks.has(check)) ? 'checks-not-completed'
          : target.workerPolicy?.strict && tools.includes('git_read') && !evidence.gitReads ? 'review-evidence-required' : ''
      if (missing) return { error: missing, transcript, effort, sessionId: childSessionId }
      if (saved) return { saved, transcript, effort, sessionId: childSessionId }
      const text = assistantText(child.session, eventStart)
      return text.trim() ? { text, transcript, effort, sessionId: childSessionId } : { transcript, effort, sessionId: childSessionId }
    } catch (error) {
      await handle?.dispose?.().catch(() => {})
      return { error: String(error?.message || error).slice(0, 400) }
    } finally {
      target.active = false
      await publishAgentLiveSession(target)
      if (signal.aborted || child?.status === 'running') child?.cancel?.({ kind: 'user' })
      if (child?.status === 'running') retainExecution(target.executionController, (async () => {
        while (!isDisposed() && child.status === 'running') await new Promise((resolve) => setTimeout(resolve, 20))
      })())
    }
  }

  function rememberChildDescriptor(parent, child, target) {
    const route = target?.route || parentRoute(parent)
    const label = childSessionLabel(target)
    const descriptor = {
      version: 3,
      mode: 'continuable',
      provider: 'ai-theater-canvas',
      label,
      ...(route?.provider ? { agentProvider: String(route.provider) } : {}),
      ...(route?.model ? { agentModel: String(route.model) } : {}),
      ...(route?.reasoningEffort ? { agentReasoningEffort: String(route.reasoningEffort) } : {}),
    }
    let written = false
    try { written = (child?.session?.snapshotEvents?.() || []).some((event) => event?.type === 'subagent/descriptor') } catch { written = false }
    if (!written) {
      try { child?.session?.append?.('subagent/descriptor', descriptor) } catch {}
    }
    applyChildSessionTitle(child, label)
    const childId = child?.session?.header?.id || child?.id
    const childCreatedAt = child?.session?.header?.createdAt
    if (!childId || !Number.isFinite(childCreatedAt)) return
    try {
      parent?.session?.append?.('subagent/catalog', {
        version: 0,
        childId,
        childCreatedAt,
        mode: 'continuable',
        label,
      })
    } catch {}
  }

  function childSessionLabel(target) {
    return String(target?.node?.title || target?.speaker || '剧场节点').slice(0, 80)
  }
  function recordedChildTitle(session, title) {
    try {
      if (childSessionTitles.get(session) === title) return true
      const events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : null
      if (!Array.isArray(events)) return false
      for (let index = events.length - 1; index >= 0; index -= 1) {
        const event = events[index]
        if (event?.type !== 'session/title') continue
        return event?.data?.title === title
      }
    } catch {
      return false
    }
    return false
  }
  function applyChildSessionTitle(child, label) {
    const title = String(label || '').trim().slice(0, 80)
    if (!title || !child) return
    const session = child.session
    try {
      if (session?.header && typeof session.header === 'object') session.header.title = title
    } catch {}
    for (const name of ['setTitle', 'rename']) {
      if (typeof session?.[name] === 'function') {
        try { session[name](title) } catch {}
      }
    }
    if (typeof child.setTitle === 'function') {
      try { child.setTitle(title) } catch {}
    }
    let renamed = false
    try {
      const titleService = ctx.get?.('sessionTitle')
      if (typeof titleService?.rename === 'function') {
        const result = titleService.rename(session, title)
        if (result && typeof result.catch === 'function') result.catch(() => {})
        renamed = true
      }
    } catch {}
    if (renamed) {
      if (session && typeof session === 'object') childSessionTitles.set(session, title)
      return
    }
    if (!session || typeof session.append !== 'function') return
    try {
      if (recordedChildTitle(session, title)) {
        childSessionTitles.set(session, title)
        return
      }
      session.append('session/title', { title, messageSeqs: [], source: 'user' })
      childSessionTitles.set(session, title)
    } catch {}
  }

  function parentRoute(parent) {
    let provider = ''
    let model = ''
    let reasoningEffort = ''
    try {
      const config = parent?.session?.requestHeader?.()?.config
      if (config?.provider && config?.model) {
        provider = config.provider
        model = config.model
        reasoningEffort = config.reasoningEffort || ''
      }
    } catch {}
    try {
      if (!reasoningEffort) reasoningEffort = parent?.options?.reasoningEffort || ''
    } catch {}
    if (!provider || !model || !reasoningEffort) {
      try {
        const selected = ctx.get('agentDefaultModel')?.currentSelection?.()
        if (!provider && selected?.provider && selected?.model) {
          provider = selected.provider
          model = selected.model
        }
        if (!reasoningEffort && selected?.reasoningEffort && (!selected.provider || selected.provider === provider) && (!selected.model || selected.model === model)) {
          reasoningEffort = selected.reasoningEffort
        }
      } catch {}
    }
    if (!provider || !model) return null
    return { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) }
  }
  return { childDraft, parentRoute }
}
