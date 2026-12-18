import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { loadCanvas, readSkillBody, readSkills } from '../src/workspace.js'

const SESSION = 'session-skill-isolation'
const OUTLINE_ID = 'outline01'
const WRITER_ID = 'writer001'
const SCRIPT_ID = 'script001'
const SENTINEL = { record: ['default-method'] }
const SKILL_A = 'method-alpha'
const SKILL_B = 'method-beta'
const SCRIPT_LINE = 'ISOLATION-LINE the red door stays shut.'

function messageText(message) {
  const content = message?.content || message?.message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((item) => typeof item?.text === 'string' ? item.text : '').join('\n')
  return ''
}

function skillMethod(name, body) {
  return `## SKILL METHOD (subordinate to AGENT TASK)\n${name}\n${body}`
}

function fakeAgents(perform) {
  const children = []
  const parent = {
    id: SESSION,
    status: 'idle',
    session: { id: SESSION, header: { id: SESSION, createdAt: 100, agentPreset: 'theater' }, append() {} },
    followup() {},
    steer() {},
  }
  const registry = {
    get(id) { return id === SESSION ? parent : children.find((child) => child.id === id) },
    async create(options) {
      const events = []
      const tools = new Map()
      const toolHost = {
        register(definition) { tools.set(definition.name, definition) },
        guard() {},
        restrict() {},
      }
      const child = {
        id: options.sessionId,
        status: 'idle',
        packets: [],
        tools,
        session: {
          id: options.sessionId,
          header: { id: options.sessionId, createdAt: Date.now(), parentSession: SESSION, ...options.meta },
          append(type, data) { events.push({ type, data }) },
          snapshotEvents: () => events,
        },
        ctx: {
          systemPrompt: { section() {} },
          get: (name) => name === 'tools' ? toolHost : undefined,
        },
        cancel() {
          child.cancelled = true
          events.push({ type: 'turn/end', data: { reason: { kind: 'aborted' } } })
          child.status = 'idle'
        },
        followup(message) {
          child.packets.push(message)
          child.status = 'running'
          queueMicrotask(async () => {
            try {
              await perform?.({ child, tools, target: child.ctx.__aitBox?.target })
              if (!child.cancelled) events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
            } catch (failure) {
              child.failure = failure
              events.push({ type: 'turn/end', data: { reason: { kind: 'error', error: { message: failure.message } } } })
            } finally {
              child.status = 'idle'
            }
          })
        },
      }
      options.setup(child.ctx, child)
      children.push(child)
      return { agent: child, async dispose() {} }
    },
  }
  return { registry, parent, children }
}

function graph(title, skill) {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title,
    nodes: [
      { id: OUTLINE_ID, type: 'record', title: '大纲', body: '门外有一盏灯。' },
      { id: WRITER_ID, type: 'agent', title: '编剧', role: 'writer' },
      { id: SCRIPT_ID, type: 'record', title: '剧本' },
    ],
    edges: [
      { id: 'outline-writer', from: OUTLINE_ID, to: WRITER_ID, role: 'source' },
      { id: 'writer-script', from: WRITER_ID, to: SCRIPT_ID, role: 'target', priority: 1, loopLimit: 1 },
    ],
    skillAssignments: { record: [skill] },
  }
}

function linkedSkillTitles(project) {
  const nodes = new Map((project?.nodes || []).map((node) => [node.id, node]))
  return (project?.edges || [])
    .filter((edge) => edge.role === 'skill' && edge.to === WRITER_ID)
    .map((edge) => nodes.get(edge.from))
    .filter((node) => node?.type === 'skill')
    .map((node) => node.title)
}

test('two imported workflows keep their own record skills off the shared canvas defaults', { timeout: 40000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'skill-isolation-'))
  const cwd = path.join(root, 'theater')
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  for (const [name, sentence] of [
    ['default-method', 'DEFAULT-METHOD baseline guidance only.'],
    [SKILL_A, 'ALPHA-METHOD keep the red door shut.'],
    [SKILL_B, 'BETA-METHOD keep the green window open.'],
  ]) {
    const dir = path.join(cwd, '.agents', 'skills', name)
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${sentence}\n---\n\n${sentence}\n`)
  }
  const runs = []
  const llmCalls = []
  let generates = 0
  const bodyA = (await readSkillBody(cwd, SKILL_A))?.body || ''
  const bodyB = (await readSkillBody(cwd, SKILL_B))?.body || ''
  const bodySentinel = (await readSkillBody(cwd, 'default-method'))?.body || ''
  const methodA = skillMethod(SKILL_A, bodyA)
  const methodB = skillMethod(SKILL_B, bodyB)
  const methodSentinel = skillMethod('default-method', bodySentinel)
  const perform = async ({ child, tools, target }) => {
    const packet = child.packets.map(messageText).join('\n')
    const projectId = target?.projectId || ''
    const nodeType = target?.node?.type || ''
    runs.push({ projectId, nodeType, packet })
    if (nodeType !== 'record') throw new Error(`unexpected child target ${nodeType || 'none'}`)
    const tool = tools.get('edit_node')
    if (!tool) throw new Error('edit_node was not registered')
    const line = packet.includes(methodA) && !packet.includes(methodB) ? SCRIPT_LINE : 'other-workflow-line'
    const written = await tool.execute({ body: line })
    if (!written?.ok) throw new Error(`edit_node failed: ${JSON.stringify(written)}`)
  }
  const agents = fakeAgents(perform)
  agents.parent.session.header.cwd = cwd
  const services = {
    agents: agents.registry,
    agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) },
    llm: {
      async *stream() {
        llmCalls.push('llm')
        throw new Error('skill isolation must not call the model')
      },
    },
  }
  const ctx = { agents: agents.registry, get: (name) => services[name] }
  const store = createStore({})
  await store.snapshot()
  let theater = createTheater(ctx, store, createExtensions())
  const publicGenerate = theater.generate.bind(theater)
  theater.generate = (...args) => {
    generates += 1
    return publicGenerate(...args)
  }
  let reopened = null
  try {
    const catalog = await readSkills(cwd)
    for (const name of ['default-method', SKILL_A, SKILL_B]) {
      assert.ok(catalog.some((skill) => skill.name === name), name)
    }
    assert.ok(bodyA && bodyB && bodySentinel)
    assert.equal(bodyA.includes(bodyB), false)
    assert.equal(bodyB.includes(bodyA), false)
    assert.equal(bodyA.includes(bodySentinel), false)
    assert.equal(bodyB.includes(bodySentinel), false)
    const workflowA = graph('工作流A', SKILL_A)
    const workflowB = graph('工作流B', SKILL_B)
    assert.equal(workflowA.nodes.find((node) => node.id === SCRIPT_ID).body, undefined)
    assert.equal(workflowB.nodes.find((node) => node.id === SCRIPT_ID).body, undefined)
    assert.equal(workflowA.nodes.find((node) => node.id === SCRIPT_ID).body === SCRIPT_LINE, false)

    const settings = await theater.updateSettings({
      runMode: 'auto',
      skillMode: 'free',
      skillAssignments: { record: ['default-method'] },
    }, SESSION)
    assert.equal(settings.ok, true, JSON.stringify(settings))
    assert.deepEqual(settings.settings.skillAssignments, SENTINEL)

    const importedA = await theater.importOrchestration(workflowA, '', SESSION)
    assert.equal(importedA.ok, true, JSON.stringify(importedA))
    assert.equal(importedA.project.templateDraft, false)
    assert.equal(importedA.project.autoRun, true)
    assert.notEqual(importedA.settings?.paused, true)
    assert.deepEqual(importedA.settings.skillAssignments, SENTINEL)
    assert.deepEqual(importedA.project.skillAssignments, { record: [SKILL_A] })
    assert.deepEqual(linkedSkillTitles(importedA.project), [SKILL_A])
    const idA = importedA.project.id

    const importedB = await theater.importOrchestration(workflowB, '', SESSION)
    assert.equal(importedB.ok, true, JSON.stringify(importedB))
    assert.notEqual(importedB.project.id, idA)
    assert.deepEqual(importedB.settings.skillAssignments, SENTINEL)
    assert.deepEqual(importedB.project.skillAssignments, { record: [SKILL_B] })
    assert.deepEqual(linkedSkillTitles(importedB.project), [SKILL_B])
    const idB = importedB.project.id

    const stored = await loadCanvas(cwd)
    assert.deepEqual(stored.skillAssignments, SENTINEL)
    assert.deepEqual(stored.projects[idA].skillAssignments, { record: [SKILL_A] })
    assert.deepEqual(stored.projects[idB].skillAssignments, { record: [SKILL_B] })
    assert.equal(stored.projects[idA].nodes.find((node) => node.id === SCRIPT_ID).body || '', '')

    const exportedA = await theater.exportOrchestration(idA, '', SESSION)
    const exportedB = await theater.exportOrchestration(idB, '', SESSION)
    assert.equal(exportedA.ok, true, JSON.stringify(exportedA))
    assert.equal(exportedB.ok, true, JSON.stringify(exportedB))
    assert.deepEqual(exportedA.orchestration.skillAssignments, { record: [SKILL_A] })
    assert.deepEqual(exportedB.orchestration.skillAssignments, { record: [SKILL_B] })
    assert.equal(JSON.stringify(exportedA.orchestration.skillAssignments).includes(SKILL_B), false)
    assert.equal(JSON.stringify(exportedB.orchestration.skillAssignments).includes(SKILL_A), false)

    const deadline = Date.now() + 25000
    let scriptBody = ''
    let detail = ''
    while (Date.now() < deadline) {
      const failure = agents.children.map((child) => child.failure?.message).filter(Boolean).join('; ')
      if (failure) throw new Error(failure)
      const canvas = await loadCanvas(cwd)
      scriptBody = canvas?.projects?.[idA]?.nodes?.find((node) => node.id === SCRIPT_ID)?.body || ''
      const writer = canvas?.projects?.[idA]?.nodes?.find((node) => node.id === WRITER_ID)
      detail = JSON.stringify({
        scriptBody,
        writer: writer && { status: writer.status, error: writer.error },
        runs: runs.map((run) => ({ projectId: run.projectId, nodeType: run.nodeType, chars: run.packet.length })),
        children: agents.children.map((child) => ({ status: child.status, failed: Boolean(child.failure) })),
      })
      if (scriptBody === SCRIPT_LINE && writer?.status !== 'generating') break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    assert.equal(scriptBody, SCRIPT_LINE, detail)
    const aRuns = runs.filter((run) => run.projectId === idA)
    assert.ok(aRuns.length >= 1, detail)
    assert.ok(aRuns.some((run) => run.packet.includes(methodA)), detail)
    assert.equal(aRuns.some((run) => run.packet.includes(methodB)), false, detail)
    assert.equal(aRuns.some((run) => run.packet.includes(methodSentinel)), false, detail)
    assert.equal(generates, 0, detail)
    assert.deepEqual(llmCalls, [])

    const saved = await loadCanvas(cwd)
    assert.deepEqual(saved.skillAssignments, SENTINEL)
    assert.deepEqual(saved.projects[idA].skillAssignments, { record: [SKILL_A] })
    assert.deepEqual(saved.projects[idB].skillAssignments, { record: [SKILL_B] })
    assert.equal(saved.projects[idA].nodes.find((node) => node.id === SCRIPT_ID).body, SCRIPT_LINE)

    await theater.dispose()
    theater = null
    reopened = createTheater(ctx, store, createExtensions())
    const againA = await reopened.exportOrchestration(idA, '', SESSION)
    const againB = await reopened.exportOrchestration(idB, '', SESSION)
    assert.equal(againA.ok, true, JSON.stringify(againA))
    assert.equal(againB.ok, true, JSON.stringify(againB))
    assert.deepEqual(againA.orchestration.skillAssignments, { record: [SKILL_A] })
    assert.deepEqual(againB.orchestration.skillAssignments, { record: [SKILL_B] })
    const reloaded = await loadCanvas(cwd)
    assert.deepEqual(reloaded.skillAssignments, SENTINEL)
    assert.deepEqual(reloaded.projects[idA].skillAssignments, { record: [SKILL_A] })
    assert.deepEqual(reloaded.projects[idB].skillAssignments, { record: [SKILL_B] })
    assert.equal(reloaded.projects[idA].nodes.find((node) => node.id === SCRIPT_ID).body, SCRIPT_LINE)
  } finally {
    await reopened?.dispose().catch(() => {})
    await theater?.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
