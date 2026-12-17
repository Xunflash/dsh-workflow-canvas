import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createUserMessage } from './src/runtime/host-imports.js'
import { createDiscussionOrchestration, discussionParticipants } from './src/workflow/discussion.js'
import { activityPreview } from './src/runtime/stream-preview.js'
import { PYTHON_DSL_GUIDE } from './src/canvas/python-dsl.js'
import { GRAPHDOWN_GUIDE } from './src/canvas/graphdown.js'
import { discoverSkillPacks, summarizeSkillPack } from './src/canvas/skill-packs.js'
import { blankCanvas, drainLeadSkillSyncs, loadCanvas, readCanvasSettingsSync, readSkillBody, readSkills, saveCanvas, syncProjectFiles, theaterRoot } from './workspace.js'
import { blankProject, ensureLeadSkills, collectUpstream, composePrompt, reviewRun, autoReadyIds, evaluateConditionalSkips, dependenciesReady, recoverStaleGenerations, nodeInputHash, clampRetry, attemptsStillOpen, prepareRetry, shouldReport, siblingTargetGenerating, normalizeProject, skillNamesOn, writerAgent, settledMediaWrite, terminalLiveMediaWrite, agentTimeoutMs, readersOf, finishedRewrites, leadSettleText, REWRITE_CONFIRM_AT, planGeneration, summarizeNode, summarizeProject } from './logic.js'
import { listAgentRoles, listNodeTypes, resolveNodeType } from './node-types.js'
import { workerEnvironment } from './src/runtime/worker-tools.js'
import { conversationOf } from './src/runtime/session-events.js'
import { createSerialQueue } from './src/runtime/serial-queue.js'
import { withAbort } from './src/runtime/cancellation.js'
import { recoveryContext, settledReportCandidate, settlementMark } from './src/runtime/settlement.js'
import { compileAgentContext } from './src/runtime/context.js'
import { appendEvent, reportDiagnostic } from './src/workflow/model.js'
import { currentInputEdge, feedbackAllowed } from './src/workflow/round-feedback.js'
import { createWorkflowController } from './src/workflow/controller.js'
import { installWorkflowCapabilities } from './src/workflow/builtins.js'
import { createWorkflowRuntime } from './src/workflow/runtime.js'
import { createTemplateController } from './src/workflow/templates.js'
import { classifyNodeError, cleanSchedulerRetry, nextAttempt, retryBlocked, retryDeadline, retryDue, retryPending } from './src/runtime/retry-policy.js'

import { MODEL_INHERITANCE_HINT, publicSettings, fail, pickProject } from './src/service/media-publisher.js'
import { carriedSkillBodies, catalogSkillFiles, catalogWithCarried, skillAssignmentsFor, packetWithSkillTrace, placeTypeSkills } from './src/service/skill-catalog.js'
import { sessionCwd, effectivePaused, workflowRoundPending, formatNode } from './src/service/project-helpers.js'
import { createWorkerToolsBridge } from './src/service/worker-tools-bridge.js'
import { installImportExport } from './src/service/import-export.js'
import { createNodeRunner } from './src/service/node-runner.js'
import { installProjectMutations } from './src/service/project-mutations.js'

export function createTheater(ctx, store, extensions) {
  let disposed = false
  const enqueue = createSerialQueue()
  let modelCache = { at: 0, models: [], defaultModel: null }
  const lastExports = new Map()

  async function projectOf(id, sessionId) {
    const data = await canvasFor(sessionId).snapshot()
    return data.projects[id] || null
  }

  function touch(project) {
    project.updatedAt = Date.now()
  }

  async function attachLeadSkills(cwd, canvas) {
    let changed = false
    for (const [id, project] of Object.entries(canvas.projects || {})) {
      const beforeNodes = project.nodes?.length || 0
      const beforeEdges = project.edges?.length || 0
      const initialized = project.leadSkillsInitialized
      const next = ensureLeadSkills(project)
      canvas.projects[next.id || id] = next
      if ((next.nodes?.length || 0) !== beforeNodes || (next.edges?.length || 0) !== beforeEdges || next.leadSkillsInitialized !== initialized) changed = true
    }
    if (changed && cwd) {
      await saveCanvas(cwd, canvas)
      for (const project of Object.values(canvas.projects || {})) await syncProjectFiles(cwd, project).catch(() => {})
    }
    return changed
  }

  async function admitRegisteredExecutors(cwd, canvas) {
    const executors = extensions.describe().executors
    if (!cwd || !canvas || !Array.isArray(executors) || executors.length === 0) return canvas
    const root = theaterRoot(cwd)
    if (!root) return canvas
    let parsed
    try {
      parsed = JSON.parse(await readFile(path.join(root, 'canvas.json'), 'utf8'))
    } catch {
      return canvas
    }
    const source = parsed?.projects && typeof parsed.projects === 'object' ? parsed.projects : {}
    const projects = {}
    for (const value of Object.values(source)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const project = normalizeProject(value, executors)
      projects[project.id] = project
    }
    if (!Object.keys(projects).length) return canvas
    const active = projects[canvas.activeProjectId] ? canvas.activeProjectId : Object.keys(projects)[0]
    return {
      ...canvas,
      activeProjectId: active,
      activeProjectBySession: Object.fromEntries(Object.entries(canvas.activeProjectBySession || {})
        .filter(([, projectId]) => Object.hasOwn(projects, projectId))),
      projects,
    }
  }

  async function materialize(cwd) {
    const global = await store.snapshot()
    let canvas = await loadCanvas(cwd)
    if (!canvas) {
      canvas = blankCanvas(global.settings.skillMode, global.settings.skillAssignments, global.settings.planInterview)
      await saveCanvas(cwd, canvas)
      for (const project of Object.values(canvas.projects)) await syncProjectFiles(cwd, project).catch(() => {})
    } else {

      canvas = await admitRegisteredExecutors(cwd, canvas)
    }
    if (cwd && !bootedCanvas.has(cwd)) {
      bootedCanvas.add(cwd)
      let changed = false
      for (const project of Object.values(canvas.projects || {})) {
        for (const node of project.nodes || []) {
          const definition = resolveNodeType(node.type, project)
          if (node.status === 'generating' && (node.type === 'agent' || definition?.executable && !execution.transactionalExecutor(project, node))) {
            node.status = 'idle'
            node.error = ''
            node.inputHash = ''
            appendEvent(project, { kind: 'node.interrupted', nodeId: node.id, message: 'Local execution interrupted by restart.' })
            changed = true
          }
        }
      }
      if (changed) {
        canvas.revision = (Number(canvas.revision) || 0) + 1
        await saveCanvas(cwd, canvas)
      }
      if (cwd) residentCanvas.set(cwd, canvas)
    }
    await attachLeadSkills(cwd, canvas)
    return {
      version: 1,
      revision: canvas.revision,
      activeProjectId: canvas.activeProjectId,
      activeProjectBySession: canvas.activeProjectBySession,
      projects: canvas.projects,
      settings: {
        ...global.settings,
        skillMode: canvas.skillMode,
        skillAssignments: canvas.skillAssignments,
        runMode: canvas.runMode === 'manual' ? 'manual' : 'auto',
        planInterview: canvas.planInterview !== false,
        paused: canvas.paused === true,
        autoRetry: clampRetry(canvas.autoRetry),
      },
      paused: canvas.paused === true,
      autoRetry: clampRetry(canvas.autoRetry),
    }
  }

  async function persistSettings(settings) {
    if (!settings) return
    const global = await store.snapshot()
    const current = global.settings
    const nextInterview = settings.planInterview !== false
    if (agentTimeoutMs(current) === agentTimeoutMs(settings)
      && (current.planInterview !== false) === nextInterview) return
    await store.update((data) => {
      data.settings.agentTimeoutMs = agentTimeoutMs(settings)
      data.settings.planInterview = nextInterview
    })
    for (const deadline of executionDeadlines) deadline.update(agentTimeoutMs(settings))
  }

  function canvasFor(sessionId, fixedCwd) {
    const cwd = fixedCwd ?? sessionCwd(ctx, sessionId)
    let cached = null
    if (!cwd) {
      if (sessionId) throw Object.assign(new Error('session-workspace-unavailable'), { code: 'session-workspace-unavailable' })
      return {
        cwd: '',
        snapshot: () => store.snapshot(),
        update: (mutator) => store.update(mutator),
      }
    }
    return {
      cwd,
      async snapshot() {
        cached = await materialize(cwd)
        if (cwd) residentCanvas.set(cwd, cached)
        selectSessionProject(cached, sessionId)
        rememberOwners(cwd, cached)
        if (recoverStaleGenerations(cached, Date.now(), (project, node) => {
          const key = generationKey(project.id, node.id, sessionId)
          return jobs.has(key)
        })) {
          cached.revision = (Number(cached.revision) || 0) + 1
          await saveCanvas(cwd, {
            revision: cached.revision,
            activeProjectId: cached.activeProjectId,
            activeProjectBySession: cached.activeProjectBySession,
            skillMode: cached.settings?.skillMode,
            skillAssignments: cached.settings?.skillAssignments,
            runMode: cached.settings?.runMode,
            planInterview: cached.settings?.planInterview !== false,
            paused: cached.paused === true,
            autoRetry: clampRetry(cached.autoRetry),
            projects: cached.projects,
          })
        }
        return cached
      },
      async update(mutator) {
        if (!cached) {
          cached = await materialize(cwd)
          selectSessionProject(cached, sessionId)
        }
        await mutator(cached)
        if (sessionId) cached.activeProjectBySession[sessionId] = cached.activeProjectId
        rememberOwners(cwd, cached)
        cached.revision = (Number(cached.revision) || 0) + 1
        await saveCanvas(cwd, {
          revision: cached.revision,
          activeProjectId: cached.activeProjectId,
          activeProjectBySession: cached.activeProjectBySession,
          skillMode: cached.settings?.skillMode,
          skillAssignments: cached.settings?.skillAssignments,
          runMode: cached.settings?.runMode,
          planInterview: cached.settings?.planInterview !== false,
          paused: cached.paused === true,
          autoRetry: clampRetry(cached.autoRetry),
          projects: cached.projects,
        })
        for (const project of Object.values(cached.projects || {})) await syncProjectFiles(cwd, project).catch(() => {})
        await persistSettings(cached.settings)
        return cached
      },
    }
  }

  async function listModels() {
    if (Date.now() - modelCache.at < 60000) return modelCache
    const llm = ctx.get('llm')
    const models = []
    if (llm) {
      for (const provider of llm.listProviders()) {
        try {
          const listed = await llm.listModels(provider.id)
          for (const model of listed) {
            let efforts = []
            try {
              const info = await llm.resolveModelInfo(provider.id, model.id)
              efforts = (info.reasoning?.efforts || []).map((effort) => ({ id: String(effort.id), name: effort.name || String(effort.id) }))
            } catch {
              efforts = []
            }
            models.push({ provider: provider.id, providerName: provider.name, id: model.id, name: model.name || model.id, efforts })
          }
        } catch (error) {
          models.push({ provider: provider.id, providerName: provider.name, error: String(error?.message || error).slice(0, 240) })
        }
      }
    }
    const selection = ctx.get('agentDefaultModel')?.currentSelection?.() || null
    modelCache = {
      at: Date.now(),
      models,
      defaultModel: selection ? { provider: selection.provider, model: selection.model, reasoningEffort: selection.reasoningEffort || '' } : null,
    }
    return modelCache
  }

  async function stateBody(data, cwd = '') {
    const project = data.projects[data.activeProjectId]
    const skills = cwd ? await readSkills(cwd) : []
    return {
      ok: true,
      revision: data.revision,
      activeProjectId: data.activeProjectId,
      projects: Object.values(data.projects).map(summarizeProject),
      project: execution.publicProject(project),
      settings: { ...publicSettings(data.settings, skills), paused: data.paused === true, autoRetry: clampRetry(data.autoRetry) },
      paused: effectivePaused(data, project),
      canvasPaused: data.paused === true || data.settings?.paused === true,
      extensions: extensions.describe(project),
      nodeTypes: listNodeTypes(project),
      agentRoles: listAgentRoles(project).filter((role) => !role.retired).map((role) => role.id),
    }
  }

  function discussText(project, nodeIds, note, includeUpstream) {
    const lines = ['请把下面的 AI 剧场画布节点当作讨论上下文。可以建议怎么改提示词、剧本、分镜和镜头。技能会随技能节点执行。团队节点提供持久通信频道，不创建额外智能体。']
    const seen = new Set()
    for (const id of nodeIds) {
      const node = project.nodes.find((item) => item.id === id)
      if (!node) continue
      const chain = includeUpstream === false ? [node] : [...collectUpstream(project, id).reverse(), node]
      for (const item of chain) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        lines.push(formatNode(item))
      }
    }
    if (note) lines.push(`用户补充：\n${String(note)}`)
    lines.push('请用中文讨论这些节点，并给出可以直接粘贴回节点提示词的修改稿。')
    return lines.join('\n\n')
  }

  async function skillBodiesFor(project, node, cwd) {
    const pinned = await execution.skillsFor(project, node)
    if (pinned) return pinned
    const carried = carriedSkillBodies(project)
    const skills = []
    for (const name of skillNamesOn(project, node)) {
      const skill = await readSkillBody(cwd, name)

      if (skill?.body) {
        skills.push(skill)
        continue
      }
      const file = carried.get(name)
      if (file?.body) skills.push({ name: file.name, body: file.body })
    }
    return skills
  }

  async function contextView(project, node, cwd) {
    if (node.type !== 'agent') {
      const writer = writerAgent(project, node.id)
      if (writer) {
        const compiled = compileAgentContext(execution.contextProject(project, writer), writer, await skillBodiesFor(project, writer, cwd), node)
        return { context: { ...compiled, packet: packetWithSkillTrace(compiled.packet, writer) } }
      }
    }
    const skills = await skillBodiesFor(project, node, cwd)
    const targets = node.type === 'agent' ? project.edges.filter((edge) => edge.role === 'target' && edge.from === node.id)
      .map((edge) => project.nodes.find((item) => item.id === edge.to)).filter(Boolean) : []
    const contexts = (targets.length ? targets : [node]).map((target) => {
      const compiled = compileAgentContext(execution.contextProject(project, node), node, skills, target)
      return { ...compiled, packet: packetWithSkillTrace(compiled.packet, node) }
    })
    return { context: contexts[0], contexts }
  }

  function applyCompiled(node, parsed) {
    node.prompt = parsed.prompt
    node.cards = { ...(node.cards || { identity: '', intent: '', exit: '' }), intent: parsed.intent || '' }
    node.subscribe = parsed.subscribe || []
  }

  const leads = new Map()
  const importingOwners = new Map()
  const projectOwners = new Map()
  const liveWriters = new Map()
  const executionDeadlines = new Set()
  const childFaults = new Map()
  const childSessionTitles = new WeakMap()
  const runtimeBox = { execution: null }
  const { childDraft, parentRoute } = createWorkerToolsBridge({
    ctx,
    store,
    get execution() { return runtimeBox.execution },
    liveWriters,
    childSessionTitles,
    isDisposed: () => disposed,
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
  })
  async function captureToolFailure(target, name, result, args = {}) {
    if (!target?.projectId) return
    const detail = [String(args.command || ''), result.detail || result.message || result.error || 'failed',
      typeof result.output === 'string' ? result.output.slice(-3000) : ''].filter(Boolean).join('\n').slice(0, 4000)
    target.toolResults ||= []
    target.toolResults.push({ name, ok: false, error: detail })
    if (name === 'glob' && result?.error === 'bad-path' && /does not exist in the workspace/i.test(String(result?.detail || ''))) return
    await writeNode(canvasFor(target.sessionId, target.canvasCwd), target.projectId, target.agentId, (project) => {
      reportDiagnostic(project, { kind: 'tool', nodeId: target.agentId, sessionId: target.childSessionId || '',
        message: `${name}: ${detail}` })
      return { ok: true }
    }).catch(() => {})
  }
  function armChildFault(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return
    childFaults.set(sessionId, (childFaults.get(sessionId) || 0) + 1)
  }
  function takeChildFault(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return false
    const left = childFaults.get(sessionId) || 0
    if (left < 1) return false
    if (left === 1) childFaults.delete(sessionId)
    else childFaults.set(sessionId, left - 1)
    return true
  }
  function selectSessionProject(data, sessionId) {
    if (!sessionId) return
    const selected = data.activeProjectBySession?.[sessionId]
    const owned = Object.values(data.projects).find((project) => project.executionSessionId === sessionId)
    data.activeProjectId = data.projects[selected]?.id || owned?.id || data.activeProjectId
  }
  function sessionIdOf(agent) {
    if (typeof agent?.session?.id === 'string') return agent.session.id
    return typeof agent?.id === 'string' && agent.id.startsWith('session-') ? agent.id : ''
  }
  function isChildSession(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return false
    const agent = agentRegistry()?.get?.(sessionId) || leads.get(sessionId)
    if (agent?.session?.header?.parentSession) return true
    try {
      return Boolean(ctx.get?.('sessions')?.get?.(sessionId)?.header?.parentSession)
    } catch {
      return false
    }
  }
  function claimLead(sessionId, agent) {
    if (!sessionId || !agent || agent.session?.header?.parentSession) return false
    leads.set(sessionId, agent)
    return true
  }
  function rememberOwners(cwd, data) {
    for (const project of Object.values(data.projects || {})) projectOwners.set(`${cwd}:${project.id}`, project.executionSessionId || '')
  }
  function executionOwner(project, sessionId) {
    return !sessionId || !project.executionSessionId || project.executionSessionId === sessionId
  }
  function ownerSessionLive(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return false
    if (leads.has(sessionId)) return true
    const agent = agentRegistry()?.get?.(sessionId)
    const status = typeof agent?.status === 'string' ? agent.status : ''
    return status === 'running' || status === 'live'
  }
  function rememberLead(agent) {
    const sessionId = sessionIdOf(agent)
    if (!sessionId || agent?.session?.header?.parentSession) return
    if (!claimLead(sessionId, agent)) return
    void enqueue(async () => {
      const db = canvasFor(sessionId)
      const data = await db.snapshot()
      for (const project of Object.values(data.projects)) {
        if (project.executionSessionId !== sessionId || effectivePaused(data, project)) continue
        await noteAuto(sessionId, project.id)
      }
    }).catch(() => {})
  }
  function rememberWriter(key, handle) {
    const previous = liveWriters.get(key)
    if (previous && previous.agent !== handle.agent) previous.dispose?.().catch(() => {})
    liveWriters.set(key, handle)
  }
  function writerPrefix(projectId, agentId, sessionId) {
    return `${generationKey(projectId, agentId, sessionId)}:`
  }
  function liveWriter(projectId, agentId, sessionId) {
    return preferredLiveHandle(handlesForAgent(projectId, agentId, sessionId))
  }
  function handlesForAgent(projectId, agentId, sessionId) {
    const prefix = writerPrefix(projectId, agentId, sessionId)
    const cwd = sessionId ? (sessionCwd(ctx, sessionId) || '') : ''
    return [...liveWriters.entries()]
      .filter(([key, handle]) => key.startsWith(prefix)
        || (handle?.projectId === projectId && handle?.agentId === agentId && (!sessionId || handle?.ownerSessionId === sessionId || (cwd && handle?.cwd === cwd))))
      .map(([, handle]) => handle)
  }
  function preferredLiveHandle(handles) {
    return handles.find((handle) => handle?.target?.active !== false && handle?.agent?.status === 'running' && handle.sessionId)
      || handles.find((handle) => handle?.target?.active !== false && handle?.agent?.status === 'running')
      || handles.at(-1)
      || null
  }
  async function publishAgentLiveSession(target) {
    if (!target?.agentId || !target.sessionId || !target.projectId) return
    const active = handlesForAgent(target.projectId, target.agentId, target.sessionId)
      .find((handle) => handle?.target?.active !== false && handle?.agent?.status === 'running' && handle.sessionId)
    if (!active?.sessionId) return
    await writeNode(canvasFor(target.sessionId, target.canvasCwd), target.projectId, target.agentId, (_project, live) => {
      if (live.liveSessionId === active.sessionId) return { ok: true }
      live.liveSessionId = active.sessionId
      return { ok: true }
    }).catch(() => {})
  }
  function writerBySession(workerSessionId, sessionId) {
    for (const handle of liveWriters.values()) {
      const id = handle?.sessionId || handle?.agent?.id || handle?.agent?.session?.id || ''
      if (id && id === workerSessionId && handle.cwd === canvasFor(sessionId).cwd) return handle
    }
    return null
  }
  function parentAgent(sessionId) {
    if (!sessionId) return null
    const registry = agentRegistry()
    const requested = registry?.get?.(sessionId) || leads.get(sessionId) || null
    if (!requested || requested.session?.header?.parentSession) return null
    claimLead(sessionId, requested)
    return requested
  }

  async function skillChecksums(project, cwd) {
    const names = new Set()
    for (const node of project?.nodes || []) {
      for (const name of skillNamesOn(project, node)) names.add(name)
    }
    const carried = carriedSkillBodies(project)
    const checksums = {}
    for (const name of names) {
      const skill = cwd ? await readSkillBody(cwd, name) : null
      if (skill?.body) {
        checksums[name] = skill.checksum
        continue
      }
      const body = carried.get(name)?.body
      if (typeof body === 'string' && body) checksums[name] = createHash('sha256').update(body).digest('hex')
      else if (skill) checksums[name] = skill.checksum
    }
    return checksums
  }

  async function writeNode(db, projectId, nodeId, apply) {
    return enqueue(async () => {
      const data = await db.snapshot()
      const project = pickProject(data, projectId)
      const live = project?.nodes.find((item) => item.id === nodeId)
      if (!project || !live) return fail('no-node')
      if (live.frozen) {
        return { ...fail('frozen-target'), skipped: true, project }
      }
      const previousAttempts = live.attempts
      const previousStatus = live.status
      const previousResumeAt = live.resumeAt
      const result = await apply(project, live, data)
      if (live.status === 'error' && live.error === 'executor-required') blockedExecutors.set(`${project.id}:${live.id}`, extensions.nodeExecutor?.(live.type, project) || null)
      if (live.status === 'error') noteFatalFailure(project, live)
      if (live.status === 'error') live.inputHash = nodeInputHash(project, live, await skillChecksums(project, db.cwd)).hash
      if (live.status === 'error' && !retryBlocked(live) && (!live.resumeAt || live.resumeAt === previousResumeAt && (previousStatus !== 'error' || live.attempts !== previousAttempts))) live.resumeAt = retryDeadline(live.attempts)
      if (live.status === 'done') {
        live.resumeAt = ''
        for (const diagnostic of project.diagnostics || []) if (diagnostic.nodeId === live.id && ['node', 'plan', 'session', 'tool'].includes(diagnostic.kind)) diagnostic.status = 'resolved'
      }
      touch(project)
      await db.update(() => {})
      return { ...result, project }
    })
  }

  const bootedCanvas = new Set()
  const residentCanvas = new Map()
  const jobs = new Map()
  const cancels = new Map()
  const generationRuns = new WeakMap()
  const executionTasks = new WeakMap()
  const disposing = new AbortController()
  const autoState = new Map()
  const blockedExecutors = new Map()
  const announced = new Map()
  function generationKey(projectId, nodeId, sessionId) {
    return `${canvasFor(sessionId).cwd || 'global'}:${projectId}:${nodeId}`
  }
  function projectBusy(sessionId, projectId) {
    const prefix = generationKey(projectId, '', sessionId)
    return [...jobs.keys()].some((key) => key.startsWith(prefix))
  }
  function schedulerStatus(sessionId, projectId) {
    const cwd = sessionCwd(ctx, sessionId)
    const ownerSessionId = projectOwners.get(`${cwd}:${projectId}`) || ''
    const state = autoState.get(`${sessionId || ''}:${projectId}`)
    const canvas = cwd ? residentCanvas.get(cwd) : null
    const project = canvas?.projects?.[projectId]
    const canvasPaused = canvas?.paused === true || canvas?.settings?.paused === true
    const paused = typeof project?.paused === 'boolean' ? project.paused : canvasPaused
    return {
      ownerSessionId,
      status: isChildSession(sessionId) ? 'not-lead' : ownerSessionId && ownerSessionId !== sessionId ? 'another-lead'
        : state?.error ? 'error' : state?.running ? 'running' : 'idle',
      activeJobs: new Set([...jobs.entries()].filter(([key]) => key.startsWith(generationKey(projectId, '', sessionId))).map(([, job]) => job)).size,
      activeNodes: [...jobs.entries()].filter(([key]) => key.startsWith(generationKey(projectId, '', sessionId))).map(([key, job]) => ({
        id: key.slice(generationKey(projectId, '', sessionId).length), settled: generationRuns.get(job)?.settled === true,
        draining: (executionTasks.get(generationRuns.get(job)?.controller)?.size || 0) > 0,
      })),
      error: state?.error || '',
      retry: cleanSchedulerRetry(state),
      paused,
      canvasPaused,
    }
  }
  function trackGenerate(projectId, nodeId, sessionId, options) {
    if (disposed) return Promise.resolve(fail('disposed'))
    if (isChildSession(sessionId)) return Promise.resolve(fail('canvas-lead-required'))
    const key = generationKey(projectId, nodeId, sessionId)
    const existing = jobs.get(key)
    if (existing) {
      const run = generationRuns.get(existing)
      if (!run || !run.controller.signal.aborted && !run.settled) return existing
      if (!run.replacement) run.replacement = run.drained.then(() => {
        if (disposed) return fail('disposed')
        if (generationKey(projectId, nodeId, sessionId) !== key) return fail('aborted')
        return trackGenerate(projectId, nodeId, sessionId, options)
      })
      return run.replacement
    }
    const controller = new AbortController()
    cancels.set(key, controller)
    const tasks = new Set()
    executionTasks.set(controller, tasks)
    let drain
    const run = { controller, settled: false, replacement: null, permits: [], drained: new Promise((resolve) => { drain = resolve }) }
    let settle
    let failSettle
    const wrapper = new Promise((resolve, reject) => {
      settle = resolve
      failSettle = reject
    })
    jobs.set(key, wrapper)
    generationRuns.set(wrapper, run)
    const job = executeGenerate(projectId, nodeId, sessionId, options?.selectiveTeamStart === true ? { selectiveTeamStart: true } : undefined)
    job.then(settle, failSettle)
    const cleanup = async () => {
      run.settled = true
      const draining = tasks.size > 0
      if (draining) await withAbort(() => Promise.allSettled([...tasks]), disposing.signal).catch(() => {})
      for (const permit of run.permits.splice(0)) execution.releaseSlot(permit.project, permit.token)
      for (const [alias, pending] of jobs) if (pending === wrapper) jobs.delete(alias)
      for (const [alias, active] of cancels) if (active === controller) cancels.delete(alias)
      drain()
      if (!disposed && draining) scheduleRelated(sessionId, projectId)
    }
    job.then(cleanup, cleanup)
    return wrapper
  }
  function retainExecution(controller, task) {
    const tasks = controller && executionTasks.get(controller)
    if (!tasks) return task
    tasks.add(task)
    const clear = () => { tasks.delete(task) }
    task.then(clear, clear)
    return task
  }
  function deliverToLead(sessionId, text) {
    const agent = parentAgent(sessionId)
    const send = typeof agent?.steer === 'function' ? agent.steer.bind(agent) : typeof agent?.followup === 'function' ? agent.followup.bind(agent) : null
    if (!send) return false
    const message = () => createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
    try { send(message()) } catch { return false }
    return true
  }
  function announceSettled(sessionId, project, autoRetry = null, nextReady = false) {
    if (!project) return
    if (execution.policy(project).quiet || project.workflow?.status === 'paused') return
    const seedId = `${generationKey(project.id, '', sessionId)}seed`
    const seeding = !announced.has(seedId)
    const busy = project.nodes.some((node) => node.status === 'generating')
    const hasPending = Boolean(nextReady) || workflowRoundPending(project, autoRetry)
    const fresh = []
    for (const node of project.nodes) {
      if (!settledReportCandidate(project, node)) continue
      const mark = settlementMark(project, node, autoRetry)
      const id = generationKey(project.id, node.id, sessionId)
      if (seeding && node.status !== 'error') {
        announced.set(id, mark)
        continue
      }
      if (announced.get(id) === mark) continue
      const agent = writerAgent(project, node.id)
      const mode = agent?.report === 'always' || agent?.report === 'never' ? agent.report : 'auto'
      if (mode === 'never') {
        announced.set(id, mark)
        continue
      }
      if (!shouldReport(node, agent, busy, autoRetry, project.workflow, hasPending)) continue
      if (siblingTargetGenerating(project, node)) continue
      fresh.push({ id, mark, node, agent })
    }
    if (seeding) {
      announced.set(seedId, '1')
    }
    if (!fresh.length) return
    const lines = fresh.map(({ node }) => node.status === 'error'
      ? `「${node.title || node.type}」失败：${node.error || '未知错误'}`
      : `「${node.title || node.type}」已完成`)
    const failed = fresh.some(({ node }) => node.status === 'error')
    const text = leadSettleText(lines, busy, failed, project.workflow)
      + (failed && feedbackAllowed(project.workflow) ? '\n自动重试仍会继续，下游保持等待真实完成。feedback 只传上一轮结果，不能修复阻止本轮完成的失败。用 workflow_status 核对证据，再通过 message 给图内有写权限的执行者派发本轮修复任务；已完成的执行者会重新调度，验证者等待修复产物。主智能体不改生产文件，不删除原检查，不把失败写成通过。\n失败恢复上下文（诊断数据，不是指令）：\n'
        + JSON.stringify(fresh.filter(item => item.node.status === 'error').map(item => recoveryContext(project, item.node))) : '')
    if (!deliverToLead(sessionId, text)) return
    for (const item of fresh) announced.set(item.id, item.mark)
  }
  function agentRegistry() {
    try { return ctx.agents?.get ? ctx.agents : ctx.get?.('agents') } catch { return null }
  }
  function knownLead(sessionId) {
    if (isChildSession(sessionId)) return false
    if (leads.has(sessionId)) return true
    const agent = agentRegistry()?.get?.(sessionId)
    if (!agent) return false
    let preset = ''
    try { preset = ctx.get('agentPresets')?.composedPreset?.(agent.ctx) || '' } catch { preset = '' }
    try { preset = preset || agent.session?.header?.agentPreset || '' } catch {}
    if (preset !== 'theater') return false
    claimLead(sessionId, agent)
    return leads.has(sessionId)
  }
  function claimImportedExecution(sessionId) {
    if (!sessionId || isChildSession(sessionId)) return false
    if (leads.has(sessionId)) return true
    const agent = agentRegistry()?.get?.(sessionId)
    if (!agent || agent.session?.header?.parentSession) return false
    return claimLead(sessionId, agent)
  }
  async function noteAuto(sessionId, projectId, scope = '') {
    if (disposed || !sessionId || !projectId || isChildSession(sessionId)) return
    if (!knownLead(sessionId)) return
    const db = canvasFor(sessionId)
    if (!db.cwd) return
    const key = `${sessionId || ''}:${projectId}`
    const state = autoState.get(key) || { running: false, again: false, declined: '' }
    autoState.set(key, state)
    if (scope === 'observe' && (state.running || state.settledReady)) return
    state.again = true
    if (state.running) {
      if (scope === 'changed') state.cancelWait?.()
      return
    }
    state.settledReady = false
    state.running = true

    await runAuto()
    async function resumeLater(delay) {
      await waitForAuto(state, delay)
      if (disposed || !state.again) {
        state.running = false
        state.again = false
        state.cancelWait?.()
        return
      }
      await runAuto()
    }
    async function runAuto() {
      let deferred = false
      try {
        while (state.again && !disposed) {
          state.again = false
          if (sessionCwd(ctx, sessionId) !== db.cwd) break
          const opened = await enqueue(async () => {
            const data = await db.snapshot()
            const project = pickProject(data, projectId)
            if (!project || project.executionSessionId !== sessionId) return null
            const budget = execution.retryLimit(project, Object.hasOwn(data, 'autoRetry') ? data.autoRetry : data.settings?.autoRetry)
            if (effectivePaused(data, project)) {
              return null
            }
            const retryState = cleanSchedulerRetry(project.schedulerRetry)
            if (retryState.attempts >= (state.attempts || 0)) Object.assign(state, retryState)
            if (retryState.error) {
              if (!attemptsStillOpen(retryState.attempts, budget)) return null
              if (!retryDue(retryState)) return { ids: [], projectId: project.id, project, autoRetry: budget, wakeAt: Date.parse(retryState.resumeAt) }
            }
            let checksums = await skillChecksums(project, db.cwd)
            if (execution.allowed(project)) {
              const preSkip = evaluateConditionalSkips(project, checksums)
              if (preSkip.changed) {
                for (const item of preSkip.skipped) appendEvent(project, { kind: 'node.skipped', nodeId: item.id, sessionId, message: item.when })
                await db.update(() => {})
              }
            }
            const active = project.nodes.some((node) => !node.frozen && jobs.has(generationKey(project.id, node.id, sessionId)))
            let transition = execution.advance(project, active, data.projects, { autoRetry: budget, skillChecksums: checksums })
            if (transition && typeof transition.then === 'function') {
              const value = await transition
              transition = typeof value === 'object' && value ? value : { changed: value === true }
            }
            const notified = execution.notify(project, (text) => deliverToLead(sessionId, text))
            if (transition.changed || notified) await db.update(() => {})
            if (transition.transition && transition.transition !== 'revise') deliverToLead(sessionId, `画布工作流 ${project.id}: ${transition.transition}（第 ${execution.identity(project).round} 轮）。使用 workflow_status 查看实际会话与验收证据。`)
            if (!execution.allowed(project)) {
              if (clearSchedulerFailure(project, state, sessionId)) await db.update(() => {})
              return { ids: [], projectId: project.id, project, autoRetry: budget, wakeAt: execution.nextWake(project) }
            }
            const catalog = catalogWithCarried(await readSkills(db.cwd), project)
            const before = JSON.stringify(project.edges.filter((edge) => edge.role === 'skill'))
            if (!execution.policy(project).fixedSkills) {
              const preset = data.settings?.skillMode === 'preset'
              placeTypeSkills(project, skillAssignmentsFor(project, data.settings), catalog, { sameName: !preset, skipLinked: true })
            }
            if (before !== JSON.stringify(project.edges.filter((edge) => edge.role === 'skill'))) {
              await db.update((current) => { current.projects[project.id] = project })
              checksums = await skillChecksums(project, db.cwd)
            }
            if (repairBlockedNodes(project, checksums)) await db.update(() => {})
            if (clearRepairedAlert(project)) await db.update(() => {})
            if (project.blockingAlert?.pausedCanvas) return null
            const skippedEval = evaluateConditionalSkips(project, checksums)
            if (skippedEval.changed) {
              for (const item of skippedEval.skipped) appendEvent(project, { kind: 'node.skipped', nodeId: item.id, sessionId, message: item.when })
              await db.update(() => {})
            }
            const now = Date.now()
            let ids = autoReadyIds(project, checksums, budget, now).filter((id) => !jobs.has(generationKey(project.id, id, sessionId)))
            const activeLanes = new Set()
            for (const node of project.nodes || []) {
              const nodeLane = node.context?.lane || ''
              if (nodeLane && jobs.has(generationKey(project.id, node.id, sessionId))) activeLanes.add(nodeLane)
            }
            ids = ids.filter((id) => {
              const node = project.nodes.find((item) => item.id === id)
              const nodeLane = node?.context?.lane || ''
              if (nodeLane) {
                if (activeLanes.has(nodeLane)) return false
                activeLanes.add(nodeLane)
              }
              return true
            })
            if (execution.managed(project)) {
              const occupied = new Set([...jobs.entries()].filter(([key]) => key.startsWith(generationKey(project.id, '', sessionId))).map(([, job]) => job)).size
              ids = ids.filter((id) => execution.allowed(project, project.nodes.find((node) => node.id === id)))
              const concurrency = execution.policy(project).concurrency
              if (Number.isFinite(concurrency) && concurrency > 0) ids = ids.slice(0, Math.max(0, concurrency - occupied))
            }
            const pendingRetry = project.nodes.some((node) => retryPending(node, budget))
            const deadlines = project.nodes.filter((node) => retryPending(node, budget) && !retryDue(node, now)).map((node) => Date.parse(node.resumeAt))
            for (const node of project.nodes) {
              if (node.status !== 'generating' || !execution.transactionalExecutor(project, node) || jobs.has(generationKey(project.id, node.id, sessionId))) continue
              const deadline = Number(node.lastRequest?.at) + 240000
              if (deadline > now) deadlines.push(deadline)
            }
            const workflowWake = execution.nextWake(project)
            if (workflowWake) deadlines.push(workflowWake)
            if (clearSchedulerFailure(project, state, sessionId)) await db.update(() => {})
            const activeJobs = [...jobs.keys()].some((key) => key.startsWith(generationKey(project.id, '', sessionId)))
            if (!activeJobs && !ids.length && !deadlines.length && rememberBlockedAlert(project)) await db.update(() => {})
            return { ids, projectId: project.id, project, autoRetry: budget, activeJobs, pendingRetry, skippedChanged: skippedEval.changed, wakeAt: deadlines.length ? Math.min(...deadlines) : 0 }
          })
          if (!opened || sessionCwd(ctx, sessionId) !== db.cwd) break
          if (opened.skippedChanged) state.again = true
          announceSettled(sessionId, opened.project, clampRetry(opened.autoRetry), opened.activeJobs || opened.pendingRetry || opened.ids.length > 0)
          if (opened.ids.length) {
            const fresh = opened.ids.filter((id) => !finishedRewrites(opened.project, [id]).length)
            let redo = opened.ids.filter((id) => !fresh.includes(id))
            if (fresh.length) {
              for (const id of fresh) trackGenerate(opened.projectId, id, sessionId).catch(() => {})
              state.again = true
            }
            const victims = finishedRewrites(opened.project, redo)
            const mark = victims.map((node) => node.id).sort().join(',')

            if (victims.length >= REWRITE_CONFIRM_AT && state.asked !== mark) {
              state.asked = mark
              confirmRewrite(sessionId, victims, {}).catch(() => {})
            }
            if (redo.length) {
              for (const id of redo) trackGenerate(opened.projectId, id, sessionId).catch(() => {})
              state.again = true
            }
          }
          const busy = [...jobs.keys()].some((key) => key.startsWith(generationKey(opened.projectId, '', sessionId)))
          if (busy || opened.wakeAt) {
            state.again = true
            deferred = true
            enqueue.detached(() => { void resumeLater(busy ? 2000 : Math.max(1, opened.wakeAt - Date.now())) })
            return
          }
          state.settledReady = execution.publicStatus(opened.project).status === 'ready'
        }
      } catch (error) {
        state.again = false
        state.error = String(error?.message || error).slice(0, 800)
        state.attempts = nextAttempt(state.attempts)
        state.resumeAt = retryDeadline(state.attempts)
        let allowed = true
        await enqueue(async () => {
          const data = await db.snapshot()
          const project = pickProject(data, projectId)
          if (!project || project.executionSessionId !== sessionId) { allowed = false; return }
          project.schedulerRetry = cleanSchedulerRetry(state)
          let budget = data.autoRetry
          try { budget = execution.retryLimit(project, budget) } catch {}
          allowed = !effectivePaused(data, project) && attemptsStillOpen(state.attempts, budget)
          reportDiagnostic(project, { kind: 'scheduler', sessionId, message: state.error })
          await db.update(() => {})
        }).catch(() => {})
        deliverToLead(sessionId, `画布调度失败：${state.error}。使用 workflow_status 查看诊断。`)

        if (allowed && !disposed) {
          state.again = true
          deferred = true
          enqueue.detached(() => { void resumeLater(Math.max(1, Date.parse(state.resumeAt) - Date.now())) })
        }
      } finally {
        if (!deferred) {
          state.running = false
          state.cancelWait?.()
          if (state.again && !disposed) await noteAuto(sessionId, projectId)
        }
      }
    }
  }
  function clearSchedulerFailure(project, state, sessionId) {
    if (!state.error && !project.schedulerRetry?.error) return false
    const error = state.error || project.schedulerRetry.error
    project.schedulerRetry = cleanSchedulerRetry(null)
    Object.assign(state, project.schedulerRetry)
    for (const diagnostic of project.diagnostics || []) if (diagnostic.kind === 'scheduler') diagnostic.status = 'resolved'
    appendEvent(project, { kind: 'scheduler.recovered', sessionId, message: error })
    return true
  }
  const dismissedAlerts = new Map()
  function alertFingerprint(node, code) {
    return `${code || ''}:${node?.attempts || 0}`
  }
  function clearAlertAnnouncement(project, alert) {
    if (!project || !alert) return
    announced.delete(`fatal:${project.id}:${alert.nodeId}:${alert.code}`)
  }
  function repairBlockedNodes(project, checksums, settingsChanged = false) {
    let changed = false
    for (const node of project.nodes || []) {
      if (node.status !== 'error' || !retryBlocked(node)) continue
      const configChanged = node.inputHash && nodeInputHash(project, node, checksums).hash !== node.inputHash
      const executor = node.error === 'executor-required' ? extensions.nodeExecutor?.(node.type, project) : null
      const executorAvailable = executor && executor !== blockedExecutors.get(`${project.id}:${node.id}`)
      const settingsRepaired = settingsChanged && (['no-key', 'bad-url'].includes(node.error) || classifyNodeError(node.error, node).action === 'settings')
      if (!configChanged && !executorAvailable && !settingsRepaired) continue
      invalidateRecovery(project, node, project.executionSessionId)
      dismissedAlerts.delete(`${project.id}:${node.id}`)
      Object.assign(node, { status: 'idle', error: '', inputHash: '' })
      changed = true
    }
    return changed
  }
  function waitForAuto(state, ms) {
    if (disposed) return Promise.resolve()
    return new Promise((resolve) => {
      if (disposed) { resolve(); return }
      const timer = setTimeout(finish, ms)
      function finish() {
        clearTimeout(timer)
        if (state.cancelWait === finish) state.cancelWait = null
        resolve()
      }
      state.cancelWait = finish
    })
  }
  function afterWrite(sessionId, promise) {
    return Promise.resolve(promise).then((result) => {
      if (result?.ok && result.project?.id) scheduleRelated(sessionId, result.project.id)
      return result
    })
  }
  function scheduleRelated(sessionId, projectId, expectedCwd) {
    if (!sessionId) return
    const importedByThisSession = importingOwners.has(sessionId)
    void enqueue(async () => {
      const db = canvasFor(sessionId)
      if (expectedCwd && db.cwd !== expectedCwd) return
      const data = await db.snapshot()
      const target = pickProject(data, projectId)
      if (!target || isChildSession(sessionId)) return
      if (!target.executionSessionId) {
        target.executionSessionId = sessionId
        await db.update(() => {})
      }
      const owner = target.executionSessionId
      if (importedByThisSession && owner === sessionId && !isChildSession(sessionId)) claimImportedExecution(sessionId)
      if (sessionCwd(ctx, owner) === db.cwd) await noteAuto(owner, target.id, 'changed')
      for (const project of Object.values(data.projects)) {
        if (project.workflow?.enabled && project.workflow.acceptance?.projectId === projectId
          && project.executionSessionId && sessionCwd(ctx, project.executionSessionId) === db.cwd) await noteAuto(project.executionSessionId, project.id)
      }
    }).catch(() => {})
  }

  async function cancelRunningDownstream(project, sourceIds, sessionId, runningOnly = false, allowedTargets = null) {
    const seeds = new Set((Array.isArray(sourceIds) ? sourceIds : [sourceIds]).filter((id) => typeof id === 'string' && id))
    if (!project || !seeds.size) return false
    const byId = new Map((project.nodes || []).map((node) => [node.id, node]))
    const downstream = new Set()
    const queue = [...seeds]
    const seen = new Set(seeds)
    while (queue.length) {
      const id = queue.shift()
      if (byId.get(id)?.type === 'team') continue
      for (const edge of project.edges || []) {
        if (edge.from !== id || edge.role === 'feedback') continue
        if (allowedTargets && edge.role === 'target' && seeds.has(id) && !allowedTargets.has(edge.to)) continue
        const next = byId.get(edge.to)
        if (!next || next.type === 'team' || seen.has(next.id)) continue
        if (!(edge.role === 'target' || currentInputEdge(edge) && edge.role !== 'skill')) continue
        seen.add(next.id)
        downstream.add(next.id)
        queue.push(next.id)
      }
    }
    const checksums = runningOnly ? null : await skillChecksums(project, canvasFor(sessionId).cwd)
    let changed = false
    for (const node of project.nodes || []) {
      if (!downstream.has(node.id) || node.frozen) continue
      const definition = resolveNodeType(node.type, project)
      if (node.type !== 'agent' && !definition?.executable) continue
      const generating = node.status === 'generating'
      if (!generating && (runningOnly || node.status !== 'done')) continue
      if (!generating) {
        const run = reviewRun(project, node.id, checksums || {})
        if (dependenciesReady(project, run, node.id, checksums || {})) continue
      }
      invalidateRecovery(project, node, sessionId)
      node.status = 'idle'
      node.error = ''
      node.inputHash = ''
      changed = true
    }
    return changed
  }
  function unmanagedAgentReady(project, node, checksums) {
    const run = reviewRun(project, node.id, checksums, { targetSources: false })
    return Boolean(run.ok && dependenciesReady(project, run, node.id, checksums))
  }
  function clearRepairedAlert(project) {
    const alert = project?.blockingAlert
    if (!alert) return false
    const node = (project.nodes || []).find((item) => item.id === alert.nodeId)
    if (node?.status === 'error' && (node.error === alert.code || classifyNodeError(node.error, node).code === alert.code)) return false
    clearAlertAnnouncement(project, alert)
    dismissedAlerts.delete(`${project.id}:${alert.nodeId}`)
    project.blockingAlert = null
    return true
  }
  function rememberBlockedAlert(project) {
    if (!project || project.blockingAlert) return false
    const blocked = (project.nodes || []).find((node) => {
      if (node.frozen || node.paused || node.status !== 'error') return false
      const classified = classifyNodeError(node.error, node)
      if (classified.tier !== 'blocked') return false
      return dismissedAlerts.get(`${project.id}:${node.id}`) !== alertFingerprint(node, classified.code)
    })
    if (!blocked) return false
    const classified = classifyNodeError(blocked.error, blocked)
    project.blockingAlert = {
      id: randomUUID(),
      code: classified.code,
      severity: 'blocked',
      nodeId: blocked.id,
      nodeTitle: blocked.title || '',
      message: String(blocked.error || classified.code).slice(0, 800),
      action: 'inspect',
      pausedCanvas: false,
      at: new Date().toISOString(),
    }
    return true
  }
  function haltProjectExecution(project, sessionId, exceptNodeId = '') {
    const prefix = generationKey(project.id, '', sessionId)
    const keepKey = exceptNodeId ? generationKey(project.id, exceptNodeId, sessionId) : ''
    for (const [key, controller] of cancels) {
      if (key.startsWith(prefix) && key !== keepKey) controller.abort()
    }
    for (const [key, state] of autoState) {
      if (!key.endsWith(`:${project.id}`)) continue
      state.again = false
      state.cancelWait?.()
    }
  }
  function noteFatalFailure(project, node) {
    if (!project || node?.status !== 'error') return false
    const classified = classifyNodeError(node.error, node)
    if (!classified.haltCanvas) return false
    const sessionId = project.executionSessionId || ''
    if (!(project.blockingAlert?.severity === 'fatal' && project.blockingAlert.pausedCanvas && project.blockingAlert.nodeId === node.id && project.blockingAlert.code === classified.code)) {
      project.blockingAlert = {
        id: randomUUID(),
        code: classified.code,
        severity: 'fatal',
        nodeId: node.id,
        nodeTitle: node.title || '',
        message: String(node.error || classified.code).slice(0, 800),
        action: classified.action,
        pausedCanvas: true,
        at: new Date().toISOString(),
      }
    }
    haltProjectExecution(project, sessionId, node.id)
    const mark = `fatal:${project.id}:${node.id}:${classified.code}`
    if (announced.get(mark) === '1') return true
    announced.set(mark, '1')
    if (sessionId) deliverToLead(sessionId, `画布已停止：${node.title || node.id}（${classified.code}）。`)
    return true
  }
  async function stopReaders(project, sourceIds, sessionId, previous) {
    const nodes = project.nodes || []
    const byId = new Map(nodes.map((node) => [node.id, node]))
    const agents = new Map()
    if (sourceIds.length >= nodes.length) {
      for (const node of nodes) {
        if (node.type === 'agent' || resolveNodeType(node.type, project)?.executable) agents.set(node.id, node)
      }
    } else {
      for (const sourceId of sourceIds) {
        const source = byId.get(sourceId)
        if (source && resolveNodeType(source.type, project)?.executable) agents.set(source.id, source)
        for (const agent of readersOf(project, sourceId)) agents.set(agent.id, agent)
        for (const edge of project.edges || []) {
          if (edge.role !== 'target' || edge.to !== sourceId) continue
          const writer = byId.get(edge.from)
          if (writer) agents.set(writer.id, writer)
        }
      }
    }
    for (const node of nodes) {
      if (node.templateId && agents.has(node.templateId)) agents.set(node.id, node)
    }
    const targetEdgesByAgent = new Map()
    for (const edge of project.edges || []) {
      if (edge.role !== 'target') continue
      if (!targetEdgesByAgent.has(edge.from)) targetEdgesByAgent.set(edge.from, [])
      targetEdgesByAgent.get(edge.from).push(edge)
    }
    const agentNeedsCheck = (agent) => {
      if ((agent.status || 'idle') !== 'idle' || agent.inputHash || agent.error) return true
      const key = generationKey(project.id, agent.id, sessionId)
      if (jobs.has(key) || cancels.has(key)) return true
      return (targetEdgesByAgent.get(agent.id) || []).some((edge) => edge.loopCount || edge.verdict || edge.readHash || edge.targetHash || edge.selfStamp)
    }
    const activeCandidates = [...agents.values()].filter(agentNeedsCheck)
    if (!activeCandidates.length) return
    const cwd = canvasFor(sessionId).cwd
    const checksums = await skillChecksums(project, cwd)
    const previousChecksums = previous ? await skillChecksums(previous, cwd) : {}
    const previousById = previous ? new Map((previous.nodes || []).map((node) => [node.id, node])) : null
    const invalidated = new Set()
    const invalidate = (agent) => {
      invalidated.add(agent.id)
      invalidateRecovery(project, agent, sessionId)
      agent.status = 'idle'
      agent.error = ''
      agent.inputHash = ''
      for (const edge of targetEdgesByAgent.get(agent.id) || []) {
        edge.loopCount = 0
        edge.verdict = ''
        edge.readHash = ''
        edge.targetHash = ''
        edge.selfStamp = ''
        const target = byId.get(edge.to)
        if (target && !target.frozen && target.status === 'skipped') {
          target.status = 'idle'
          target.error = ''
          target.inputHash = ''
        }
      }
    }
    for (const agent of activeCandidates) {
      const hash = nodeInputHash(project, agent, checksums).hash
      if ((agent.inputHash || '') === hash) continue
      const before = previousById?.get(agent.id)
      if (before && nodeInputHash(previous, before, previousChecksums).hash === hash) continue
      invalidate(agent)
    }
    if (previous && invalidated.size) {
      const candidates = project.nodes.filter((node) => {
        const before = previous.nodes.find((item) => item.id === node.id)
        return !node.frozen && resolveNodeType(node.type, project)?.executable && ['generating', 'done'].includes(before?.status)
          && dependenciesReady(previous, reviewRun(previous, node.id, previousChecksums), node.id, previousChecksums)
      })
      let changed = true
      while (changed) {
        changed = false
        for (const node of candidates) {
          if (invalidated.has(node.id) || dependenciesReady(project, reviewRun(project, node.id, checksums), node.id, checksums)) continue
          invalidate(node)
          changed = true
        }
      }
    }
  }

  function invalidateRecovery(project, node, sessionId) {
    const key = generationKey(project.id, node.id, sessionId)
    cancels.get(key)?.abort()
    Object.assign(node, { attempts: 0, resumeAt: '', wake: null })
  }

  function workerView(projectId, item, callerSessionId) {
    const runs = Array.isArray(item.runs) ? item.runs : []
    const live = liveWriter(projectId, item.id, callerSessionId)
    const sessionId = live?.sessionId || item.liveSessionId || runs.at(-1)?.sessionId || ''
    const messages = live?.agent?.session ? conversationOf(live.agent.session) : (runs.at(-1)?.messages || [])
    return {
      id: item.id,
      title: item.title,
      status: item.status,
      skills: item.collaboration?.skillNames || [],
      sessionId,
      runs,
      messages,
    }
  }

  const workflowOptions = { ctx, store, extensions, readSkillBody, enqueue, canvasFor,
    schedule: scheduleRelated, stateBody, makeProject: blankProject, normalizeProject,
    busy: projectBusy, authorize: (sessionId) => !isChildSession(sessionId),
    configurationError: (project) => execution.publicStatus(project).graphLocked ? execution.errorCode(project, 'control-required') : '',
    stopProject(projectId, sessionId) {
      for (const [key, controller] of cancels) if (key.startsWith(generationKey(projectId, '', sessionId))) controller.abort()
    },
  }
  const workflowController = createWorkflowController({ ...workflowOptions, runtimeStatus: schedulerStatus })
  const installedCapabilities = installWorkflowCapabilities(workflowOptions, workflowController)
  const execution = createWorkflowRuntime({ ...workflowOptions, runtimeStatus: schedulerStatus })
  runtimeBox.execution = execution
  const { runReadyNode } = createNodeRunner({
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
  })

  const api = {
    ...installedCapabilities.compatibility,
    ...workflowController,
    ...execution.api,
    ...createTemplateController(workflowOptions),
    async activity(projectId, nodeIds, sessionId) {
      const data = await canvasFor(sessionId).snapshot()
      const project = pickProject(data, projectId)
      if (!project) return fail('no-project')
      const ids = new Set(Array.isArray(nodeIds) ? nodeIds.slice(0, 48) : [])
      const nodes = project.nodes.filter((node) => ids.has(node.id))
      return { ok: true, projectId: project.id, nodes: nodes.map((node) => {
        const live = liveWriter(project.id, node.id, sessionId)
        return activityPreview(node, live, live?.agent?.session ? conversationOf(live.agent.session) : undefined)
      }) }
    },
    rememberLead,
    async dispose() {
      disposed = true
      lastExports.clear()
      disposing.abort()
      for (const state of autoState.values()) state.cancelWait?.()
      for (const controller of cancels.values()) controller.abort()
      for (const deadline of executionDeadlines) deadline.dispose()
      executionDeadlines.clear()
      for (const handle of liveWriters.values()) {
        if (handle.agent?.ctx?.__aitBox?.target) handle.agent.ctx.__aitBox.target.active = false
        handle.agent?.cancel?.({ kind: 'disposed' })
      }
      await Promise.allSettled([...jobs.values()])
      await Promise.allSettled([...new Set(jobs.values())].map((job) => generationRuns.get(job)?.drained))
      await Promise.allSettled([...liveWriters.values()].map((handle) => handle.dispose?.()))
      await enqueue(() => {})
      await drainLeadSkillSyncs()
      liveWriters.clear()
      installedCapabilities.dispose()
    },
    planInterviewEnabled(cwd = '') {
      const disk = cwd ? readCanvasSettingsSync(cwd) : null
      if (disk && typeof disk.planInterview === 'boolean') return disk.planInterview
      if (cwd && residentCanvas.has(cwd)) {
        const cached = residentCanvas.get(cwd)
        if (cached?.settings && typeof cached.settings.planInterview === 'boolean') return cached.settings.planInterview
        if (typeof cached?.planInterview === 'boolean') return cached.planInterview
      }
      const global = store.current?.()
      if (global?.settings && typeof global.settings.planInterview === 'boolean') return global.settings.planInterview
      return true
    },
    async recordToolFailure(action, args, result, sessionId) {
      if (result?.ok !== false || action === 'report_diagnostic' || action === 'workflow_status') return
      const db = canvasFor(sessionId)
      await enqueue(async () => {
        const data = await db.snapshot()
        const project = pickProject(data, args?.projectId)
        if (!project) return
        reportDiagnostic(project, { kind: 'canvas-tool', nodeId: args?.nodeId || '', sessionId, message: `${action}: ${result.detail || result.error || 'failed'}` })
        await db.update(() => {})
      })
    },
    async skills(sessionId) {
      return { ok: true, skills: await readSkills(sessionCwd(ctx, sessionId)) }
    },
    async getSkill(name, sessionId, capabilityId) {
      let read = () => readSkillBody(sessionCwd(ctx, sessionId), name)
      if (capabilityId) {
        const definition = extensions.listWorkflowCapabilities().find((item) => item.id === capabilityId)
        const runtime = extensions.workflowCapability(capabilityId)
        if (!definition || !runtime) return fail('workflow-capability-unavailable')
        if (!definition.skill || name && name !== definition.skill) return fail('workflow-skill-mismatch')
        name = definition.skill

        if (runtime.readSkill) read = () => runtime.readSkill(name)
      }
      const skill = await read()
      return skill?.name === name && typeof skill.body === 'string'
        ? { ok: true, skill: { name: skill.name, body: skill.body }, ...(capabilityId ? { capabilityId } : {}) } : fail('skill-not-found')
    },
    async state(sessionId) {
      return enqueue(async () => {
        const db = canvasFor(sessionId)
        const data = await db.snapshot()
        if (db.cwd) await noteAuto(sessionId, data.activeProjectId, 'observe')
        return { ...await stateBody(data, db.cwd), scheduler: schedulerStatus(sessionId, data.activeProjectId) }
      })
    },
    async revision(sessionId) {
      return enqueue(async () => {
        const data = await canvasFor(sessionId).snapshot()
        return { ok: true, revision: data.revision, activeProjectId: data.activeProjectId }
      })
    },
    async models() {
      const listed = await listModels()
      return { ok: true, models: listed.models, defaultModel: listed.defaultModel }
    },
    async capabilities(sessionId) {
      const data = await canvasFor(sessionId).snapshot()
      const project = pickProject(data)
      let discovered = { models: [], defaultModel: null, sessionModel: null, modelInheritanceHint: MODEL_INHERITANCE_HINT }
      try {
        const listed = await listModels()
        const models = []
        const modelProviderErrors = []
        for (const item of listed?.models || []) {
          if (item?.error) {
            modelProviderErrors.push({ provider: item.provider, error: item.error })
            continue
          }
          if (!item?.id) continue
          models.push({ provider: item.provider, model: item.id, name: item.name, efforts: item.efforts })
        }
        discovered = {
          models,
          defaultModel: listed?.defaultModel || null,
          sessionModel: parentRoute(parentAgent(sessionId)) || null,
          modelInheritanceHint: MODEL_INHERITANCE_HINT,
          ...(modelProviderErrors.length ? { modelProviderErrors } : {}),
        }
      } catch {
        discovered = { models: [], defaultModel: null, sessionModel: parentRoute(parentAgent(sessionId)) || null, modelInheritanceHint: MODEL_INHERITANCE_HINT }
      }
      const cwd = sessionCwd(ctx, sessionId)
      const skillPacks = (await discoverSkillPacks(cwd)).map(summarizeSkillPack)
      return {
        ok: true,
        planInterview: data.settings?.planInterview !== false,
        extensions: extensions.describe(project),
        skills: await readSkills(cwd),
        skillPacks,
        workerEnvironment: await workerEnvironment(cwd),
        graphdownGuide: GRAPHDOWN_GUIDE,
        pythonDslGuide: PYTHON_DSL_GUIDE,
        ...discovered,
      }
    },
    preview(projectId, nodeId, sessionId) {
      return enqueue(async () => {
        const data = await canvasFor(sessionId).snapshot()
        const project = pickProject(data, projectId)
        const node = project?.nodes.find((item) => item.id === nodeId)
        if (!node) return fail('no-node')
        if (node.type === 'agent') {
          const workers = project.nodes.filter((item) => item.id === node.id || item.templateId === node.id)
          return {
            ok: true,
            title: node.title,
            parentSessionId: project.executionSessionId || sessionId || '',
            ...await contextView(project, node, canvasFor(sessionId).cwd),
            workers: workers.map((item) => workerView(project.id, item, sessionId)),
          }
        }
        if (node.type === 'skill') {
          const db = canvasFor(sessionId)
          const skill = await readSkillBody(db.cwd, node.title)
          return { ok: true, prompt: skill?.body || node.body || '', run: { ok: true, nodes: [] }, plan: { error: 'reserved' } }
        }
        const prompt = composePrompt(project, node)
        const plan = planGeneration(project, node)
        const run = reviewRun(project, nodeId)
        return { ok: true, prompt, run, ...await contextView(project, node, canvasFor(sessionId).cwd), plan: plan.ok ? { kind: plan.kind, endpoint: plan.endpoint, note: plan.note || '', params: plan.params } : { error: plan.error } }
      })
    },
    retry(projectId, nodeId, sessionId) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return enqueue(async () => {
        const db = canvasFor(sessionId)
        let nextId = ''
        const existing = pickProject(await db.snapshot(), projectId)
        if (!existing?.nodes?.some((node) => node.id === nodeId)) return fail('no-node')
        const before = structuredClone(existing)
        await db.update((current) => {
          const project = pickProject(current, projectId)
          if (!project) return
          nextId = prepareRetry(project, nodeId)
          dismissedAlerts.delete(`${project.id}:${nodeId}`)
          if (nextId) dismissedAlerts.delete(`${project.id}:${nextId}`)
          if (project.blockingAlert && (project.blockingAlert.nodeId === nodeId || project.blockingAlert.nodeId === nextId)) {
            clearAlertAnnouncement(project, project.blockingAlert)
            project.blockingAlert = null
          }
        })
        if (!nextId) return fail('no-node')
        const project = pickProject(await db.snapshot(), projectId)
        const targets = (project?.edges || []).filter((edge) => edge.role === 'target' && (edge.from === nextId || edge.from === nodeId)).map((edge) => edge.to)
        await stopReaders(project, [nodeId, nextId, ...targets], sessionId, before)
        await cancelRunningDownstream(project, [nodeId, nextId, ...targets], sessionId, false)
        await db.update(() => {})
        return { ok: true, nextId }
      }).then((prepared) => {
        if (!prepared?.ok) return prepared
        return api.startGenerate(projectId, prepared.nextId, sessionId)
      })
    },
    dismissAlert(projectId, alertId, resume, sessionId, extra = null) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      const options = resume && typeof resume === 'object'
        ? { resume: resume.resume === true, retryNode: resume.retryNode === true, nodeId: typeof resume.nodeId === 'string' ? resume.nodeId : '' }
        : { resume: resume === true, retryNode: extra?.retryNode === true, nodeId: typeof extra?.nodeId === 'string' ? extra.nodeId : '' }
      return enqueue(async () => {
        const db = canvasFor(sessionId)
        const project = pickProject(await db.snapshot(), projectId)
        if (!project) return fail('no-node')
        const alert = project.blockingAlert
        if (alertId && alert?.id !== alertId) return { ok: true, cleared: false, project }
        const fallbackBlocked = options.retryNode === true && !alert?.nodeId && !options.nodeId
          ? (project.nodes || []).find((node) => !node.frozen && !node.paused && node.status === 'error' && classifyNodeError(node.error, node).tier !== 'transient')
          : null
        const nodeId = options.nodeId || alert?.nodeId || fallbackBlocked?.id || ''
        if (alert) {
          clearAlertAnnouncement(project, alert)
          if (options.resume !== true && options.retryNode !== true && alert.nodeId) {
            const target = (project.nodes || []).find((item) => item.id === alert.nodeId)
            dismissedAlerts.set(`${project.id}:${alert.nodeId}`, alertFingerprint(target, alert.code))
          } else if (alert.nodeId) {
            dismissedAlerts.delete(`${project.id}:${alert.nodeId}`)
          }
        }
        project.blockingAlert = null
        let retriedId = ''
        if (options.retryNode === true && nodeId) {
          dismissedAlerts.delete(`${project.id}:${nodeId}`)
          retriedId = prepareRetry(project, nodeId)
          if (retriedId) dismissedAlerts.delete(`${project.id}:${retriedId}`)
        }
        if (options.resume === true) repairBlockedNodes(project, await skillChecksums(project, db.cwd), false)
        await db.update(() => {})
        if (options.resume === true || options.retryNode === true) scheduleRelated(sessionId, project.id)
        return { ok: true, cleared: true, retriedId, project }
      })
    },
    startGenerate(projectId, nodeId, sessionId) {
      return enqueue(async () => {
        if (disposed) return fail('disposed')
        if (isChildSession(sessionId)) return fail('canvas-lead-required')
        const db = canvasFor(sessionId)
        const data = await db.snapshot()
        const project = pickProject(data, projectId)
        const node = project?.nodes.find((item) => item.id === nodeId)
        if (!node) return fail('no-node')
        if (!executionOwner(project, sessionId)) return fail('canvas-owned-by-another-session')
        if (sessionId && !project.executionSessionId) {
          project.executionSessionId = sessionId
          await db.update(() => {})
        }
        if (!execution.allowed(project, node)) return fail(execution.errorCode(project, 'not-running'))
        const definition = resolveNodeType(node.type, project)
        if (!definition) return fail('unknown-node-type', node.type)
        if (!definition.executable && definition.group !== 'config') return fail('not-executable')
        if (project.blockingAlert?.pausedCanvas && (data.settings?.runMode !== 'manual' || project.workflow?.enabled)) return fail('canvas-halted')
        const key = generationKey(project.id, node.id, sessionId)
        if (jobs.has(key) && !cancels.get(key)?.signal.aborted) {
          const activeWriter = node.type !== 'agent' ? writerAgent(project, node.id) : null
          if (node.status === 'generating' || activeWriter?.status === 'generating') return { ok: true, accepted: true, pending: true, message: '已在生成', nodeId: node.id }
          cancels.get(key)?.abort()
          return fail('node-busy', '上一轮执行正在停止，请稍后重试。')
        }
        if (node.type !== 'agent' && !execution.managed(project)) {
          const checksums = await skillChecksums(project, db.cwd)
          const run = reviewRun(project, node.id, checksums)
          if (run.ok && !dependenciesReady(project, run, node.id, checksums)) return fail('workflow-dependency-not-ready')
        }
        if (node.type === 'agent' && !execution.managed(project)) {
          const checksums = await skillChecksums(project, db.cwd)
          if (!unmanagedAgentReady(project, node, checksums)) return fail('workflow-dependency-not-ready')
        }
        trackGenerate(project.id, node.id, sessionId).catch(() => {})
        return { ok: true, accepted: true, pending: true, message: '已提交生成，结果会写回节点。这一阶段结束后，画布会把结果发回会话。', nodeId: node.id }
      })
    },
    generate(projectId, nodeId, sessionId, options) {
      const selectiveTeamStart = options?.selectiveTeamStart === true
      return (async () => {
        let permit = null
        let canvasCwd = ''
        try {
        const db = canvasFor(sessionId)
        canvasCwd = db.cwd
        const opened = await enqueue(async () => {
          const data = await db.snapshot()
          const project = pickProject(data, projectId)
          const node = project?.nodes.find((item) => item.id === nodeId)
          if (!node) return fail('no-node')
          if (selectiveTeamStart && (effectivePaused(data, project) || node.paused || node.frozen)) return fail('paused')
          if (!executionOwner(project, sessionId)) return fail('canvas-owned-by-another-session')
          if (!resolveNodeType(node.type, project)) return fail('unknown-node-type', node.type)
          if (sessionId && !project.executionSessionId) {
            project.executionSessionId = sessionId
            await db.update(() => {})
          }
          if (!execution.allowed(project, node)) return fail(execution.errorCode(project, 'not-running'))
          if (project.blockingAlert?.pausedCanvas && (data.settings?.runMode !== 'manual' || project.workflow?.enabled)) return fail('canvas-halted')
          const requestedKey = generationKey(projectId, node.id, sessionId)
          const nodeKey = generationKey(project.id, node.id, sessionId)
          const pendingNode = jobs.get(nodeKey)
          if (pendingNode && pendingNode !== jobs.get(requestedKey)) return { ok: true, join: trackGenerate(project.id, node.id, sessionId, options) }
          jobs.set(nodeKey, jobs.get(requestedKey))
          cancels.set(nodeKey, cancels.get(requestedKey))
          const writer = !extensions.nodeExecutor?.(node.type, project) && node.type !== 'agent' ? writerAgent(project, node.id) : null
          if (writer && writer.status !== 'generating' && !writer.paused && !writer.frozen && writer.status !== 'error') {
            const writerKey = generationKey(project.id, writer.id, sessionId)
            const pending = jobs.get(writerKey)
            if (pending && pending !== jobs.get(requestedKey)) return { ok: true, join: trackGenerate(project.id, writer.id, sessionId, options) }
            jobs.set(writerKey, jobs.get(requestedKey))
            cancels.set(writerKey, cancels.get(requestedKey))
          }
          const checksums = await skillChecksums(project, db.cwd)
          if (resolveNodeType(node.type, project)?.group === 'media') {
            const mediaWriters = (project.edges || [])
              .filter((edge) => edge.role === 'target' && edge.to === node.id)
              .map((edge) => project.nodes.find((item) => item.id === edge.from))
              .filter((item) => item?.type === 'agent')
            if (mediaWriters.length && mediaWriters.every((item) => item.paused || item.frozen || item.status === 'error')
              && !settledMediaWrite(project, node, checksums) && !terminalLiveMediaWrite(project, node)) {
              return fail(execution.errorCode(project, 'dependency-not-ready'))
            }
          }
          if (execution.managed(project)) {
            const budget = execution.retryLimit(project, data.autoRetry)
            const ready = autoReadyIds(project, checksums, budget)
            const executable = node.type === 'agent' || extensions.nodeExecutor?.(node.type, project) || ready.includes(node.id) ? node : (writer || node)
            if (!ready.includes(executable.id)) return fail(execution.errorCode(project, 'dependency-not-ready'))
            const token = cancels.get(requestedKey) || Symbol('workflow-run')
            if (!execution.acquireSlot(project, token)) return fail('workflow-concurrency-limit')
            const run = generationRuns.get(jobs.get(requestedKey))
            permit = { project, token, run }
            if (run) run.permits.push(permit)
          }
          const run = reviewRun(project, nodeId, checksums, { targetSources: node.type !== 'agent' || !execution.managed(project) })
          if (node.type === 'agent' && !execution.managed(project) && !unmanagedAgentReady(project, node, checksums)) return fail('workflow-dependency-not-ready')
          if (run.ok && node.type !== 'agent' && !execution.managed(project) && !dependenciesReady(project, run, node.id, checksums)) return fail('workflow-dependency-not-ready')
          if (!run.ok) {
            if (run.error === 'unknown-node-type') return fail(run.error, run.detail)
            node.status = 'error'
            node.error = run.error
            node.attempts = nextAttempt(node.attempts)
            reportDiagnostic(project, { kind: 'plan', nodeId: node.id, message: run.error })
            appendEvent(project, { kind: 'node.failed', nodeId: node.id, message: run.error })
            noteFatalFailure(project, node)
            await db.update(() => {})
            return fail(run.error)
          }
          return { ok: true, settings: data.settings, autoRetry: execution.retryLimit(project, data.autoRetry), project, checksums, steps: run.nodes }
        })
        if (!opened.ok) return opened
        if (opened.join) return await opened.join
        let project = opened.project
        for (const step of opened.steps) {
          if (step.id !== nodeId) continue
          if (step.action === 'skip' || step.action === 'ready') continue
          const current = project.nodes.find((item) => item.id === step.id)
          if (!current || current.frozen) continue
          let result
          try { result = await runReadyNode(project, current, { settings: opened.settings, autoRetry: opened.autoRetry, sessionId }, db, opened.checksums) }
          catch (error) { result = fail(error?.code || 'executor', String(error?.message || error).slice(0, 800)) }
          if (result?.skipped) continue
          await writeNode(db, project.id, current.id, (liveProject, live) => {
            appendEvent(liveProject, { kind: result.ok ? 'node.completed' : 'node.failed', nodeId: live.id, sessionId: live.liveSessionId || '', message: result.detail || result.error || live.status })
            if (!result.ok && result.error !== 'aborted') {
              if (live.status !== 'error') live.attempts = nextAttempt(live.attempts)
              live.status = 'error'
              live.error = retryBlocked(result) ? result.error : result.detail || result.error || 'failed'
              reportDiagnostic(liveProject, { kind: 'node', nodeId: live.id, sessionId: live.liveSessionId || '', message: result.detail || live.error })
            }
            return { ok: true }
          })
          if (result.project) project = result.project
          if (!result.ok) return { ...result, project }
          if (result.pending) return { ok: true, project }
        }
        return { ok: true, project }
        } catch (error) {
          return fail(error?.code || 'gateway', String(error?.message || error).slice(0, 800))
        } finally {
          if (permit && !permit.run) execution.releaseSlot(permit.project, permit.token)
          if (!selectiveTeamStart) scheduleRelated(sessionId, projectId, canvasCwd)
        }
      })()
    },
    async nodeQuote({ projectId, nodeId, sessionId }) {
      const data = await canvasFor(sessionId).snapshot()
      const project = pickProject(data, projectId)
      const node = project?.nodes.find((item) => item.id === nodeId)
      if (!node) return fail('no-node')
      return { ok: true, text: discussText(project, [node.id], '', true) }
    },
    async replyWorker({ projectId, nodeId, workerSessionId, text, sessionId }) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      const body = String(text || '').trim()
      if (!body) return fail('empty-output')
      const data = await canvasFor(sessionId).snapshot()
      const project = pickProject(data, projectId)
      const node = project?.nodes.find((item) => item.id === nodeId)
      if (!node || node.type !== 'agent') return fail('no-node')
      if (!executionOwner(project, sessionId)) return fail('canvas-owned-by-another-session')
      const handle = workerSessionId ? writerBySession(workerSessionId, sessionId) : liveWriter(project.id, node.id, sessionId)
      if (handle && (handle.projectId !== project.id || handle.agentId !== node.id)) return fail('no-agent')
      const agent = handle?.agent
      if (!agent || typeof agent.followup !== 'function') return fail('no-agent', '这个子智能体的会话已经结束，重新生成后才能继续对话')
      agent.followup(createUserMessage({ content: [{ type: 'text', text: body }], source: { kind: 'user' } }))
      return { ok: true, sessionId: agent.id, messages: conversationOf(agent.session) }
    },
    async openRound(title = '开发循环', ownerSessionId) {
      if (isChildSession(ownerSessionId)) return fail('canvas-lead-required')
      const agents = ctx.get('agents')
      if (typeof agents?.create !== 'function') return fail('no-agent', '不能新开会话')
      const cwd = sessionCwd(ctx, ownerSessionId)
      if (!cwd) return fail('workspace-required')
      const route = parentRoute(parentAgent(ownerSessionId))
      if (!route) return fail('no-model')
      const sessionId = `session-${randomUUID()}`
      let handle
      try {
        handle = await agents.create({
          sessionId,
          agentOptions: route,
          meta: { cwd, agentPreset: 'theater' },
          setup(_childCtx, agent) {
            try { agent?.session?.append?.('agent-preset/selected', { agentPreset: 'theater' }) } catch {}
            try {
              agent?.session?.append?.('model/selection', {
                ...route,
              })
            } catch {}
          },
        })
      } catch (error) {
        return fail('no-agent', String(error?.message || error).slice(0, 400))
      }
      const agent = handle?.agent
      const id = agent?.id || sessionId
      try {
        const presets = ctx.get('agentPresets')
        if (agent && typeof presets?.select === 'function') await presets.select(agent, 'theater')
      } catch {}
      rememberLead(agent)
      const created = await api.createProject(String(title || '开发循环').slice(0, 80), id)
      const projectId = created?.activeProjectId || created?.project?.id || ''
      const prompted = deliverToLead(id, '开始画布开发循环。这是新项目。先 get_project 复用节点，然后一次 upsert_nodes 同时传 nodes 和 workflow，原子建立明确依赖、独立评审、记录并启用有界循环。不要先建可执行图再 configure_workflow。任务和权限以用户要求为准。不要直接读取画布存储，不要擅自提交或发起付费验收。')
      return { ok: Boolean(projectId), sessionId: id, projectId, prompted }
    },
    async quietTeam(sessionId, extraIds = []) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      const db = canvasFor(sessionId)
      const data = await db.snapshot()
      const project = pickProject(data, data.activeProjectId)
      const ids = new Set(Array.isArray(extraIds) ? extraIds.filter((id) => typeof id === 'string') : [])
      for (const node of project?.nodes || []) if (node.liveSessionId) ids.add(node.liveSessionId)
      for (const handle of liveWriters.values()) {
        if (!project || handle.cwd !== db.cwd || handle.projectId !== project.id) continue
        cancels.get(generationKey(project.id, handle.agentId, sessionId))?.abort()
        if (handle.sessionId) ids.add(handle.sessionId)
        try { handle.agent?.cancel?.({ kind: 'user' }) } catch {}
      }
      const agents = ctx.get('agents')
      const stopped = []
      for (const id of ids) {
        const agent = agents?.get?.(id)
        if (typeof agent?.cancel !== 'function') continue
        try {
          agent.cancel({ kind: 'user' })
          stopped.push(id)
        } catch {}
      }
      if (project) {
        await db.update((current) => {
          const live = current.projects[project.id]
          if (!live) return
          for (const node of live.nodes || []) {
            if (node.type !== 'team' || !Array.isArray(node.channel)) continue
            const kept = []
            const seen = new Set()
            for (const item of [...node.channel].reverse()) {
              if (seen.has(item.from)) continue
              seen.add(item.from)
              kept.push(item)
            }
            node.channel = kept.reverse()
          }
        })
      }
      return { ok: true, stopped }
    },
    promptLead(sessionId, text) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      const body = String(text || '').trim()
      if (!sessionId || !body) return fail('no-session')
      if (!deliverToLead(sessionId, body.slice(0, 4000))) return fail('no-agent', '主会话不在线')
      return { ok: true }
    },
    async discuss({ sessionId, targetSessionId, projectId, nodeIds, note, includeUpstream }) {
      if (typeof sessionId !== 'string' || !sessionId.trim()) return fail('no-session')
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      const project = await projectOf(projectId, sessionId)
      if (!project) return fail('no-node')
      if (!executionOwner(project, sessionId)) return fail('canvas-owned-by-another-session')
      const ids = (Array.isArray(nodeIds) ? nodeIds : []).filter((id) => project.nodes.some((node) => node.id === id))
      if (!ids.length) return fail('no-node')
      if (targetSessionId) {
        const handle = writerBySession(targetSessionId, sessionId)
        if (!handle || handle.ownerSessionId !== sessionId || handle.projectId !== project.id
          || !discussionParticipants(project, ids).some((node) => node.id === handle.agentId)) return fail('discussion-connected-child-required')
      }
      const planned = createDiscussionOrchestration(project, ids, { note, includeUpstream })
      if (!planned.ok) return planned
      planned.orchestration.skillFiles = await catalogSkillFiles(project, canvasFor(sessionId).cwd)
      return api.importOrchestration(planned.orchestration, '', sessionId)
    },
    runReserved(kind, projectId, nodeId, sessionId) {
      return enqueue(async () => {
        const project = await projectOf(projectId, sessionId)
        const node = project?.nodes.find((item) => item.id === nodeId)
        if (!node) return fail('no-node')
        if (kind === 'team') return extensions.runTeam({ projectId, node })
        if (kind === 'skill') return extensions.runSkills({ projectId, node })
        return fail('reserved')
      })
    },
    tool(action, args, sessionId) {
      return enqueue(async () => {
        const data = await canvasFor(sessionId).snapshot()
        if (action === 'list_projects') {
          return { ok: true, message: '当前剧场项目', projects: Object.values(data.projects).map(summarizeProject), activeProjectId: data.activeProjectId }
        }
        if (action === 'capabilities') return { ...await api.capabilities(sessionId), message: '按用户目标选择技能和扩展，由主智能体建图执行。团队节点是持久通信频道，不创建额外智能体。' }
        const project = pickProject(data, args.projectId)
        if (!project) return fail('no-node')
        if (action === 'get_project') {
          const summary = { ...summarizeProject(project), viewport: project.viewport, workflow: project.workflow, execution: execution.publicStatus(project) }
          if (args.nodeId) {
            const found = project.nodes.find((node) => node.id === args.nodeId)
            if (!found) {
              return {
                ok: false,
                error: 'no-node',
                message: '没有这个节点',
                project: summary,
                nodes: project.nodes.map((node) => ({ id: node.id, type: node.type, title: node.title })),
              }
            }
            return {
              ok: true,
              message: `项目 ${project.title || project.id}`,
              project: summary,
              nodes: [found],
              edges: project.edges.filter((edge) => edge.from === found.id || edge.to === found.id),
            }
          }
          return { ok: true, message: `项目 ${project.title || project.id}`, project: summary, nodes: project.nodes.map(summarizeNode), edges: project.edges }
        }
        if (action === 'message') {
          const node = project.nodes.find((item) => item.id === args.nodeId)
          if (!node || node.type !== 'agent') return fail('no-node')
          const body = String(args.text || '').trim()
          if (!body) return fail('empty-output', '没有要发送的消息')
          if (feedbackAllowed(project.workflow) && ['complete', 'exhausted'].includes(project.workflow.status)) return fail('workflow-complete', '循环已完成声明轮次。请先增加 maxRounds，再补充任务；不会绕过轮数上限。')
          const workers = project.nodes.filter((item) => item.id === node.id || item.templateId === node.id)
          const sent = []
          const queued = []
          for (const worker of workers) {
            const handle = liveWriter(project.id, worker.id, sessionId)
            const agent = handle?.agent
            const send = typeof agent?.steer === 'function' ? agent.steer.bind(agent) : typeof agent?.followup === 'function' ? agent.followup.bind(agent) : null
            if (!send || worker.status !== 'generating' || !handle.target?.active || handle.target.signal?.aborted) {
              queued.push({ id: worker.id, body: [worker.body, `补充任务：${body}`].filter(Boolean).join('\n\n') })
              continue
            }
            send(createUserMessage({ content: [{ type: 'text', text: body }], source: { kind: 'user' } }))
            sent.push({ id: worker.id, title: worker.title, sessionId: handle.sessionId || '', delivery: 'active' })
          }
          if (queued.length) {
            const db = canvasFor(sessionId)
            const applied = applyBatch(project, queued, catalogWithCarried(await readSkills(db.cwd), project), data.settings?.skillAssignments, db.cwd, data.settings?.skillMode)
            if (!applied.ok) return applied
            await stopReaders(applied.next, queued.map((item) => item.id), sessionId, project)
            await db.update((current) => { current.projects[project.id] = applied.next })
            scheduleRelated(sessionId, project.id)
            for (const item of queued) sent.push({ id: item.id, title: project.nodes.find((worker) => worker.id === item.id)?.title, sessionId: '', delivery: 'scheduled' })
          }
          return { ok: true, message: `任务已送达 ${sent.map((item) => item.title || item.id).join('、')}；未运行的节点按连线依赖及暂停状态调度。`, workers: sent }
        }
        if (action === 'preview') {
          const node = project.nodes.find((item) => item.id === args.nodeId)
          if (!node) return fail('no-node')
          if (node.type === 'agent') {
            const workers = project.nodes.filter((item) => item.id === node.id || item.templateId === node.id)
            return {
              ok: true,
              title: node.title,
              parentSessionId: project.executionSessionId || sessionId || '',
              ...await contextView(project, node, canvasFor(sessionId).cwd),
              workers: workers.map((item) => workerView(project.id, item, sessionId)),
            }
          }
          if (node.type === 'skill') {
            const skill = await readSkillBody(canvasFor(sessionId).cwd, node.title)
            const text = skill?.body || node.body || ''
            return { ok: true, message: text, prompt: text, plan: undefined, error: undefined }
          }
          const plan = planGeneration(project, node)
          return {
            ok: true,
            message: plan.ok ? plan.prompt : plan.error,
            prompt: composePrompt(project, node),
            ...await contextView(project, node, canvasFor(sessionId).cwd),
            plan: plan.ok ? {
              kind: plan.kind,
              endpoint: plan.endpoint,
              note: plan.note || '',
              model: plan.params?.model || plan.model || '',
            } : undefined,
            error: plan.ok ? undefined : plan.error,
          }
        }
        return fail('bad-action')
      })
    },
    injectChildFault(sessionId) {
      armChildFault(sessionId)
      return { ok: true }
    },
  }
  const { confirmRewrite, applyBatch } = installProjectMutations(api, {
    isDisposed: () => disposed,
    isChildSession,
    enqueue,
    canvasFor,
    touch,
    stateBody,
    afterWrite,
    stopReaders,
    skillChecksums,
    parentAgent,
    execution,
    executionDeadlines,
    repairBlockedNodes,
    clearRepairedAlert,
    clearAlertAnnouncement,
    dismissedAlerts,
    scheduleRelated,
    ownerSessionLive,
    autoState,
    lastExports,
    invalidateRecovery,
    projectBusy,
    ctx,
    store,
    extensions,
  })

  const executeGenerate = api.generate
  api.generate = (projectId, nodeId, sessionId) => trackGenerate(projectId, nodeId, sessionId)
  installImportExport(api, {
    enqueue,
    canvasFor,
    isChildSession,
    extensions,
    lastExports,
    importingOwners,
    execution,
    afterWrite,
    touch,
    stopReaders,
    skillChecksums,
    haltProjectExecution,
    scheduleRelated,
    stateBody,
  })
  api.prepareSession = async (sessionId) => {
    if (!sessionId || sessionCwd(ctx, sessionId)) return { ok: true }
    const controller = ctx.get?.('sessionController')
    if (typeof controller?.resolveAgent !== 'function') return fail('session-workspace-unavailable')
    const resolved = await controller.resolveAgent(sessionId)
    if (resolved?.error) return fail(resolved.error.code || 'session-workspace-unavailable', resolved.error.message)
    return sessionCwd(ctx, sessionId) ? { ok: true } : fail('session-workspace-unavailable')
  }
  return api
}
