import { createHash, randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { normalizeProject, blankProject, cleanSkillFiles, connectNodes, evaluateConditionalSkips, layoutNodes, summarizeNode, summarizeProject, withMainAgent } from '../../logic.js'
import { listNodeTypes } from '../../node-types.js'
import { readSkills } from '../../workspace.js'
import { compileGraphdownToOrchestration, decompileOrchestrationToGraphdown } from '../canvas/graphdown.js'
import { compilePythonToOrchestration, decompileOrchestrationToPython } from '../canvas/python-dsl.js'
import { prepareWorkflow } from '../workflow/controller.js'
import { admitWorkflowImport, appendEvent } from '../workflow/model.js'
import { applyOrchestrationNodeTypes, exportOrchestration, nodesWithLead, readOrchestration, stripDefaultLeadSkills } from '../workflow/orchestration.js'
import { validateProjectConfig } from '../workflow/templates.js'
import { fail, leadWriteFailure, pickProject } from './media-publisher.js'
import { explicitProjectId, initialProjectPaused, isPristineBlankProject, orchestrationFile, pointedProject } from './project-helpers.js'
import { catalogSkillFiles, catalogWithCarried, placeTypeSkills, skillAssignmentsFor } from './skill-catalog.js'

export function installImportExport(api, deps) {
  const {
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
  } = deps

  async function exportSnapshot(db, data, project) {
    const skillFiles = await catalogSkillFiles(project, db.cwd)
    return Object.hasOwn(project, 'skillAssignments')
      ? exportOrchestration(project, undefined, skillFiles)
      : exportOrchestration(project, data.settings, skillFiles)
  }
  function exportFingerprint(orchestration, project) {
    const workflow = project?.workflow && typeof project.workflow === 'object' ? {
      enabled: project.workflow.enabled === true,
      mode: project.workflow.mode || '',
      maxRounds: project.workflow.maxRounds,
      requireAcceptance: project.workflow.requireAcceptance === true,
      workerIds: project.workflow.workerIds || [],
      reviewIds: project.workflow.reviewIds || [],
      recordId: project.workflow.recordId || '',
    } : null
    return createHash('sha256').update(JSON.stringify({ orchestration, workflow })).digest('hex')
  }
  api.exportOrchestration = (projectId, file, sessionId) => enqueue(async () => {
    if (isChildSession(sessionId)) return { ok: false, error: 'canvas-lead-required' }
    const db = canvasFor(sessionId)
    const target = await orchestrationFile(db.cwd, file)
    if (file && !target) return fail('orchestration-path')
    const data = await db.snapshot()
    const project = data.projects[projectId || data.activeProjectId]
    if (!project) return { ok: false, error: 'no-project' }
    const orchestration = await exportSnapshot(db, data, project)
    if (target) {
      const content = `${JSON.stringify(orchestration, null, 2)}\n`
      try { await writeFile(target, content, { flag: 'wx' }) }
      catch (error) {
        if (error.code !== 'EEXIST') throw error
        let previous
        try { previous = JSON.parse(await readFile(target, 'utf8')) } catch { return fail('orchestration-file-conflict') }
        const parsed = readOrchestration(previous)
        if (!parsed.ok || !validateProjectConfig(parsed, true, extensions.describe().executors).ok || parsed.templateId && !extensions.workflowTemplate(parsed.templateId)) return fail('orchestration-file-conflict')
        const temporary = `${target}.${randomUUID()}.tmp`
        try { await writeFile(temporary, content, { flag: 'wx' }); await rename(temporary, target) }
        finally { await rm(temporary, { force: true }) }
      }
    }
    if (target && db.cwd) {
      lastExports.set(project.id, {
        file: path.relative(db.cwd, target).split(path.sep).join('/'),
        revision: data.revision,
        fingerprint: exportFingerprint(orchestration, project),
      })
    }
    return { ok: true, orchestration, ...(target ? { file: target } : {}) }
  })
  const savedConfigureWorkflow = api.configureWorkflow
  const savedWorkflowStatus = api.workflowStatus
  const withExportDrift = async (result, sessionId) => {
    if (!result || result.ok === false || !result.projectId || !lastExports.has(result.projectId)) return result
    const entry = lastExports.get(result.projectId)
    if (!entry) return result
    const db = canvasFor(sessionId)
    const data = await db.snapshot()
    if (data.revision <= entry.revision) return { ...result, exportStale: false }
    const project = data.projects[result.projectId]
    if (!project) return result
    const fingerprint = exportFingerprint(await exportSnapshot(db, data, project), project)
    if (fingerprint === entry.fingerprint) return { ...result, exportStale: false }
    return { ...result, exportStale: true, lastExportFile: entry.file }
  }
  api.configureWorkflow = (projectId, patch, sessionId) => Promise.resolve(savedConfigureWorkflow(projectId, patch, sessionId)).then((result) => withExportDrift(result, sessionId))
  api.workflowStatus = (projectId, sessionId) => Promise.resolve(savedWorkflowStatus(projectId, sessionId)).then((result) => withExportDrift(result, sessionId))
  api.compileGraphdown = async (code, file, dryRun, sessionId, projectId) => {
    if (isChildSession(sessionId)) return { ok: false, error: 'canvas-lead-required' }
    const cwd = canvasFor(sessionId).cwd
    let source = ''
    if (file) {
      const target = await orchestrationFile(cwd, file, ['.gd.md', '.graphdown', '.md'])
      if (!target) return fail('orchestration-path')
      try { source = await readFile(target, 'utf8') }
      catch (error) { return fail('orchestration-path', String(error?.message || error).slice(0, 400)) }
    } else if (typeof code === 'string' && code.trim()) {
      source = code
    } else {
      return fail('graphdown-error', 'compile_graphdown requires code or a workspace .gd.md/.graphdown/.md file.')
    }
    const compiled = await compileGraphdownToOrchestration(source, { filename: typeof file === 'string' ? file : '', cwd })
    if (!compiled.ok) return compiled
    const config = validateProjectConfig(structuredClone(compiled.orchestration), true, extensions.describe().executors)
    if (!config.ok) return config
    if (dryRun === true) return { ok: true, dryRun: true, orchestration: compiled.orchestration }
    return api.importOrchestration(compiled.orchestration, '', sessionId, projectId)
  }
  api.exportGraphdown = (projectId, file, sessionId) => enqueue(async () => {
    if (isChildSession(sessionId)) return { ok: false, error: 'canvas-lead-required' }
    const db = canvasFor(sessionId)
    const target = file ? await orchestrationFile(db.cwd, file, ['.gd.md', '.graphdown', '.md']) : ''
    if (file && !target) return fail('orchestration-path')
    const data = await db.snapshot()
    const project = data.projects[projectId || data.activeProjectId]
    if (!project) return { ok: false, error: 'no-project' }
    const orchestration = stripDefaultLeadSkills(await exportSnapshot(db, data, project))
    const code = decompileOrchestrationToGraphdown(orchestration)
    if (target) {
      try { await writeFile(target, code, { flag: 'wx' }) }
      catch (error) {
        if (error.code !== 'EEXIST') throw error
        let previousText = ''
        try { previousText = await readFile(target, 'utf8') } catch { return fail('orchestration-file-conflict') }
        const checked = await compileGraphdownToOrchestration(previousText, { filename: file, cwd: db.cwd })
        if (!checked.ok) return fail('orchestration-file-conflict')
        const temporary = `${target}.${randomUUID()}.tmp`
        try { await writeFile(temporary, code, { flag: 'wx' }); await rename(temporary, target) }
        finally { await rm(temporary, { force: true }) }
      }
    }
    return { ok: true, code, ...(target ? { file: target } : {}) }
  })
  api.patchNodes = (projectId, patches, sessionId) => {
    if (isChildSession(sessionId)) return fail('canvas-lead-required')
    return afterWrite(sessionId, enqueue(async () => {
      const db = canvasFor(sessionId)
      const data = await db.snapshot()
      const project = pickProject(data, projectId)
      if (!project) return fail('no-project')
      if (execution.publicStatus(project).graphLocked) return fail(execution.errorCode(project, 'graph-locked'))
      const entries = []
      const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor'])
      if (Array.isArray(patches)) {
        for (const item of patches) {
          if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || !item.id.trim()) {
            return fail('bad-config', 'Each patch entry must be an object with a string id.')
          }
          entries.push({ id: item.id.trim(), patch: item })
        }
      } else if (patches && typeof patches === 'object' && Object.getPrototypeOf(patches) === Object.prototype) {
        for (const key of Reflect.ownKeys(patches)) {
          if (typeof key !== 'string' || forbiddenKeys.has(key) || !key.trim()) {
            return fail('bad-config', `Invalid patch node id ${JSON.stringify(String(key))}.`)
          }
          const value = patches[key]
          if (typeof value === 'string') entries.push({ id: key.trim(), textOnly: value })
          else if (value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype) entries.push({ id: key.trim(), patch: value })
          else return fail('bad-config', `Patch value for "${key}" must be a string or plain object.`)
        }
      } else {
        return fail('bad-config', 'patch_nodes requires patches as an array or { nodeId: bodyOrPatch } object.')
      }
      if (!entries.length) return fail('no-node', 'patch_nodes requires at least one node patch.')
      if (entries.length > 2000) return fail('node-batch-too-large:2000')
      const next = normalizeProject(project, extensions.describe().executors)
      const byId = new Map(next.nodes.map((node) => [node.id, node]))
      const allowedFields = new Set(['title', 'body', 'prompt', 'data', 'checks', 'thinking', 'frozen', 'paused', 'model', 'provider', 'report', 'useUpstream', 'collapsed'])
      const leadCheckPatches = []
      const changedIds = []
      const patchedIds = []
      for (const entry of entries) {
        const node = byId.get(entry.id)
        if (!node) return fail('no-node', `Node "${entry.id}" was not found in the active project.`)
        if (node.type === 'lead') return fail('bad-config', 'Cannot patch the built-in lead node.')
        const patchObj = entry.textOnly !== undefined
          ? { body: entry.textOnly }
          : entry.patch
        const cleaned = { id: node.id }
        for (const key of Reflect.ownKeys(patchObj)) {
          if (key === 'id') continue
          if (typeof key !== 'string' || forbiddenKeys.has(key) || !allowedFields.has(key)) {
            return fail('bad-config', `Unsupported patch field "${String(key)}" on node "${node.id}".`)
          }
          cleaned[key] = patchObj[key]
        }
        leadCheckPatches.push(cleaned)
      }
      const blocked = leadWriteFailure(next, leadCheckPatches)
      if (blocked) return blocked
      for (const cleaned of leadCheckPatches) {
        const node = byId.get(cleaned.id)
        let contentChanged = false
        for (const [key, value] of Object.entries(cleaned)) {
          if (key === 'id') continue
          if (key === 'data') {
            if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
              return fail('bad-config', `Node "${node.id}" data patch must be a plain object.`)
            }
            const mergedData = { ...(node.data && typeof node.data === 'object' ? node.data : {}), ...structuredClone(value) }
            if (JSON.stringify(mergedData) !== JSON.stringify(node.data || {})) contentChanged = true
            node.data = mergedData
          } else {
            if (JSON.stringify(node[key]) !== JSON.stringify(value)) contentChanged = true
            node[key] = structuredClone(value)
          }
        }
        if (contentChanged) changedIds.push(node.id)
        if (!patchedIds.includes(node.id)) patchedIds.push(node.id)
      }
      const normalizedNext = normalizeProject(next, extensions.describe().executors)
      const config = validateProjectConfig(normalizedNext, true, extensions.describe().executors)
      if (!config.ok) return config
      if (changedIds.length) {
        const wasSkipped = new Set((project.nodes || []).filter((node) => node.status === 'skipped').map((node) => node.id))
        await stopReaders(normalizedNext, changedIds, sessionId, project)
        if (wasSkipped.size || (normalizedNext.nodes || []).some((node) => node.when)) {
          const checksums = await skillChecksums(normalizedNext, db.cwd)
          evaluateConditionalSkips(normalizedNext, checksums)
          if (wasSkipped.size && normalizedNext.workflow?.enabled && normalizedNext.workflow.mode === 'loop' && normalizedNext.workflow.status === 'complete') {
            const unblocked = [...wasSkipped].filter((id) => normalizedNext.nodes.find((node) => node.id === id)?.status === 'idle')
            if (unblocked.length) {
              normalizedNext.workflow.status = 'running'
              normalizedNext.workflow.round = 1
              delete normalizedNext.workflow.previousRound
              appendEvent(normalizedNext, { kind: 'workflow.round-started', sessionId, message: `Resumed graph loop after unblocking ${unblocked.join(', ')}.` })
            }
          }
        }
      }
      touch(normalizedNext)
      await db.update((current) => {
        current.projects[normalizedNext.id] = normalizedNext
      })
      return {
        ok: true,
        message: `已更新 ${patchedIds.length} 个节点`,
        patchedIds,
        project: summarizeProject(normalizedNext),
        nodes: patchedIds.map((id) => summarizeNode(normalizedNext.nodes.find((node) => node.id === id))).filter(Boolean),
      }
    }))
  }
  api.compilePython = async (code, file, dryRun, sessionId, projectId) => {
    if (isChildSession(sessionId)) return { ok: false, error: 'canvas-lead-required' }
    const cwd = canvasFor(sessionId).cwd
    let source = ''
    if (file) {
      const target = await orchestrationFile(cwd, file, '.py')
      if (!target) return fail('orchestration-path')
      try { source = await readFile(target, 'utf8') }
      catch (error) { return fail('orchestration-path', String(error?.message || error).slice(0, 400)) }
    } else if (typeof code === 'string' && code.trim()) {
      source = code
    } else {
      return fail('python-dsl-error', 'compile_python requires code or a workspace .py file.')
    }
    const compiled = await compilePythonToOrchestration(source, { filename: typeof file === 'string' ? file : '', cwd })
    if (!compiled.ok) return compiled
    const config = validateProjectConfig(structuredClone(compiled.orchestration), true, extensions.describe().executors)
    if (!config.ok) return config
    if (dryRun === true) return { ok: true, dryRun: true, orchestration: compiled.orchestration }
    return api.importOrchestration(compiled.orchestration, '', sessionId, projectId)
  }
  api.exportPython = (projectId, file, sessionId) => enqueue(async () => {
    if (isChildSession(sessionId)) return { ok: false, error: 'canvas-lead-required' }
    const db = canvasFor(sessionId)
    const target = file ? await orchestrationFile(db.cwd, file, '.py') : ''
    if (file && !target) return fail('orchestration-path')
    const data = await db.snapshot()
    const project = data.projects[projectId || data.activeProjectId]
    if (!project) return { ok: false, error: 'no-project' }
    const orchestration = stripDefaultLeadSkills(await exportSnapshot(db, data, project))
    const code = decompileOrchestrationToPython(orchestration)
    if (target) {
      try { await writeFile(target, code, { flag: 'wx' }) }
      catch (error) {
        if (error.code !== 'EEXIST') throw error
        let previousText = ''
        try { previousText = await readFile(target, 'utf8') } catch { return fail('orchestration-file-conflict') }
        const checked = await compilePythonToOrchestration(previousText, { filename: file, cwd: db.cwd })
        if (!checked.ok) return fail('orchestration-file-conflict')
        const temporary = `${target}.${randomUUID()}.tmp`
        try { await writeFile(temporary, code, { flag: 'wx' }); await rename(temporary, target) }
        finally { await rm(temporary, { force: true }) }
      }
    }
    return { ok: true, code, ...(target ? { file: target } : {}) }
  })
  api.importOrchestration = async (payload, file, sessionId, projectId) => {
    if (isChildSession(sessionId)) return { ok: false, error: 'canvas-lead-required' }
    if (sessionId) importingOwners.set(sessionId, (importingOwners.get(sessionId) || 0) + 1)
    try {
      return await importOrchestrationNow(payload, file, sessionId, projectId)
    } finally {
      if (sessionId) {
        const left = (importingOwners.get(sessionId) || 1) - 1
        if (left > 0) importingOwners.set(sessionId, left)
        else importingOwners.delete(sessionId)
      }
    }
  }
  async function importOrchestrationNow(payload, file, sessionId, projectId) {
    const requestedId = explicitProjectId(projectId)
    let value = payload
    if (file) {
      const target = await orchestrationFile(canvasFor(sessionId).cwd, file)
      if (!target) return { ok: false, error: 'orchestration-path' }
      value = JSON.parse(await readFile(target, 'utf8'))
    }
    const parsed = readOrchestration(value)
    if (!parsed.ok) return parsed
    const config = validateProjectConfig(parsed, true, extensions.describe().executors)
    if (!config.ok) return config
    if (parsed.templateId) {

      if (requestedId) {
        const gate = await enqueue(async () => {
          const data = await canvasFor(sessionId).snapshot()
          const target = data.projects?.[requestedId]
          if (!target) return { ok: false, error: 'no-project' }
          if (execution.publicStatus(target).graphLocked) return fail(execution.errorCode(target, 'graph-locked'))
          return { ok: true }
        })
        if (!gate.ok) return gate
      }
      let declaredTypes = Array.isArray(parsed.nodeTypes) ? parsed.nodeTypes : null
      if (!declaredTypes) {
        let raw = value
        if (typeof raw === 'string') {
          try { raw = JSON.parse(raw) } catch { raw = null }
        }
        if (raw && typeof raw === 'object' && !Array.isArray(raw) && Array.isArray(raw.nodeTypes)) declaredTypes = raw.nodeTypes
      }
      const created = await api.instantiateTemplate(parsed.templateId, parsed.input || {}, sessionId, parsed.skillAssignments, {
        nodeTypes: declaredTypes,
        edgeTypes: parsed.edgeTypes,
        agentRoles: parsed.agentRoles,
        executors: extensions.describe().executors,
      }, Object.hasOwn(parsed, 'skillFiles') ? parsed.skillFiles : undefined, requestedId)
      if (!created.ok || !created.project) return created
      await enqueue(async () => {
        const db = canvasFor(sessionId)
        const data = await db.snapshot()
        const project = data.projects?.[created.project.id]
        if (!project || typeof project.paused === 'boolean') return
        const initial = initialProjectPaused(data, sessionId, project.id)
        if (typeof initial === 'boolean') project.paused = initial
        else delete project.paused
        await db.update(() => {})
      })
      await armOrchestration(created.project.id, sessionId)
      const autoStart = await armImported(created.project, sessionId, created.autoStart)
      const viewed = await api.state(sessionId)
      return { ...viewed, autoStart }
    }
    const saved = await enqueue(async () => {
      const db = canvasFor(sessionId)
      const existing = await db.snapshot()
      const lockedTarget = requestedId ? existing.projects?.[requestedId] : null
      if (requestedId && !lockedTarget) return { ok: false, error: 'no-project' }
      if (requestedId && execution.publicStatus(lockedTarget).graphLocked) return fail(execution.errorCode(lockedTarget, 'graph-locked'))
      const pointed = pointedProject(existing, sessionId)
      const reusable = requestedId ? null : isPristineBlankProject(pointed, sessionId)
        ? pointed
        : Object.values(existing.projects || {}).find((item) => isPristineBlankProject(item, sessionId))
      const reusedId = requestedId || (reusable ? reusable.id : '')
      const base = blankProject(parsed.title || '工作流')
      if (reusedId) base.id = reusedId
      const nodes = nodesWithLead(parsed.nodes, parsed.edges)
      const executors = extensions.describe().executors
      const wantAutoRun = parsed.autoRun !== false
      let project = normalizeProject({ ...parsed, nodes, id: base.id, title: parsed.title || base.title, autoRun: wantAutoRun, paused: initialProjectPaused(existing, sessionId), templateDraft: false, scaffoldPaused: !wantAutoRun && !parsed.workflow?.enabled, executionSessionId: sessionId || '' }, executors, { registerNodeTypes: false, layoutMissing: true })
      if (Object.hasOwn(parsed, 'skillFiles')) project.skillFiles = cleanSkillFiles(parsed.skillFiles)
      const config = validateProjectConfig(project, true, extensions.describe().executors)
      if (!config.ok) return config
      const admission = admitWorkflowImport(project, existing.projects)
      if (!admission.ok) return admission
      if (admission.prepare) {
        const prepared = prepareWorkflow(project, wantAutoRun ? project.workflow : { ...project.workflow, status: 'paused' }, existing.projects)
        if (!prepared.ok) return prepared
      }
      if (!wantAutoRun && !project.workflow?.enabled) project.scaffoldPaused = true
      const catalog = catalogWithCarried(await readSkills(db.cwd), project)
      const admitted = applyOrchestrationNodeTypes(project.nodeTypes, { executors, atomic: true })
      if (admitted.errors.length) return fail(admitted.errors[0].error, JSON.stringify(admitted.errors))
      if (project.nodeTypes) project.nodeTypes = admitted.types
      project = withMainAgent(normalizeProject(project, executors))
      if (Array.isArray(project.nodeTypeErrors) && project.nodeTypeErrors.length) {
        return fail(project.nodeTypeErrors[0].error, JSON.stringify(project.nodeTypeErrors))
      }
      if (!execution.policy(project).lockGraph) {
        const lead = project.nodes.find((node) => node.type === 'lead')
        if (lead && !project.edges.some((edge) => edge.from === lead.id && edge.role !== 'skill')) {
          const candidates = project.nodes.filter((node) => !['lead', 'skill', 'folder', 'team'].includes(node.type))
          const roots = candidates.filter((node) => !project.edges.some((edge) => edge.to === node.id && !['skill', 'feedback'].includes(edge.role)))
          const entry = roots.find((node) => node.type !== 'agent') || roots[0] || candidates.find((node) => node.type !== 'agent') || candidates[0]
          if (entry) {
            const linked = connectNodes(project, lead.id, entry.id, 'source')
            if (linked.ok) project = linked.project
          }
        }
      }
      if (!execution.policy(project).fixedSkills) {
        placeTypeSkills(project, skillAssignmentsFor(project, existing.settings), catalog, {
          sameName: existing.settings?.skillMode !== 'preset',
          skipLinked: true,
        })
      }
      project.nodes = layoutNodes(project.nodes, project.edges, listNodeTypes(project))
      project.autoRun = wantAutoRun
      const importedPaused = initialProjectPaused(existing, sessionId)
      if (typeof importedPaused === 'boolean') project.paused = importedPaused
      else delete project.paused
      if (!wantAutoRun && !project.workflow?.enabled) project.scaffoldPaused = true
      if (requestedId) {
        haltProjectExecution(lockedTarget, sessionId)
        await stopReaders(project, (project.nodes || []).map((node) => node.id), sessionId, lockedTarget)
      }
      let missingTarget = false
      const data = await db.update((current) => {
        if (requestedId) {
          if (!current.projects[requestedId]) {
            missingTarget = true
            return
          }
          project.id = requestedId
        } else if (!current.projects[project.id]) {
          const blank = Object.values(current.projects || {}).find((item) => isPristineBlankProject(item, sessionId))
          if (blank) project.id = blank.id
        }
        if (missingTarget) return
        current.projects[project.id] = project
        current.activeProjectId = project.id
      })
      if (missingTarget) return { ok: false, error: 'no-project' }
      return stateBody(data, db.cwd)
    })
    if (!saved.ok || !saved.project) return saved
    const importedSkills = parsed.skillAssignments
    if (importedSkills && typeof importedSkills === 'object' && Object.keys(importedSkills).length) {
      const assigned = await api.assignSkills(saved.project.id, Object.entries(importedSkills).map(([type, skills]) => ({ type, skills })), sessionId)
      if (!assigned?.ok) return assigned
    }
    const autoStart = await armImported(saved.project, sessionId)
    const viewed = await api.state(sessionId)
    return { ...viewed, autoStart }
  }
  function asAutoStart(result) {
    if (result?.ok === true) return { ok: true, started: result.started === true }
    const error = typeof result?.error === 'string' && result.error ? result.error : 'import-failed'
    const detail = typeof result?.detail === 'string' && result.detail ? result.detail : error
    return { ok: false, started: false, error, detail }
  }

  async function armImported(project, sessionId, stamped) {
    if (stamped && typeof stamped === 'object' && Object.hasOwn(stamped, 'ok')) return asAutoStart(stamped)
    if (project?.scaffoldPaused === true || (project?.workflow?.enabled && project.workflow.status === 'paused')) return { ok: true, started: false }
    const id = typeof project?.id === 'string' ? project.id : ''
    if (id) scheduleRelated(sessionId, id)
    return { ok: true, started: false }
  }
  async function armOrchestration(projectId, sessionId) {
    await enqueue(async () => {
      const db = canvasFor(sessionId)
      const data = await db.snapshot()
      const project = data.projects[projectId]
      if (!project) return
      project.templateDraft = false
      project.scaffoldPaused = false
      project.autoRun = true
      if (project.workflow?.enabled && project.workflow.status === 'paused') project.workflow.status = 'running'
      await db.update(() => {})
    })
  }
  const instantiateSaved = api.instantiateTemplate
  async function copyCarriedSkillFiles(projectId, sessionId, files) {
    return enqueue(async () => {
      const db = canvasFor(sessionId)
      const data = await db.snapshot()
      const project = data.projects?.[projectId]
      if (!project) return fail('no-project')
      project.skillFiles = cleanSkillFiles(files)
      await db.update(() => {})
      return { ok: true }
    })
  }
  api.instantiateTemplate = async (templateId, input = {}, sessionId, skillAssignments, declaredTypes, skillFiles, replaceProjectId) => {
    const carried = Array.isArray(skillFiles) ? skillFiles : null
    const hasAssignments = Boolean(skillAssignments && typeof skillAssignments === 'object' && !Array.isArray(skillAssignments) && Object.keys(skillAssignments).length)
    const requestedId = explicitProjectId(replaceProjectId)
    const beforeSchedule = async (saved) => {
      if (requestedId) {
        const tempId = saved?.project?.id
        if (tempId && tempId !== requestedId) {
          const db = canvasFor(sessionId)
          const current = await db.snapshot()
          const target = current.projects?.[requestedId]
          const fresh = current.projects?.[tempId]
          if (!target || !fresh) {
            await db.update((live) => { if (live.projects?.[tempId]) delete live.projects[tempId] })
            return { ok: false, error: 'no-project' }
          }
          if (execution.publicStatus(target).graphLocked) {
            await db.update((live) => { if (live.projects?.[tempId]) delete live.projects[tempId] })
            return fail(execution.errorCode(target, 'graph-locked'))
          }
          haltProjectExecution(target, sessionId)
          let moved = false
          await db.update((live) => {
            const createdProject = live.projects?.[tempId]
            if (!createdProject || !live.projects?.[requestedId]) return
            delete live.projects[tempId]
            createdProject.id = requestedId
            live.projects[requestedId] = createdProject
            live.activeProjectId = requestedId
            moved = true
          })
          if (!moved) return { ok: false, error: 'no-project' }
          saved.project.id = requestedId
          if (saved.activeProjectId === tempId) saved.activeProjectId = requestedId
        }
      }
      if (carried) {
        const copied = await copyCarriedSkillFiles(saved.project.id, sessionId, carried)
        if (copied?.ok === false) return copied
      }
      if (!hasAssignments) return undefined
      return api.assignSkills(saved.project.id, Object.entries(skillAssignments).map(([type, skills]) => ({ type, skills })), sessionId)
    }
    const created = await instantiateSaved(templateId, input, sessionId, requestedId || carried || hasAssignments ? beforeSchedule : undefined, declaredTypes)
    if (!created?.ok || !created.project) return created
    const autoStart = await armImported(created.project, sessionId)
    const viewed = await api.state(sessionId)
    if (!viewed?.ok || viewed.project?.id !== created.project.id) return { ...created, autoStart }
    return { ...viewed, autoStart }
  }
}
