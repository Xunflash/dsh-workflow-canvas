import { validateDeclarativeConfig } from '../canvas/declarative-node.js'
import { compileAgentContext, cleanContextPolicy, compileSharedPrefix } from '../runtime/context.js'
import { withAbort } from '../runtime/cancellation.js'
import { createExecutionDeadline } from '../runtime/execution-deadline.js'
import { generateText } from '../runtime/llm-text.js'
import { classifyNodeError, nextAttempt, retryBlocked } from '../runtime/retry-policy.js'
import { workerEnvironment } from '../runtime/worker-tools.js'
import { needsGraphValue } from '../workflow/graph-loop.js'
import { artifactSlots, roundFeedbackInputs, subscribedBody } from '../workflow/round-feedback.js'
import { adoptRunHash, agentTimeoutMs, cleanMedia, clampRetry, contentStamp, finishedOutput, nodeInputHash, openTargetEdges, parseNodeDraft, pendingTargetEdges, planGeneration, scriptSlots, settleWriteBack, skillNamesOn, sourceStampOf, splitAgentNodes, targetInputHash, targetWriteReady, teamsFor, writerAgent } from '../../logic.js'
import { agentRole, cleanNodeData, getAgentRole, hasOutputValue, resolveNodeType } from '../../node-types.js'
import { cloneJson, executionAbortMessage, fail, isPlainRecord, pickProject, publishDeclaredMedia, stampSavedText } from './media-publisher.js'
import { hasGitRepository } from './project-helpers.js'
import { attachSkills, discoverSkillScripts, packetWithSkillTrace } from './skill-catalog.js'

export function createNodeRunner(deps) {
  const {
    ctx,
    listModels,
    skillBodiesFor,
    execution,
    parentRoute,
    parentAgent,
    executionDeadlines,
    cancels,
    generationKey,
    childDraft,
    applyCompiled,
    writeNode,
    cancelRunningDownstream,
    skillChecksums,
    extensions,
    retainExecution,
    store,
  } = deps

  async function resolveDraftRoute(node, inherited) {
    const route = { ...inherited }
    if (node?.provider) route.provider = node.provider
    if (node?.model) route.model = node.model
    if (node?.thinking) route.reasoningEffort = node.thinking
    if (!node?.model || node?.provider) return route
    const listed = await listModels().catch(() => ({ models: [] }))
    const models = Array.isArray(listed?.models) ? listed.models.filter((item) => item && typeof item.id === 'string' && item.id && !item.error) : []
    if (inherited?.provider && models.some((item) => item.provider === inherited.provider && item.id === node.model)) return route
    const exact = models.filter((item) => item.id === node.model)
    const suffix = models.filter((item) => item.id.endsWith(`/${node.model}`))
    const match = exact.length === 1 ? exact[0] : exact.length === 0 && suffix.length === 1 ? suffix[0] : null
    if (!match?.provider || !match.id) return route
    return { ...route, provider: match.provider, model: match.id }
  }

  async function draftNode(project, node, cwd, sessionId, writeTo = null, settings = null) {
    if (node?.type === 'agent' && (!getAgentRole(agentRole(node.role), project) || getAgentRole(agentRole(node.role), project).retired)) return fail('agent-role-unavailable', agentRole(node.role))
    const subject = writeTo || node
    const skills = await skillBodiesFor(project, node, cwd)
    const teams = teamsFor(project, node.id)
    const compiledProject = execution.contextProject(project, node)
    const probe = compileAgentContext(compiledProject, node, skills, subject)
    const contextError = execution.validateContext(project, probe, skills, node)
    if (contextError) return fail(contextError)
    const agentNodes = (compiledProject?.nodes || []).filter((item) => item?.type === 'agent')
    const targetedIds = new Set((compiledProject?.edges || []).filter((edge) => edge.role === 'target').map((edge) => edge.to))
    const visibleSources = new Set((probe.manifest?.sources || []).filter((item) => item.role === 'source').map((item) => item.id))
    const rootUsage = new Map()
    const skillUsage = new Map()
    for (const agent of agentNodes) {
      const agentSources = new Set((compiledProject?.edges || []).filter((edge) => edge.role === 'source' && edge.to === agent.id).map((edge) => edge.from))
      for (const sourceId of agentSources) rootUsage.set(sourceId, (rootUsage.get(sourceId) || 0) + 1)
      for (const skillName of skillNamesOn(compiledProject, agent)) skillUsage.set(skillName, (skillUsage.get(skillName) || 0) + 1)
    }
    const sharedRootIds = (compiledProject?.nodes || [])
      .filter((item) => item && !targetedIds.has(item.id) && (item.type === 'record' || item.frozen) && visibleSources.has(item.id) && (rootUsage.get(item.id) || 0) >= 2)
      .map((item) => item.id)
    const visibleSkillNames = new Set((probe.manifest?.skills || []).map((item) => item.name))
    const sharedSkillBodies = skills.filter((item) => visibleSkillNames.has(item.name) && item.asEvidence !== true && (skillUsage.get(item.name) || 0) >= 2)
    const sharedPrefix = cleanContextPolicy(node?.context).mode === 'none'
      ? { text: '', skillNames: [], sourceIds: [], hash: '' }
      : compileSharedPrefix(compiledProject, sharedSkillBodies, sharedRootIds)
    const compiled = sharedPrefix.text
      ? compileAgentContext(compiledProject, node, skills, subject, { sharedSkillNames: sharedPrefix.skillNames, sharedSourceIds: sharedPrefix.sourceIds })
      : probe
    const packet = packetWithSkillTrace(compiled.packet, node)
    const inherited = parentRoute(parentAgent(sessionId)) || {}
    const route = await resolveDraftRoute(node, inherited)
    const role = agentRole(node?.role)
    const roleDefinition = getAgentRole(role, project)
    const baseRole = roleDefinition?.base || role
    const workerPolicy = execution.workerPolicy(project, node)
    const workerCwd = workerPolicy?.cwd || cwd
    let system = baseRole === 'reviewer'
      ? (workerPolicy?.strict || hasGitRepository(workerCwd)
        ? '按本次任务完成指定节点。用户已确认的事实和限制优先，技能提供方法。你可以调用 git_read，只允许 status、diff、log、show。必须用 edit_node 写入结论。不要改文件。'
        : '按本次任务完成指定节点。用户已确认的事实和限制优先，技能提供方法。必须用 edit_node 写入结论。不要改文件。')
      : baseRole === 'runner'
        ? '按本次任务完成指定节点。用户已确认的事实和限制优先，技能提供方法。你只能对节点上列出的命令调用 run_check，然后用 edit_node 写一句短结果。不要使用 shell。'
        : baseRole === 'developer'
          ? `按本次任务完成指定节点。用户已确认的事实和限制优先，技能提供方法。用 glob 找文件，用 read_file 和 write_file 修改当前工作区的文本文件，不能碰 .ai-theater、.git、node_modules，${Array.isArray(node?.checks) && node.checks.length > 0 ? '列出的命令才可以 run_check，' : '本节点未配置检查命令，无需调用 run_check，'}必须用 edit_node 写一句结果，不要使用 shell。`
          : '按本次任务完成指定节点。用户已确认的事实和限制优先，技能提供方法。使用 edit_node 写回当前节点。作品字段只写作品，不写检索计划、过程说明或“接下来我将”。'
    const discoveredScripts = await discoverSkillScripts(roleDefinition, node?.context, skills, workerCwd)
    const skillScripts = discoveredScripts.scripts
    const workspaceScriptSkills = discoveredScripts.workspace
    const checksList = Array.isArray(node?.checks) ? node.checks : []
    const hasChecksTool = Boolean(roleDefinition?.tools.includes('run_check') && checksList.length > 0)
    const hasScriptTool = Boolean(roleDefinition?.tools.includes('run_skill_script') && skillScripts.length > 0)
    if (roleDefinition?.instructions) system += `\n${roleDefinition.instructions}`
    if (roleDefinition?.tools.some((tool) => ['read_file', 'run_check', 'run_skill_script', 'read_image'].includes(tool))) {
      system += `\n实际工作环境：${JSON.stringify(await workerEnvironment(workerCwd, { includeChecks: hasChecksTool }))}。文件工具只读写这个工作区；已列出的系统命令用于执行，不需要也不能用文件工具搜索其安装目录。`
    }
    if (hasChecksTool) system += `\n可用检查命令：${JSON.stringify(checksList)}。`
    if (hasScriptTool) {
      system += `\n可用技能脚本（通过 run_skill_script 调用）：${JSON.stringify(skillScripts)}。`
      if (workspaceScriptSkills.length) system += `\n工作区可执行技能（名称、说明、脚本）：${JSON.stringify(workspaceScriptSkills)}。需要方法时用 read_file 读取该技能的 SKILL.md，再用 run_skill_script 执行列出的脚本。`
    }
    if (teams.length) system += ' 团队是持久通信频道；有新事实或阻塞时才用 team_post 留言，不要逐条确认或互发“收到”。留言会给一个已有活会话的队友 steer 或 followup 一次，也可以启动一个其他来源都已完成的空闲队友；不会给已有活会话的队友再创建一个子智能体，也不会启动生产者尚未完成的队友。'
    system += '\n表达规范：无论卡片正文、页面标题、演示文案、汇总还是团队留言，都必须使用读出来就懂、具体有力的自然中文——禁用生造词、故弄玄虚的伪文学复合词、生硬直译词、碎片短句或内部流程标签；汇报先给一句明确结论，再分点写具体事实、关键选择和未验证项。'
    system += `\n本次 edit_node 只写入节点 ${subject.id}（${subject.title || subject.type}，${subject.type}）。不要写入其他节点。`
    const deadline = createExecutionDeadline(agentTimeoutMs(settings))
    executionDeadlines.add(deadline)
    const timeout = deadline.signal
    const external = cancels.get(generationKey(project.id, node.id, sessionId))
    const signal = execution.signalFor(project, external ? AbortSignal.any([timeout, external.signal]) : timeout)
    const runTarget = { sessionId, canvasCwd: cwd, projectId: project.id, project, node: subject, teams, speaker: node.title || '子智能体', agentId: node.id, read: () => null, role, cwd: workerCwd, workerPolicy, route, signal, executionController: external, active: true, routeOverride: Boolean(node.provider || node.model || node.thinking), context: cleanContextPolicy(node.context), runHash: nodeInputHash(project, node).hash, checks: checksList, skillScripts, sharedPrefix }
    let text = ''
    try {
      text = await childDraft(parentAgent(sessionId), packet, system, signal, runTarget)
    } catch (error) {
      return { ok: false, error: String(error?.message || error).slice(0, 400) || 'no-llm' }
    } finally {
      deadline.dispose()
      executionDeadlines.delete(deadline)
    }
    const transcript = text?.transcript || []
    const effort = text?.effort || route.reasoningEffort || ''
    const session = { sessionId: text?.sessionId || '', contextManifest: compiled.manifest, tools: runTarget.toolResults || [] }
    if (text?.error === 'child-fault') return { ok: false, error: 'child-fault', ...session }
    if (signal.aborted) return { ok: false, error: executionAbortMessage(signal), ...session }
    if (text?.error) return { ok: false, error: text.error, transcript, effort, ...session }
    if (text?.saved) {
      if (text.saved.prompt) applyCompiled(subject, text.saved)
      return { ok: true, ...text.saved, verdict: text.saved.verdict || 'revise', transcript, effort, ...session }
    }
    if (text?.text) text = text.text
    if (text && typeof text === 'object') return { ok: false, error: text.error || 'empty-output', transcript, effort, ...session }
    if (text == null) {
      if ((getAgentRole(role, project)?.tools || []).some((name) => ['write_file', 'run_check', 'git_read'].includes(name))) return fail('agent-runtime-required')
      return { ok: false, error: 'empty-output', transcript, effort, ...session }
    }
    const parsed = parseNodeDraft(text, subject.type, project)
    if (!parsed) return { ok: false, error: 'empty-output' }
    if (parsed.verdict && !parsed.body && !parsed.prompt) return { ok: true, verdict: parsed.verdict, ...session }
    if (parsed.body) return { ok: true, body: parsed.body, verdict: parsed.verdict || 'revise', ...session }
    applyCompiled(subject, parsed)
    return { ok: true, verdict: parsed.verdict || 'revise', prompt: parsed.prompt, ...session }
  }

  async function writeAgentTarget(project, agent, edge, data, db, checksums, readHash) {
    const target = project.nodes.find((item) => item.id === edge?.to)
    const declared = target ? resolveNodeType(target.type, project) : undefined
    const declaredExecutable = declared?.executable && typeof declared.executor === 'string' && declared.executor.length > 0
    const knownTarget = Boolean(target && declared) && (['text', 'config'].includes(declared.group) || declaredExecutable)
    if (!knownTarget) return fail('no-target')
    if (target.frozen) return { ok: true, skipped: true }
    const previouslyComplete = target.status === 'done'
    const beforeStamp = contentStamp(target)
    const activeRun = cancels.get(generationKey(project.id, agent.id, data.sessionId))
    const workflowId = execution.identity(project).workflowId
    const round = execution.identity(project).round
    const opened = await writeNode(db, project.id, target.id, (_project, live) => {
      if (live.status === 'done') { live.status = 'idle'; live.error = '' }
      return { ok: true }
    })
    if (!opened.ok) return opened
    let drafted = await draftNode(project, agent, db.cwd, data.sessionId, target, data.settings)
    if (!drafted.ok && (drafted.error === 'empty-output' || drafted.error === 'no-llm')) {
      const fresh = pickProject(await db.snapshot(), project.id)
      const liveTarget = fresh?.nodes.find((item) => item.id === target.id)
      const has = declared.group === 'text'
        ? String(liveTarget?.body || '').trim()
        : Boolean(String(liveTarget?.prompt || '').trim() || declared.group === 'config' && (hasOutputValue(liveTarget?.data) || hasOutputValue(liveTarget?.output)))
      if (liveTarget && has && contentStamp(liveTarget) !== beforeStamp) {
        drafted = { ...drafted, ok: true, body: liveTarget.body, prompt: liveTarget.prompt, verdict: 'revise' }
      }
    }
    if (drafted.ok && project.workflow?.enabled && project.workflow.mode === 'loop' && declared.group === 'text'
      && !hasOutputValue(drafted.body || target.body) && !hasOutputValue(target.output)) {
      drafted = { ...drafted, ok: false, error: 'empty-output' }
    }
    await writeNode(db, project.id, agent.id, (_project, live) => {
      if (activeRun?.signal.aborted) drafted = { ...drafted, ok: false, error: 'aborted' }
      if (!drafted.transcript?.length && !drafted.effort && !drafted.sessionId) return { ok: true }
      const runs = Array.isArray(live.runs) ? live.runs.slice(-199) : []
      const previousTargetRun = [...runs].reverse().find((run) => run?.targetId === target.id)
      const recoveredFrom = drafted.ok && previousTargetRun?.error === 'child-fault' ? 'child-fault' : ''
      runs.push({
        at: new Date().toISOString(),
        targetId: target.id,
        targetTitle: target.title || '',
        effort: drafted.effort || '',
        skills: skillNamesOn(project, agent),
        sessionId: drafted.sessionId || '',
        workflowId,
        round,
        status: drafted.ok ? 'done' : 'error',
        error: drafted.ok ? '' : drafted.error || 'failed',
        tools: drafted.tools || [],
        contextManifest: drafted.contextManifest,
        messages: drafted.transcript || [],
        ...(recoveredFrom ? { recoveredFrom } : {}),
      })
      live.runs = runs
      return { ok: true }
    })
    if (!drafted.ok) {
      if (drafted.error === 'aborted') return { ok: false, error: 'aborted' }
      const failed = await writeNode(db, project.id, target.id, (_project, live) => {
        live.attempts = nextAttempt(live.attempts)
        live.status = 'error'
        live.error = drafted.error
        return { ok: true }
      })
      return failed.skipped ? failed : fail(drafted.error)
    }
    const verdict = drafted.verdict || (drafted.body || drafted.prompt || drafted.data || drafted.output ? 'revise' : 'unchanged')
    return writeNode(db, project.id, target.id, async (liveProject, live, canvas) => {
      if (activeRun?.signal.aborted) {
        live.status = 'idle'
        live.error = ''
        return fail('aborted')
      }
      if (drafted.body) {
        live.body = drafted.body
        stampSavedText(live, drafted.sessionId)
        live.status = 'done'
        live.error = ''
        live.slots = scriptSlots(live.body)
      }
      if (drafted.prompt) {
        live.prompt = drafted.prompt
        stampSavedText(live, drafted.sessionId)
      }
      const structuredData = isPlainRecord(drafted.data) ? drafted.data : null
      const structuredOutput = isPlainRecord(drafted.output) ? drafted.output : null
      if (structuredData) {
        const mergedData = { ...(isPlainRecord(live.data) ? live.data : {}), ...structuredData }
        const liveDefinition = resolveNodeType(live.type, liveProject)
        const checked = liveDefinition?.configFields?.length ? validateDeclarativeConfig(liveDefinition, mergedData, { applyDefaults: false }) : null
        live.data = checked?.ok ? checked.value : mergedData
      }
      if (structuredOutput) live.output = { ...(isPlainRecord(live.output) ? live.output : {}), ...structuredOutput }
      const wroteStructured = Boolean(structuredData || structuredOutput)
      if (wroteStructured) stampSavedText(live, drafted.sessionId)
      const currentEdge = liveProject.edges.find((item) => item.id === edge.id)
      const attemptBudget = clampRetry(canvas?.autoRetry ?? canvas?.settings?.autoRetry)
      const settled = settleWriteBack(currentEdge || edge, readHash, beforeStamp, contentStamp(live), verdict, attemptBudget)
      if (currentEdge) Object.assign(currentEdge, { selfStamp: settled.selfStamp, loopCount: settled.loopCount, verdict: settled.verdict, readHash, sourceStamp: sourceStampOf(liveProject, agent.id) })
      live.review = settled.review
      live.inputHash = nodeInputHash(liveProject, live, checksums).hash
      if (live.status !== 'generating') {
        live.status = drafted.body || wroteStructured && resolveNodeType(live.type, liveProject)?.group !== 'text' || live.media || live.body || live.prompt || previouslyComplete && ['pass', 'unchanged'].includes(verdict) ? 'done' : live.status
        if (live.status === 'done') { live.attempts = 0; live.error = '' }
      }
      if (currentEdge && finishedOutput(live, liveProject, agent.id)) {
        currentEdge.targetHash = targetInputHash(liveProject, liveProject.nodes.find((node) => node.id === agent.id), live.id, checksums)
      }
      if (contentStamp(live) !== beforeStamp) await cancelRunningDownstream(liveProject, [live.id], data.sessionId, true)
      return { ok: true, pending: live.status === 'generating' }
    })
  }

  async function runAgentNode(project, agent, data, db, checksums) {
    const prepared = await writeNode(db, project.id, agent.id, async (liveProject, live) => {
      await attachSkills(liveProject, live, data.settings, db.cwd, execution.policy(liveProject).fixedSkills)
      return { ok: true }
    })
    if (!prepared.ok) return prepared
    if (prepared.ok && prepared.project) {
      project = prepared.project
      agent = project.nodes.find((item) => item.id === agent.id) || agent
      checksums = await skillChecksums(project, db.cwd)
    }
    const targets = (project.edges || []).filter((item) => item.role === 'target' && item.from === agent.id)
    if (agent.dispatch === 'split' && !agent.templateId && targets.length > 1) {
      return writeNode(db, project.id, agent.id, (liveProject, live) => {
        const split = splitAgentNodes(liveProject, live.id)
        liveProject.nodes = split.project.nodes
        liveProject.edges = split.project.edges
        const writer = liveProject.nodes.find((item) => item.id === live.id)
        if (writer) {
          writer.status = 'done'
          writer.error = ''
        }
        return { ok: true }
      })
    }
    const readHash = nodeInputHash(project, agent, checksums).hash
    const edges = openTargetEdges(project, agent, checksums, data.autoRetry)
    if (!edges.length) {
      return writeNode(db, project.id, agent.id, (liveProject, live) => {
        const spawned = (liveProject.nodes || []).some((node) => node.templateId === live.id)
        const liveTargets = (liveProject.edges || []).filter((item) => item.role === 'target' && item.from === live.id)
        if (spawned) {
          live.status = 'done'
          live.error = ''
          return { ok: true }
        }
        if (!liveTargets.length) {
          live.status = 'error'
          live.error = 'no-target'
          return fail('no-target')
        }
        if (pendingTargetEdges(liveProject, live, checksums).length) {
          live.status = 'idle'
          return { ok: true, pending: true }
        }
        live.status = 'done'
        live.error = ''
        return { ok: true }
      })
    }
    const activeTargets = new Set(edges.map((edge) => edge.to))
    await cancelRunningDownstream(project, [agent.id], data.sessionId, true, activeTargets)
    await writeNode(db, project.id, agent.id, (_project, live) => {
      live.status = 'generating'
      live.error = ''
      live.lastRequest = { ...(live.lastRequest || {}), at: Date.now() }
      return { ok: true }
    })
    if (await cancelRunningDownstream(project, [agent.id], data.sessionId, false, activeTargets)) await db.update(() => {})
    const results = []
    let pending = [...edges]
    while (pending.length) {
      const latest = pickProject(await db.snapshot(), project.id)
      const writer = latest?.nodes.find((node) => node.id === agent.id)
      if (!writer || writer.frozen || cancels.get(generationKey(project.id, agent.id, data.sessionId))?.signal.aborted) {
        results.push(fail('aborted'))
        break
      }
      pending = pending.filter((edge) => !latest.nodes.find((node) => node.id === edge.to)?.frozen)
      const ready = pending.filter((edge) => targetWriteReady(latest, writer.id, edge.to, checksums, pending.map((item) => item.to), data.autoRetry))
        .map((edge, index) => ({ edge, index }))
        .sort((left, right) => (right.edge.priority || 0) - (left.edge.priority || 0) || left.index - right.index)
        .map((item) => item.edge)
      if (!ready.length) break
      const reuseSession = cleanContextPolicy(writer.context).session === 'reuse'
      const distinctPriorities = ready.length > 1 && new Set(ready.map((edge) => edge.priority || 0)).size > 1
      const batch = reuseSession ? [ready[0]] : distinctPriorities ? ready.filter((edge) => (edge.priority || 0) === (ready[0].priority || 0)) : ready
      const batchResults = await Promise.all(batch.map((edge) => writeAgentTarget(latest, writer, edge, data, db, checksums, readHash)))
      results.push(...batchResults)
      if (batchResults.some((item) => item?.error === 'aborted')) break
      if (batchResults.some((item) => item?.ok === false && !item.skipped && classifyNodeError(item.error || item.detail).haltCanvas)) break
      pending = pending.filter((edge) => !batch.includes(edge))
    }
    if (results.length && results.every((item) => item?.error === 'aborted')) {
      return writeNode(db, project.id, agent.id, (_project, live) => {
        live.status = 'idle'
        live.error = ''
        return { ok: false, error: 'aborted' }
      })
    }
    const failed = results.find((item) => item?.ok === false && !item.skipped)
    return writeNode(db, project.id, agent.id, (liveProject, live) => {
      const afterHash = nodeInputHash(liveProject, live, checksums).hash
      live.inputHash = afterHash
      if (!failed) adoptRunHash(liveProject.edges, live.id, readHash, afterHash)
      live.attempts = failed ? nextAttempt(live.attempts) : 0
      live.status = failed ? 'error' : pending.length ? 'idle' : 'done'
      live.error = failed ? (failed.detail || failed.error || 'gateway') : ''
      return failed || { ok: true, pending: results.some((item) => item?.pending) }
    })
  }

  function upstreamSourceBody(project, node) {
    const { manifest } = compileAgentContext(project, node)
    const sources = new Map(manifest.sources.map((source) => [source.id, source]))
    const previous = new Map(roundFeedbackInputs(project, new Set([node.id]), manifest.policy, manifest.subscriptions).map((value) => [value.id, value]))
    for (const edge of project.edges) {
      if (edge.to !== node.id) continue
      let body
      if (edge.role === 'source' && sources.has(edge.from)) {
        const source = project.nodes.find((item) => item.id === edge.from)
        body = source.type === 'agent' ? artifactSlots(project, source).filter((slot) => sources.get(source.id).slotIds.includes(slot.id)).map((slot) => slot.text).join('\n') : subscribedBody(source, manifest.subscriptions)
      } else if (edge.role === 'feedback') {
        const source = previous.get(edge.from)
        body = source?.artifacts?.map((slot) => slot.text).join('\n') ?? source?.body
      }
      if (body?.trim()) return body.trim()
    }
    return ''
  }

  async function runReadyNode(project, node, data, db, checksums) {
    const definition = resolveNodeType(node.type, project)
    if (!definition) return fail('unknown-node-type', node.type)
    const executor = extensions.nodeExecutor?.(node.type, project)
    if (executor) {
      const inputHash = nodeInputHash(project, node, checksums).hash
      await cancelRunningDownstream(project, [node.id], data.sessionId, true)
      const opened = await writeNode(db, project.id, node.id, (_project, live) => {
        live.status = 'generating'
        live.error = ''
        return { ok: true }
      })
      if (!opened.ok) return opened
      if (opened.project && await cancelRunningDownstream(opened.project, [node.id], data.sessionId, false)) await db.update(() => {})
      const controller = cancels.get(generationKey(project.id, node.id, data.sessionId))
      const scriptTimeoutMs = Number.isFinite(definition.script?.timeoutSec) ? definition.script.timeoutSec * 1000 + 10000 : 0
      const deadline = createExecutionDeadline(Math.max(agentTimeoutMs(data.settings), scriptTimeoutMs))
      executionDeadlines.add(deadline)
      const signal = execution.signalFor(project, AbortSignal.any([deadline.signal, ...(controller ? [controller.signal] : [])]))
      try {
        const context = compileAgentContext(project, node, await skillBodiesFor(project, node, db.cwd))
        const execute = () => retainExecution(controller, Promise.resolve().then(() => executor({ node: structuredClone(node), project: structuredClone(project), context, signal, cwd: db.cwd, sessionId: data.sessionId })))
        const result = execution.transactionalExecutor(project, node) ? await execute() : await withAbort(execute, signal)
        if (result?.ok !== true) throw Object.assign(new Error(result?.detail || result?.error || 'executor-failed'), { code: result?.error || 'executor-failed' })
        if (result.data != null && typeof result.data !== 'object') throw new Error('executor-data-object-required')
        const isSkillScript = definition.executor === 'skill-script'
        let nextData = isSkillScript && isPlainRecord(result.data) ? cloneJson(result.data) : undefined
        let nextOutput = isSkillScript
          ? (isPlainRecord(result.output) ? cleanNodeData(result.output) : undefined)
          : (result.data == null ? undefined : cleanNodeData(result.data))
        let publishedMedia = null
        if (isSkillScript || (definition.card?.fields || []).some((field) => field?.display === 'media' || field?.display === 'image')) {
          const published = await publishDeclaredMedia(store, definition, nextData, nextOutput, db.cwd)
          if (!published.ok) throw Object.assign(new Error(published.detail || published.error || 'bad-artifact-media'), { code: published.error || 'bad-artifact-media' })
          if (published.data !== undefined) nextData = published.data
          if (published.output !== undefined) nextOutput = published.output
          if (published.media) publishedMedia = published.media
        }
        if (project.workflow?.enabled && project.workflow.mode === 'loop' && needsGraphValue(project, node)
          && !hasOutputValue(result.body) && !hasOutputValue(nextOutput) && !hasOutputValue(nextData)) {
          throw Object.assign(new Error('empty-output'), { code: 'empty-output' })
        }
        signal.throwIfAborted()
        return writeNode(db, project.id, node.id, (liveProject, live) => {
          if (cancels.get(generationKey(project.id, node.id, data.sessionId)) !== controller) return fail('aborted')
          if (signal.aborted || nodeInputHash(liveProject, live, checksums).hash !== inputHash) {
            live.status = 'idle'
            live.error = ''
            return fail('aborted')
          }
          if (typeof result.body === 'string') live.body = result.body
          if (typeof result.prompt === 'string') live.prompt = result.prompt
          if (result.media && typeof result.media === 'object') live.media = cleanMedia(result.media)
          else if (publishedMedia) live.media = cleanMedia(publishedMedia)
          if (result.poster && typeof result.poster === 'object') live.poster = cleanMedia(result.poster)
          if (Array.isArray(result.images)) live.images = result.images.map((item) => cleanMedia(item)).filter(Boolean)
          if (nextData !== undefined) live.data = nextData
          if (nextOutput !== undefined) live.output = nextOutput
          live.status = 'done'
          live.error = ''
          live.attempts = 0
          live.inputHash = nodeInputHash(liveProject, live, checksums).hash
          return { ok: true }
        })
      } catch (error) {
        return writeNode(db, project.id, node.id, (_project, live) => {
          if (cancels.get(generationKey(project.id, node.id, data.sessionId)) !== controller) return fail('aborted')
          live.status = signal.aborted && signal.reason?.name !== 'TimeoutError' ? 'idle' : 'error'
          live.error = retryBlocked({ error: error?.code }) ? error.code : String(error?.message || error).slice(0, 800)
          if (live.status === 'idle') { live.error = ''; return fail('aborted') }
          live.attempts = nextAttempt(live.attempts)
          return fail(error?.code || 'executor', String(error?.message || error).slice(0, 800))
        })
      } finally {
        deadline.dispose()
        executionDeadlines.delete(deadline)
      }
    }
    if (definition.executor === 'upstream-text') {
      return writeNode(db, project.id, node.id, (liveProject, live) => {
        const body = upstreamSourceBody(liveProject, live)
        if (!body) {
          live.status = 'idle'
          live.error = ''
          live.inputHash = nodeInputHash(liveProject, live, checksums).hash
          return { ok: true, skipped: true }
        }
        live.body = body
        live.status = 'done'
        live.error = ''
        live.attempts = 0
        live.inputHash = nodeInputHash(liveProject, live, checksums).hash
        return { ok: true }
      })
    }

    if (!definition.executable) {
      return writeNode(db, project.id, node.id, (_project, live) => {
        live.attempts = nextAttempt(live.attempts)
        live.status = 'error'
        live.error = 'not-executable'
        return fail('not-executable')
      })
    }
    if (!['text', 'agent', ''].includes(definition.executor)) {
      return writeNode(db, project.id, node.id, (_project, live) => {
        live.attempts = nextAttempt(live.attempts)
        live.status = 'error'
        live.error = 'executor-required'
        return fail('executor-required', definition.executor)
      })
    }
    const writer = node.type === 'agent' ? node : writerAgent(project, node.id)
    if (writer?.type === 'agent') return runAgentNode(project, writer, data, db, checksums)
    if (definition.group === 'config') return { ok: true }
    const prepared = await writeNode(db, project.id, node.id, async (liveProject, live) => {
      await attachSkills(liveProject, live, data.settings, db.cwd, execution.policy(liveProject).fixedSkills)
      return { ok: true }
    })
    if (!prepared.ok) return prepared
    let current = prepared.project.nodes.find((item) => item.id === node.id)
    project = prepared.project
    if (!current) return fail('no-node')
    const drafted = await draftNode(project, current, db.cwd, data.sessionId, null, data.settings)
    if (!drafted.ok) {
      return writeNode(db, project.id, node.id, (_project, live) => {
        if (drafted.error === 'aborted') {
          live.status = 'idle'
          live.error = ''
          return fail('aborted')
        }
        live.attempts = nextAttempt(live.attempts)
        live.status = 'error'
        live.error = drafted.error
        return fail(drafted.error)
      })
    }
    if (definition.group === 'text' && !drafted.body) return fail('empty-output')
    if (drafted.body) {
      return writeNode(db, project.id, node.id, (liveProject, live) => {
        if (cancels.get(generationKey(project.id, node.id, data.sessionId))?.signal.aborted) {
          live.status = 'idle'
          live.error = ''
          return fail('aborted')
        }
        live.body = drafted.body
        stampSavedText(live, drafted.sessionId)
        live.status = 'done'
        live.error = ''
        live.slots = scriptSlots(live.body)
        live.inputHash = nodeInputHash(liveProject, live, checksums).hash
        return { ok: true }
      })
    }
    const plan = planGeneration(project, current)
    if (!plan.ok) {
      return writeNode(db, project.id, node.id, (_project, live) => {
        live.attempts = nextAttempt(live.attempts)
        live.status = 'error'
        live.error = plan.error
        return fail(plan.error)
      })
    }
    await cancelRunningDownstream(project, [node.id], data.sessionId, true)
    const begun = await writeNode(db, project.id, node.id, async (liveProject, live) => {
      live.prompt = current.prompt
      if (typeof drafted.sessionId === 'string' && drafted.sessionId.length > 0) stampSavedText(live, drafted.sessionId)
      live.cards = current.cards
      live.subscribe = current.subscribe
      await cancelRunningDownstream(liveProject, [live.id], data.sessionId, true)
      live.status = 'generating'
      live.error = ''
      live.lastRequest = { endpoint: plan.endpoint, prompt: plan.prompt, at: Date.now() }
      return { ok: true }
    })
    if (!begun.ok) return begun
    if (begun.project && await cancelRunningDownstream(begun.project, [node.id], data.sessionId, false)) await db.update(() => {})
    const external = cancels.get(generationKey(project.id, node.id, data.sessionId))
    const signal = execution.signalFor(project, AbortSignal.any([AbortSignal.timeout(180000), ...(external ? [external.signal] : [])]))
    try {
      const result = await withAbort(() => generateText(ctx, current, plan.prompt, signal), signal)
      if (!result.ok) {
        return writeNode(db, project.id, node.id, (_liveProject, live) => {
          live.attempts = nextAttempt(live.attempts)
          live.status = 'error'
          live.error = result.detail || result.error
          return { ...result, ok: false }
        })
      }
      return writeNode(db, project.id, node.id, (liveProject, live) => {
        signal.throwIfAborted()
        live.body = result.text
        live.provider = result.provider
        live.model = result.model
        live.status = 'done'
        live.error = ''
        live.slots = scriptSlots(live.body)
        live.inputHash = nodeInputHash(liveProject, live, checksums).hash
        live.attempts = 0
        return { ok: true, pending: false }
      })
    } catch (error) {
      const message = String(error?.message || error).slice(0, 800)
      return writeNode(db, project.id, node.id, (_liveProject, live) => {
        if (signal.aborted && signal.reason?.name !== 'TimeoutError') {
          live.status = 'idle'
          live.error = ''
          return fail('aborted')
        }
        live.attempts = nextAttempt(live.attempts)
        live.status = 'error'
        live.error = message
        return fail(error?.code || 'gateway', message)
      })
    }
  }

  return { resolveDraftRoute, draftNode, writeAgentTarget, runAgentNode, upstreamSourceBody, runReadyNode }
}
