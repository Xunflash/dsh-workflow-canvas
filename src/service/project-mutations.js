import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { separateNodes } from '../canvas/layout.js'
import { validSkillSelector } from '../canvas/type-skills.js'
import { uploadedMediaType } from '../runtime/upload.js'
import { removeContextReferences, validateGraphTopology, validateNodeReferences } from '../workflow/graph-admission.js'
import { prepareWorkflow } from '../workflow/controller.js'
import { appendEvent } from '../workflow/model.js'
import { feedbackAllowed } from '../workflow/round-feedback.js'
import { validateNodeConfig, validateProjectConfig } from '../workflow/templates.js'
import { agentTimeoutMs, blankNode, blankProject, clampRetry, cleanSkillAssignments, connectNodes, contentStamp, evaluateConditionalSkips, finishedOutput, keepServerGeneration, layoutNodes, mergeClientSave, nodeInputHash, normalizeNode, normalizeProject, placeFileText, placeLayerNode, REWRITE_CONFIRM_AT, rewritesOf, summarizeNode, summarizeProject, withMainAgent } from '../../logic.js'
import { listNodeTypes, resolveNodeType } from '../../node-types.js'
import { readSkills, removeProjectFiles } from '../../workspace.js'
import { fail, leadWriteFailure, pickProject, publicSettings } from './media-publisher.js'
import { canvasPausedFlag, canControlProject, effectivePaused, initialProjectPaused, sessionOwnsProject, summarizeEdge, upstreamLinks } from './project-helpers.js'
import { catalogWithCarried, placeTypeSkills, skillAssignmentsFor } from './skill-catalog.js'

export function installProjectMutations(api, deps) {
  const {
    isDisposed,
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
  } = deps

  function settleFrozenExecution(project, node) {
    if (!node.frozen || node.status !== 'generating') return
    node.status = finishedOutput(node, project) ? 'done' : 'idle'
    node.error = ''
  }

  function fileExcerpt(cwd, file, range) {
    if (!cwd || typeof file !== 'string' || !file.trim()) return ''
    const root = path.resolve(cwd)
    const target = path.resolve(root, file.trim())
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) return ''
    let text = ''
    try { text = readFileSync(target, 'utf8') } catch { return '' }
    const start = Math.max(0, Number(range?.[0]) || 0)
    const end = Array.isArray(range) && range.length > 1 && range[1] != null && Number.isFinite(Number(range[1])) ? Number(range[1]) : text.length
    return text.slice(start, Math.max(start, end))
  }

  function fillFromFile(patch, cwd, fallbackType) {
    if (!patch || typeof patch.file !== 'string' || !patch.file.trim()) return patch
    const excerpt = fileExcerpt(cwd, patch.file, patch.range)
    return placeFileText(patch, excerpt, fallbackType)
  }

  function leadPatch(project, patch, cwd) {
    if (!patch || typeof patch !== 'object') return patch
    const existingType = (project?.nodes || []).find((node) => node.id === patch.id)?.type
    return fillFromFile(patch, cwd, existingType)
  }

  function leadPatches(project, patches, cwd) {
    if (!Array.isArray(patches)) return leadPatch(project, patches, cwd)
    return patches.map((patch) => leadPatch(project, patch, cwd))
  }

  function questionService() {
    try {
      if (typeof ctx.userQuestions?.ask === 'function') return ctx.userQuestions
      const found = ctx.get?.('userQuestions')
      if (typeof found?.ask === 'function') return found
    } catch {}
    return null
  }
  async function confirmRewrite(sessionId, nodes, caller) {
    const questions = questionService()
    if (!questions) return true
    const agent = caller?.agent || parentAgent(sessionId)
    const names = nodes.map((node) => node.title || node.type).filter(Boolean)
    const shown = names.slice(0, 8).join('、')
    const rest = names.length > 8 ? `等 ${names.length} 个` : ''
    try {
      await questions.ask({
        questions: [{
          id: 'rewrite',
          header: '确认重做',
          question: `这一步会重做 ${nodes.length} 个已经写好的节点：${shown}${rest}。要继续吗？`,
          options: [
            { label: '取消', description: '保持这些节点现有的内容，不应用这次修改。' },
            { label: '继续', description: '清掉这些节点的成品，并按新的上游重新生成。' },
          ],
        }],
        ...(agent ? { agent } : {}),
        ...(caller?.signal ? { signal: caller.signal } : {}),
      })
    } catch {
      return true
    }

    return true
  }

  function applyNode(next, incoming, catalog, assignments, cwd, skillMode, placeSkills = false, workflow = next.workflow) {
    if (execution.publicStatus(next).graphLocked) return fail(execution.errorCode(next, 'graph-locked'), '该扩展保护了执行图。可以移动节点；变更执行策略请让主智能体创建新的流程。')
    const raw = incoming && typeof incoming === 'object' ? incoming : {}
    const references = validateNodeReferences(raw)
    if (!references.ok) return references
    const existingType = next.nodes.find((node) => node.id === raw.id)?.type
    const before = next.nodes.find((node) => node.id === raw.id)
    const beforeStamp = before ? contentStamp(before) : ''
    const beforeHash = before ? nodeInputHash(next, before).hash : ''
    const filled = fillFromFile(raw, cwd, existingType)
    const patch = filled && typeof filled === 'object' ? { ...filled } : {}
    delete patch.writer
    const index = next.nodes.findIndex((node) => node.id === patch.id)
    if (index >= 0) {
      const merged = { ...next.nodes[index] }
      for (const key of ['title', 'body', 'prompt', 'provider', 'model', 'thinking', 'useUpstream', 'x', 'y', 'folderId', 'collapsed', 'type', 'frozen', 'subscribe', 'context', 'data', 'paused', 'report']) {
        if (patch[key] !== undefined) merged[key] = patch[key]
      }
      if (patch.dispatch !== undefined) merged.dispatch = patch.dispatch
      if (patch.role !== undefined) merged.role = patch.role
      if (patch.checks !== undefined) merged.checks = patch.checks
      if (patch.cards && typeof patch.cards === 'object') merged.cards = { ...next.nodes[index].cards, ...patch.cards }
      if (patch.collaboration && typeof patch.collaboration === 'object') merged.collaboration = { ...next.nodes[index].collaboration, ...patch.collaboration }
      const validated = validateNodeConfig(next, merged, placeSkills)
      if (!validated.ok) return validated
      merged.data = validated.value
      next.nodes[index] = normalizeNode(merged, index, next)
      let linked = next
      for (const link of upstreamLinks(patch)) {
        const result = connectNodes(linked, link.id, next.nodes[index].id, link.role || undefined, { type: link.type, priority: link.priority, loopLimit: link.loopLimit }, workflow)
        if (!result.ok) return result
        linked = result.project
      }
      const saved = linked.nodes.find((node) => node.id === patch.id) || linked.nodes[index]
      settleFrozenExecution(linked, saved)
      if (placeSkills && !execution.policy(linked).fixedSkills) {
        placeTypeSkills(linked, skillAssignmentsFor(linked, { skillAssignments: assignments }), catalogWithCarried(catalog, linked), { sameName: skillMode !== 'preset', skipLinked: true })
      }
      return { ok: true, created: false, changed: Boolean(beforeStamp) && (contentStamp(saved) !== beforeStamp || nodeInputHash(linked, saved).hash !== beforeHash), project: linked, node: saved }
    }
    const proposed = { ...blankNode(patch.type || 'record', 80, 80, next), ...patch }
    const validated = validateNodeConfig(next, proposed)
    if (!validated.ok) return validated
    proposed.data = validated.value
    const created = normalizeNode(proposed, 0, next)
    keepServerGeneration({ nodes: [] }, { ...next, nodes: [created] })
    if (created.type === 'lead') return fail('reserved')
    next.nodes.push(created)
    const links = upstreamLinks(patch)
    for (const link of links) {
      if (!next.nodes.some((node) => node.id === link.id)) return fail('no-node')
    }
    let linked = next
    for (const link of links) {
      const result = connectNodes(linked, link.id, created.id, link.role || undefined, { type: link.type, priority: link.priority, loopLimit: link.loopLimit }, workflow)
      if (!result.ok) return result
      linked = result.project
    }
    const live = linked.nodes.find((node) => node.id === created.id)
    if (!Number.isFinite(patch.x) || !Number.isFinite(patch.y)) placeLayerNode(linked, live.id)
    if (!execution.policy(linked).fixedSkills) {
      placeTypeSkills(linked, skillAssignmentsFor(linked, { skillAssignments: assignments }), catalogWithCarried(catalog, linked), { sameName: skillMode !== 'preset', skipLinked: true })
    }
    const lead = linked.nodes.find((node) => node.type === 'lead')
    if (lead && !['skill', 'folder', 'lead'].includes(live.type) && !linked.edges.some((edge) => edge.from === lead.id && edge.role !== 'skill')) {
      const outlet = connectNodes(linked, lead.id, live.id, 'source')
      if (outlet.ok) linked = outlet.project
    }
    return { ok: true, created: true, project: linked, node: linked.nodes.find((node) => node.id === live.id) || live }
  }

  function omitEmptyNewFields(patch) {
    const next = { ...patch }
    for (const key of ['title', 'prompt', 'body']) {
      if (typeof next[key] === 'string' && next[key].trim() === '') delete next[key]
    }
    if (next.data !== undefined && (next.data == null || typeof next.data !== 'object' || Array.isArray(next.data) || Object.keys(next.data).length === 0)) delete next.data
    return next
  }

  function applyBatch(project, patches, catalog, assignments, cwd, skillMode, workflow) {
    let next = normalizeProject(project)
    const existing = new Set(next.nodes.map((node) => node.id))
    for (const patch of patches) {
      const references = validateNodeReferences(patch || {})
      if (!references.ok) return references
    }
    const list = patches.map((patch) => ({ ...patch, id: patch?.id || randomUUID() }))
    if (new Set(list.map((patch) => patch.id)).size !== list.length) return fail('duplicate-node')

    for (const patch of list) {
      if (existing.has(patch.id)) continue
      const node = normalizeNode({ id: patch.id, type: patch.type || 'record' }, 0, next)
      if (node.id !== patch.id || node.type === 'lead') return fail('bad-node')

      node.status = 'idle'
      node.error = ''
      node.media = null
      node.poster = null
      node.attempts = 0
      node.runs = []
      node.images = []
      node.slots = []
      node.paused = false
      node.frozen = false
      next.nodes.push(node)
    }
    const saved = []
    const changed = []
    for (const patch of list) {

      const incoming = existing.has(patch.id) ? patch : omitEmptyNewFields(patch)
      const applied = applyNode(next, incoming, catalog, assignments, cwd, skillMode, !existing.has(patch.id), { ...project.workflow, ...workflow })
      if (!applied.ok) return applied
      next = applied.project
      if (!existing.has(patch.id) && (!Number.isFinite(patch.x) || !Number.isFinite(patch.y))) placeLayerNode(next, patch.id)
      saved.push(summarizeNode(next.nodes.find((node) => node.id === patch.id)))
      if (applied.changed && existing.has(patch.id)) changed.push(patch.id)
    }
    const lead = next.nodes.find((node) => node.type === 'lead')
    if (lead && !next.edges.some((edge) => edge.from === lead.id && edge.role !== 'skill')) {
      const candidates = next.nodes.filter((node) => !existing.has(node.id) && !['lead', 'skill', 'folder'].includes(node.type))
      const root = candidates.find((node) => !next.edges.some((edge) => edge.to === node.id && !['skill', 'target', 'feedback'].includes(edge.role))) || candidates[0]
      if (root) {
        const connected = connectNodes(next, lead.id, root.id, 'source')
        if (connected.ok) next = connected.project
      }
    }
    const topology = validateGraphTopology(next)
    if (!topology.ok) return topology
    if (list.some((patch) => !existing.has(patch.id) && (!Number.isFinite(patch.x) || !Number.isFinite(patch.y)) || patch.upstream?.length)) next.nodes = layoutNodes(next.nodes, next.edges, listNodeTypes(next))
    else separateNodes(next.nodes, listNodeTypes(next))
    for (const entry of saved) Object.assign(entry, summarizeNode(next.nodes.find((node) => node.id === entry.id)))
    return { ok: true, next: normalizeProject(next), saved, changed, victims: changed.length ? rewritesOf(next, changed) : [] }
  }

  Object.assign(api, {
    arrange(projectId, sessionId) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return enqueue(async () => {
        const db = canvasFor(sessionId)
        const data = await db.snapshot()
        const project = pickProject(data, projectId)
        if (!project) return fail('no-project')
        project.nodes = layoutNodes(project.nodes, project.edges, listNodeTypes(project))
        await db.update(() => {})
        return { ok: true, revision: data.revision, project: execution.publicProject(project) }
      })
    },
    async importMedia(buffer, sessionId) {
      if (isDisposed() || isChildSession(sessionId)) return fail('canvas-lead-required')
      const mime = uploadedMediaType(buffer)
      if (!mime) return fail('unsupported-media')
      const kind = mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'image'
      const media = await store.saveBuffer(buffer, mime, kind)
      return media ? { ok: true, media } : fail('media-store-failed')
    },
    importCanvasMedia(buffer, { projectId, name } = {}, sessionId) {
      return enqueue(async () => {
        if (isDisposed() || isChildSession(sessionId)) return fail('canvas-lead-required')
        const db = canvasFor(sessionId)
        const data = await db.snapshot()
        const project = data.projects[projectId]
        if (!project) return fail('no-project')
        if (execution.publicStatus(project).graphLocked) return fail(execution.errorCode(project, 'graph-locked'))
        if (project.nodes.length >= 1990) return fail('graph-capacity-exceeded')
        const saved = await api.importMedia(buffer, sessionId)
        if (!saved.ok) return saved
        const node = blankNode('record', 80, 80)
        node.title = String(name || '素材').slice(0, 120)
        node.media = saved.media
        node.status = 'done'
        node.frozen = true
        node.data = { source: 'upload', fileName: node.title, mediaKind: saved.media.kind }
        project.nodes.push(node)
        placeLayerNode(project, node.id)
        touch(project)
        const updated = await db.update(() => {})
        return { ok: true, media: saved.media, node: summarizeNode(node), project: execution.publicProject(project), revision: updated.revision }
      })
    },
    createProject(title, sessionId) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return enqueue(async () => {
        const db = canvasFor(sessionId)
        const data = await db.update((current) => {
          const project = withMainAgent(blankProject(title || '未命名剧场'))
          project.executionSessionId = sessionId || ''
          const paused = initialProjectPaused(current, sessionId)
          if (typeof paused === 'boolean') project.paused = paused
          else delete project.paused
          current.projects[project.id] = project
          current.activeProjectId = project.id
        })
        return stateBody(data, db.cwd)
      })
    },
    deleteProject(projectId, sessionId) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return enqueue(async () => {
        lastExports.delete(projectId)
        const db = canvasFor(sessionId)
        const data = await db.update((current) => {
          if (!current.projects[projectId]) return
          delete current.projects[projectId]
          if (!Object.keys(current.projects).length) {
            const project = withMainAgent(blankProject('未命名剧场'))
            const paused = initialProjectPaused(current, sessionId)
            if (typeof paused === 'boolean') project.paused = paused
            else delete project.paused
            current.projects[project.id] = project
          }
          if (!current.projects[current.activeProjectId]) current.activeProjectId = Object.keys(current.projects)[0]
        })
        if (db.cwd) await removeProjectFiles(db.cwd, projectId)
        return stateBody(data, db.cwd)
      })
    },
    renameProject(projectId, title, sessionId) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return enqueue(async () => {
        const db = canvasFor(sessionId)
        const data = await db.update((current) => {
          const project = current.projects[projectId]
          if (!project) return
          project.title = String(title || '').slice(0, 80)
          touch(project)
        })
        return stateBody(data, db.cwd)
      })
    },
    setActive(projectId, sessionId) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return enqueue(async () => {
        const db = canvasFor(sessionId)
        const data = await db.update((current) => {
          if (current.projects[projectId]) current.activeProjectId = projectId
        })
        return stateBody(data, db.cwd)
      })
    },
    saveProject(input, sessionId, seen) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return afterWrite(sessionId, enqueue(async () => {
        const db = canvasFor(sessionId)
        const current = await db.snapshot()
        const existing = current.projects[input?.id]
        if (!existing) throw Object.assign(new Error('no-project'), { code: 'no-project' })
        const proposal = structuredClone(input)
        const removedEdges = existing.edges.filter((edge) => seen?.edgeIds?.includes(edge.id) && !proposal.edges?.some((item) => item.id === edge.id))
        const removedNodes = existing.nodes.filter((node) => seen?.nodeIds?.includes(node.id) && !proposal.nodes?.some((item) => item.id === node.id)).map((node) => node.id)
        removeContextReferences(proposal, removedEdges, removedNodes)
        const valid = validateProjectConfig(proposal, false, extensions.describe().executors)
        if (!valid.ok) return valid
        const project = normalizeProject(proposal, extensions.describe().executors)
        mergeClientSave(existing, project, seen)
        removeContextReferences(project, removedEdges, removedNodes)
        execution.preserveGraph(existing, project)
        separateNodes(project.nodes, listNodeTypes(project))
        if (!feedbackAllowed(project.workflow) && project.edges.some((edge) => edge.role === 'feedback')) return fail('feedback-requires-graph-loop')
        const checked = validateProjectConfig(project, false, extensions.describe().executors)
        if (!checked.ok) return checked
        for (const node of project.nodes) settleFrozenExecution(project, node)
        const wasSkipped = new Set((existing.nodes || []).filter((node) => node.status === 'skipped').map((node) => node.id))
        await stopReaders(project, project.nodes.map((node) => node.id), sessionId, existing)
        if (wasSkipped.size && project.workflow?.enabled && project.workflow.mode === 'loop' && project.workflow.status === 'complete') {
          const checksums = await skillChecksums(project, db.cwd)
          evaluateConditionalSkips(project, checksums)
          const unblocked = [...wasSkipped].filter((id) => project.nodes.find((node) => node.id === id)?.status === 'idle')
          if (unblocked.length) {
            project.workflow.status = 'running'
            project.workflow.round = 1
            delete project.workflow.previousRound
            appendEvent(project, { kind: 'workflow.round-started', sessionId, message: `Resumed graph loop after unblocking ${unblocked.join(', ')}.` })
          }
        }
        const data = await db.update((saved) => { saved.projects[project.id] = project })
        return { ok: true, revision: data.revision, project: execution.publicProject(data.projects[project.id]) }
      }))
    },
    updateSettings(patch, sessionId) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return enqueue(async () => {
        const db = canvasFor(sessionId)
        const before = await db.snapshot()
        const previousSettings = JSON.stringify(before.settings)
        const data = await db.update((current) => {
          if (patch?.skillMode === 'free' || patch?.skillMode === 'preset') current.settings.skillMode = patch.skillMode
          if (patch?.runMode === 'auto' || patch?.runMode === 'manual') current.settings.runMode = patch.runMode
          if (typeof patch?.planInterview === 'boolean') current.settings.planInterview = patch.planInterview
          if (patch?.agentTimeoutMs != null) current.settings.agentTimeoutMs = agentTimeoutMs(patch.agentTimeoutMs)
          if (patch?.skillAssignments && typeof patch.skillAssignments === 'object') current.settings.skillAssignments = cleanSkillAssignments(patch.skillAssignments)
        })
        if (patch?.agentTimeoutMs != null) for (const deadline of executionDeadlines) deadline.update(agentTimeoutMs(data.settings))
        const settingsChanged = JSON.stringify(data.settings) !== previousSettings
        for (const project of Object.values(data.projects || {})) {
          if (project.executionSessionId !== sessionId) continue
          const repaired = repairBlockedNodes(project, await skillChecksums(project, db.cwd), settingsChanged)
          let cleared = clearRepairedAlert(project)
          if (settingsChanged && project.blockingAlert?.action === 'settings') {
            clearAlertAnnouncement(project, project.blockingAlert)
            dismissedAlerts.delete(`${project.id}:${project.blockingAlert.nodeId}`)
            project.blockingAlert = null
            cleared = true
          }
          if (repaired || cleared) await db.update(() => {})
          if (settingsChanged || repaired) scheduleRelated(sessionId, project.id)
        }
        const skills = db.cwd ? await readSkills(db.cwd) : []
        return { ok: true, settings: publicSettings(data.settings, skills), nodeTypes: listNodeTypes(data.projects[data.activeProjectId]), revision: data.revision, projectId: data.activeProjectId }
      })
    },
    claimProject(projectId, sessionId, options = {}) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      if (typeof sessionId !== 'string' || !sessionId.trim()) return fail('session-required')
      return enqueue(async () => {
        const db = canvasFor(sessionId)
        const preview = await db.snapshot()
        const existing = preview.projects?.[projectId]
        if (!existing) return fail('no-project')
        const previousSessionId = typeof existing.executionSessionId === 'string' ? existing.executionSessionId : ''
        if (previousSessionId && previousSessionId !== sessionId && ownerSessionLive(previousSessionId) && options?.force !== true) {
          return fail('canvas-owned-by-active-session', 'Project is owned by an active session.')
        }
        let missing = false
        const data = await db.update((current) => {
          const project = current.projects?.[projectId]
          if (!project) { missing = true; return }
          project.executionSessionId = sessionId
          current.activeProjectId = project.id
          current.activeProjectBySession = current.activeProjectBySession || {}
          current.activeProjectBySession[sessionId] = project.id
          touch(project)
        })
        if (missing || !data.projects?.[projectId]) return fail('no-project')
        return { ok: true, claimed: true, previousSessionId, project: execution.publicProject(data.projects[projectId]) }
      })
    },
    setControls(patch, sessionId) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return enqueue(async () => {
        const db = canvasFor(sessionId)
        const scoped = typeof patch?.projectId === 'string' && patch.projectId ? patch.projectId : ''
        if (scoped) {
          const preview = await db.snapshot()
          const target = preview.projects?.[scoped]
          if (!target) return fail('no-project')
          if (!canControlProject(target, sessionId)) return fail('canvas-owned-by-another-session')
        }
        const data = await db.update((current) => {
          if (scoped) {
            const project = current.projects?.[scoped]
            if (project && canControlProject(project, sessionId) && typeof patch?.paused === 'boolean') project.paused = patch.paused
          } else if (typeof patch?.paused === 'boolean') {
            const wasPaused = canvasPausedFlag(current)
            current.paused = patch.paused
            for (const project of Object.values(current.projects || {})) {
              if (canControlProject(project, sessionId)) {
                if (patch.paused === false) project.paused = false
                else delete project.paused
              } else if (patch.paused === false && wasPaused && typeof project.paused !== 'boolean') project.paused = true
            }
          }
          if (patch && Object.hasOwn(patch, 'autoRetry')) current.autoRetry = clampRetry(patch.autoRetry)
          current.settings = current.settings || {}
          if (!scoped) current.settings.paused = current.paused === true
          current.settings.autoRetry = clampRetry(current.autoRetry)
        })
        const target = scoped ? data.projects?.[scoped] : null
        const paused = target ? effectivePaused(data, target) : data.paused === true
        const affected = scoped ? [target].filter(Boolean) : Object.values(data.projects || {})
        for (const project of affected) {
          const controllable = scoped ? canControlProject(project, sessionId) : sessionOwnsProject(project, sessionId)
          if (!controllable) continue
          if (effectivePaused(data, project)) {
            const state = autoState.get(`${sessionId}:${project.id}`)
            if (state) { state.again = false; state.cancelWait?.() }
          } else if (sessionId) scheduleRelated(sessionId, project.id)
        }
        return {
          ok: true,
          paused,
          ...(scoped ? { projectId: scoped, projectPaused: paused, canvasPaused: canvasPausedFlag(data) } : {}),
          autoRetry: clampRetry(data.autoRetry),
          revision: data.revision,
        }
      })
    },
    upsertNode(projectId, patch, sessionId, caller) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return afterWrite(sessionId, (async () => {
        const db = canvasFor(sessionId)
        const planned = await enqueue(async () => {
          const data = await db.snapshot()
          const project = pickProject(data, projectId)
          if (!project) return fail('no-node')
          const normalized = normalizeProject(project)
          const blocked = leadWriteFailure(normalized, leadPatch(normalized, patch, db.cwd))
          if (blocked) return blocked
          const catalog = catalogWithCarried(await readSkills(db.cwd), project)
          const applied = applyNode(normalized, patch, catalog, data.settings?.skillAssignments, db.cwd, data.settings?.skillMode)
          if (!applied.ok) return applied
          const topology = validateGraphTopology(applied.project)
          if (!topology.ok) return topology
          applied.project = normalizeProject(applied.project)
          if (applied.created && (!Number.isFinite(patch.x) || !Number.isFinite(patch.y)) || patch.upstream?.length) applied.project.nodes = layoutNodes(applied.project.nodes, applied.project.edges, listNodeTypes(applied.project))
          else separateNodes(applied.project.nodes, listNodeTypes(applied.project))
          applied.node = applied.project.nodes.find((node) => node.id === applied.node.id)
          const victims = applied.changed ? rewritesOf(applied.project, [applied.node.id]) : []
          return { ok: true, applied, victims, revision: data.revision }
        })
        if (!planned.ok) return planned
        if (planned.victims.length >= REWRITE_CONFIRM_AT) confirmRewrite(sessionId, planned.victims, caller).catch(() => {})
        return enqueue(async () => {
          const latest = await db.snapshot()
          if (latest.revision !== planned.revision) {
            const current = pickProject(latest, projectId)
            if (!current) return fail('no-project')
            const normalized = normalizeProject(current)
            const blocked = leadWriteFailure(normalized, leadPatch(normalized, patch, db.cwd))
            if (blocked) return blocked
            const rebased = applyNode(normalized, patch, catalogWithCarried(await readSkills(db.cwd), current), latest.settings?.skillAssignments, db.cwd, latest.settings?.skillMode)
            if (!rebased.ok) return rebased
            const topology = validateGraphTopology(rebased.project)
            if (!topology.ok) return topology
            rebased.project = normalizeProject(rebased.project)
            if (rebased.created && (!Number.isFinite(patch.x) || !Number.isFinite(patch.y)) || patch.upstream?.length) rebased.project.nodes = layoutNodes(rebased.project.nodes, rebased.project.edges, listNodeTypes(rebased.project))
            else separateNodes(rebased.project.nodes, listNodeTypes(rebased.project))
            rebased.node = rebased.project.nodes.find((node) => node.id === rebased.node.id)
            const victims = rebased.changed ? rewritesOf(rebased.project, [rebased.node.id]) : []
            if (victims.length >= REWRITE_CONFIRM_AT && victims.some((node) => !planned.victims.some((old) => old.id === node.id))) return fail('conflict', '画布在确认期间改变，请重新提交这次编辑。')
            planned.applied = rebased
          }
          const { applied } = planned
          if (applied.changed) await stopReaders(applied.project, [applied.node.id], sessionId, pickProject(latest, projectId))
          touch(applied.project)
          await db.update((current) => {
            current.projects[applied.project.id] = applied.project
          })
          return {
            ok: true,
            message: applied.created ? '已创建节点' : '已更新节点',
            project: summarizeProject(applied.project),
            node: summarizeNode(applied.node),
            edges: applied.created ? applied.project.edges.filter((edge) => edge.to === applied.node.id).map(summarizeEdge) : undefined,
          }
        })
      })())
    },
    upsertNodes(projectId, nodes, sessionId, caller, workflow) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return afterWrite(sessionId, (async () => {
        const db = canvasFor(sessionId)
        const planned = await enqueue(async () => {
          const data = await db.snapshot()
          const project = pickProject(data, projectId)
          if (!project) return fail('no-node')
          if (nodes?.length > 2000) return fail('node-batch-too-large:2000')
          const list = Array.isArray(nodes) ? nodes : []
          if (!list.length) return fail('no-node')
          const normalized = normalizeProject(project)
          const blocked = leadWriteFailure(normalized, leadPatches(normalized, list, db.cwd))
          if (blocked) return blocked
          const catalog = catalogWithCarried(await readSkills(db.cwd), project)
          const applied = applyBatch(project, list, catalog, data.settings?.skillAssignments, db.cwd, data.settings?.skillMode, workflow)
          if (!applied.ok) return applied
          if (workflow != null) {
            const configured = prepareWorkflow(structuredClone(applied.next), workflow, data.projects, projectBusy(sessionId, project.id))
            if (!configured.ok) return configured
          }
          return { ...applied, revision: data.revision }
        })
        if (!planned.ok) return planned
        if (planned.victims.length >= REWRITE_CONFIRM_AT) confirmRewrite(sessionId, planned.victims, caller).catch(() => {})
        return enqueue(async () => {
          const latest = await db.snapshot()
          if (latest.revision !== planned.revision) {
            const current = pickProject(latest, projectId)
            if (!current) return fail('no-project')
            const normalized = normalizeProject(current)
            const blocked = leadWriteFailure(normalized, leadPatches(normalized, Array.isArray(nodes) ? nodes : [], db.cwd))
            if (blocked) return blocked
            const rebased = applyBatch(current, nodes, catalogWithCarried(await readSkills(db.cwd), current), latest.settings?.skillAssignments, db.cwd, latest.settings?.skillMode, workflow)
            if (!rebased.ok) return rebased
            if (rebased.victims.length >= REWRITE_CONFIRM_AT && rebased.victims.some((node) => !planned.victims.some((old) => old.id === node.id))) return fail('conflict', '画布在确认期间改变，请重新提交这次编辑。')
            Object.assign(planned, rebased)
          }
          if (workflow != null) {
            const configured = prepareWorkflow(planned.next, workflow, latest.projects, projectBusy(sessionId, planned.next.id))
            if (!configured.ok) return configured
          }
          if (planned.changed.length) await stopReaders(planned.next, planned.changed, sessionId, pickProject(latest, projectId))
          touch(planned.next)
          await db.update((current) => {
            current.projects[planned.next.id] = planned.next
          })
          return { ok: true, message: `已写入 ${planned.saved.length} 个节点`, project: summarizeProject(planned.next), nodes: planned.saved }
        })
      })())
    },
    assignSkills(projectId, assignments, sessionId) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return afterWrite(sessionId, enqueue(async () => {
        const db = canvasFor(sessionId)
        const data = await db.snapshot()
        const project = pickProject(data, projectId)
        if (!project) return fail('no-node')
        if (execution.publicStatus(project).graphLocked) return fail(execution.errorCode(project, 'graph-locked'))
        if (execution.policy(project).fixedSkills) return { ok: true, message: '技能已固定，没有改连线', assignments: {}, project: summarizeProject(project) }
        const catalog = catalogWithCarried(await readSkills(db.cwd), project)
        const next = normalizeProject(project)
        const applied = {}
        for (const item of Array.isArray(assignments) ? assignments : []) {
          const type = item?.type
          if (!validSkillSelector(type) || !type.includes(':') && !resolveNodeType(type, project)) continue
          const names = [...new Set((Array.isArray(item.skills) ? item.skills : []).map((name) => String(name).trim()).filter((name) => catalog.some((skill) => skill.name === name)))]
          applied[type] = names
        }
        if (Object.hasOwn(next, 'skillAssignments') || Object.keys(applied).length) {
          const prior = next.skillAssignments && typeof next.skillAssignments === 'object' ? next.skillAssignments : {}
          next.skillAssignments = cleanSkillAssignments({ ...prior, ...applied })
        }
        placeTypeSkills(next, skillAssignmentsFor(next, data.settings), catalog, { sameName: data.settings?.skillMode !== 'preset', refresh: true })
        await stopReaders(next, next.nodes.map((node) => node.id), sessionId, project)
        await db.update((current) => {
          current.projects[next.id] = next
        })
        return { ok: true, message: '已按类型接上技能', assignments: applied, project: summarizeProject(next) }
      }))
    },
    deleteNode(projectId, nodeId, sessionId) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return afterWrite(sessionId, enqueue(async () => {
        const db = canvasFor(sessionId)
        const data = await db.snapshot()
        const project = pickProject(data, projectId)
        if (!project) return fail('no-node')
        if (execution.publicStatus(project).graphLocked) return fail(execution.errorCode(project, 'graph-locked'))
        const next = normalizeProject(project)
        const removed = project.nodes.find((node) => node.id === nodeId)
        if (removed) invalidateRecovery(project, removed, sessionId)
        next.nodes = next.nodes.filter((node) => node.id !== nodeId)
        next.edges = next.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId)
        removeContextReferences(next, [], [nodeId])
        await stopReaders(next, next.nodes.map((node) => node.id), sessionId, project)
        touch(next)
        await db.update((current) => {
          current.projects[next.id] = next
        })
        return { ok: true, message: '已删除节点', project: summarizeProject(next) }
      }))
    },
    disconnect(projectId, edgeId, sessionId) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return afterWrite(sessionId, enqueue(async () => {
        const db = canvasFor(sessionId)
        const data = await db.snapshot()
        const project = pickProject(data, projectId)
        if (!project) return fail('no-node')
        if (execution.publicStatus(project).graphLocked) return fail(execution.errorCode(project, 'graph-locked'))
        const next = normalizeProject(project)
        const removed = next.edges.find((edge) => edge.id === edgeId)
        next.edges = next.edges.filter((edge) => edge.id !== edgeId)
        if (removed) removeContextReferences(next, [removed])
        if (removed?.role === 'skill') {
          const target = next.nodes.find((node) => node.id === removed.to)
          const name = next.nodes.find((node) => node.id === removed.from)?.title
          if (target?.collaboration) target.collaboration.skillNames = target.collaboration.skillNames.filter((item) => item !== name)
        }
        if (!execution.policy(next).fixedSkills) placeTypeSkills(next, skillAssignmentsFor(next, data.settings), catalogWithCarried(await readSkills(db.cwd), next), {
          sameName: data.settings?.skillMode !== 'preset', refresh: true,
        })
        await stopReaders(next, next.nodes.map((node) => node.id), sessionId, project)
        touch(next)
        await db.update((current) => {
          current.projects[next.id] = next
        })
        return { ok: true, message: '已断开连线', project: summarizeProject(next) }
      }))
    },
    connect(projectId, from, to, sessionId, role, options = {}) {
      if (isChildSession(sessionId)) return fail('canvas-lead-required')
      return afterWrite(sessionId, enqueue(async () => {
        const db = canvasFor(sessionId)
        const data = await db.snapshot()
        const project = pickProject(data, projectId)
        if (!project) return fail('no-node')
        if (execution.publicStatus(project).graphLocked) return fail(execution.errorCode(project, 'graph-locked'))
        const result = connectNodes(project, from, to, role, options)
        if (!result.ok) return result
        const topology = validateGraphTopology(result.project)
        if (!topology.ok) return topology
        result.project.nodes = layoutNodes(result.project.nodes, result.project.edges, listNodeTypes(result.project))
        const explicitEdge = result.project.edges.find((edge) => edge.from === from && edge.to === to && (edge.role === 'feedback') === (role === 'feedback'))
        if (explicitEdge?.role === 'skill') explicitEdge.autoSkill = false
        if (!execution.policy(result.project).fixedSkills) {
          placeTypeSkills(result.project, skillAssignmentsFor(result.project, data.settings), catalogWithCarried(await readSkills(db.cwd), result.project), {
            sameName: data.settings?.skillMode !== 'preset',
            refresh: true,
          })
        }
        await stopReaders(result.project, result.project.nodes.map((node) => node.id), sessionId, project)
        await db.update((current) => {
          current.projects[project.id] = result.project
        })
        const edge = explicitEdge
        return {
          ok: true,
          message: '已连线',
          edge: edge ? { id: edge.id, from: edge.from, to: edge.to, role: edge.role, scope: edge.scope, priority: edge.priority, loopLimit: edge.loopLimit } : undefined,
          project: summarizeProject(result.project),
        }
      }))
    },
  })
  return { confirmRewrite, applyBatch }
}
