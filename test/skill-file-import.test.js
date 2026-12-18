import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { loadCanvas, readSkillBody, readSkills } from '../src/workspace.js'

const OUTLINE_ID = 'outline01'
const WRITER_ID = 'writer001'
const SCRIPT_ID = 'script001'
const WRITER_TWO = 'writer002'
const SCRIPT_TWO = 'script002'
const SKILL_NAME = 'carried-scene'
const SENTINEL = { record: ['default-method'] }
const CARRIED = 'CARRIED-SCENE-MARKER the lantern stays behind the door.'
const OTHER = 'CARRIED-SCENE-OTHER the blue bowl is under the table.'
const CATALOG_SENTENCE = 'CATALOG-SCENE-MARKER the window stays open.'
const SCRIPT_LINE = 'CARRIED-SCRIPT the door stays shut.'

function messageText(message) {
  const content = message?.content || message?.message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((item) => typeof item?.text === 'string' ? item.text : '').join('\n')
  return ''
}

function skillMethodContains(packet, name, sentence) {
  const marker = `## SKILL METHOD (subordinate to AGENT TASK)\n${name}\n`
  const at = packet.indexOf(marker)
  if (at < 0) return false
  const next = packet.indexOf('\n\n## ', at + marker.length)
  const section = packet.slice(at, next === -1 ? undefined : next)
  return section.includes(sentence)
}

function fakeAgents(sessionId, perform) {
  const children = []
  const parent = {
    id: sessionId,
    status: 'idle',
    session: { id: sessionId, header: { id: sessionId, createdAt: 100, agentPreset: 'theater' }, append() {} },
    followup() {},
    steer() {},
  }
  const registry = {
    get(id) { return id === sessionId ? parent : children.find((child) => child.id === id) },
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
          header: { id: options.sessionId, createdAt: Date.now(), parentSession: sessionId, ...options.meta },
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

function graph(title, body) {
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
    skillAssignments: { record: [SKILL_NAME] },
    skillFiles: [{ name: SKILL_NAME, body }],
  }
}

function carriedEntry(files) {
  const matches = (Array.isArray(files) ? files : []).filter((item) => item && item.name === SKILL_NAME)
  assert.equal(matches.length, 1, JSON.stringify(files))
  return matches[0]
}

function linkedSkillTitles(project, writerId = WRITER_ID) {
  const nodes = new Map((project?.nodes || []).map((node) => [node.id, node]))
  return (project?.edges || [])
    .filter((edge) => edge.role === 'skill' && edge.to === writerId)
    .map((edge) => nodes.get(edge.from))
    .filter((node) => node?.type === 'skill')
    .map((node) => node.title)
}

async function absent(file) {
  try {
    await access(file)
    return false
  } catch (error) {
    if (error?.code === 'ENOENT') return true
    throw error
  }
}

async function openTheater(label, sessionId) {
  const root = await mkdtemp(path.join(tmpdir(), label))
  const cwd = path.join(root, 'theater')
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const runs = []
  const llmCalls = []
  const perform = async ({ child, tools, target }) => {
    const packet = child.packets.map(messageText).join('\n')
    const projectId = target?.projectId || ''
    const nodeType = target?.node?.type || ''
    runs.push({ projectId, nodeType, packet })
    if (nodeType !== 'record') throw new Error(`unexpected child target ${nodeType || 'none'}`)
    const tool = tools.get('edit_node')
    if (!tool) throw new Error('edit_node was not registered')
    const written = await tool.execute({ body: SCRIPT_LINE })
    if (!written?.ok) throw new Error(`edit_node failed: ${JSON.stringify(written)}`)
  }
  const agents = fakeAgents(sessionId, perform)
  agents.parent.session.header.cwd = cwd
  const services = {
    agents: agents.registry,
    agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) },
    llm: {
      async *stream() {
        llmCalls.push('llm')
        throw new Error('a carried skill file must not call the model')
      },
    },
  }
  const ctx = { agents: agents.registry, get: (name) => services[name] }
  const store = createStore({})
  await store.snapshot()
  const theater = createTheater(ctx, store, createExtensions())
  return {
    root,
    cwd,
    previous,
    theater,
    agents,
    runs,
    llmCalls,
    skillDir: path.join(cwd, '.agents', 'skills', SKILL_NAME),
  }
}

async function closeTheater(handle) {
  await handle?.theater?.dispose?.().catch(() => {})
  if (handle?.previous == null) delete process.env.DSH_PROFILE_DIR
  else process.env.DSH_PROFILE_DIR = handle.previous
  if (!handle?.root) return
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rm(handle.root, { recursive: true, force: true })
      return
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
  }
}

async function scriptPacket(handle, projectId) {
  const deadline = Date.now() + 20000
  let detail = ''
  let packet = ''
  while (Date.now() < deadline) {
    const failure = handle.agents.children.map((child) => child.failure?.message).filter(Boolean).join('; ')
    if (failure) throw new Error(failure)
    const run = handle.runs.find((item) => item.projectId === projectId && item.nodeType === 'record')
    if (run) packet = run.packet
    const canvas = await loadCanvas(handle.cwd)
    const project = canvas?.projects?.[projectId]
    const writer = project?.nodes?.find((node) => node.id === WRITER_ID)
    const script = project?.nodes?.find((node) => node.id === SCRIPT_ID)
    const busy = handle.agents.children.some((child) => child.status === 'running')
    detail = JSON.stringify({
      linked: linkedSkillTitles(project),
      script: script?.body || '',
      writer: writer && { status: writer.status, error: writer.error },
      runs: handle.runs.map((item) => ({ projectId: item.projectId, nodeType: item.nodeType, chars: item.packet.length })),
    })
    if (packet && script?.body === SCRIPT_LINE && writer?.status !== 'generating' && !busy) return { packet, detail }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return { packet, detail }
}

test('an imported skill file reaches the writer when the catalog lacks that name', { timeout: 40000 }, async () => {
  const sessionId = 'session-skill-file-carried'
  const handle = await openTheater('skill-file-carried-', sessionId)
  try {
    const catalog = await readSkills(handle.cwd)
    assert.equal(catalog.some((skill) => skill.name === SKILL_NAME), false)
    assert.equal(await readSkillBody(handle.cwd, SKILL_NAME), null)
    const workflow = graph('携带技能', CARRIED)
    const other = graph('另一份携带技能', OTHER)
    assert.equal(workflow.nodes.find((node) => node.id === SCRIPT_ID).body, undefined)
    assert.notEqual(CARRIED, OTHER)
    assert.equal(workflow.skillFiles[0].body.includes(OTHER), false)
    assert.equal(other.skillFiles[0].body.includes(CARRIED), false)

    const settings = await handle.theater.updateSettings({
      runMode: 'auto',
      skillMode: 'free',
      skillAssignments: { record: ['default-method'] },
    }, sessionId)
    assert.equal(settings.ok, true, JSON.stringify(settings))
    assert.deepEqual(settings.settings.skillAssignments, SENTINEL)

    const imported = await handle.theater.importOrchestration(workflow, '', sessionId)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.templateDraft, false)
    assert.notEqual(imported.settings?.paused, true)
    assert.deepEqual(imported.settings.skillAssignments, SENTINEL)
    assert.equal(imported.project.nodes.find((node) => node.id === SCRIPT_ID).body || '', '')
    const idA = imported.project.id
    assert.equal(await absent(handle.skillDir), true)
    assert.equal(await absent(path.join(handle.skillDir, 'SKILL.md')), true)
    assert.equal(await readSkillBody(handle.cwd, SKILL_NAME), null)

    const exported = await handle.theater.exportOrchestration(idA, '', sessionId)
    assert.equal(exported.ok, true, JSON.stringify(exported))
    assert.deepEqual(carriedEntry(exported.orchestration.skillFiles), { name: SKILL_NAME, body: CARRIED })

    const { packet, detail } = await scriptPacket(handle, idA)
    assert.ok(packet, detail)
    assert.equal(skillMethodContains(packet, SKILL_NAME, CARRIED), true, `${detail}\n${packet.slice(0, 1200)}`)
    assert.equal(packet.includes(OTHER), false)
    assert.equal(handle.llmCalls.length, 0)
    assert.equal(await absent(handle.skillDir), true)
    assert.equal(await readSkillBody(handle.cwd, SKILL_NAME), null)

    const settled = await handle.theater.exportOrchestration(idA, '', sessionId)
    assert.equal(settled.ok, true, JSON.stringify(settled))
    assert.deepEqual(carriedEntry(settled.orchestration.skillFiles), { name: SKILL_NAME, body: CARRIED })

    const importedOther = await handle.theater.importOrchestration(other, '', sessionId)
    assert.equal(importedOther.ok, true, JSON.stringify(importedOther))
    assert.notEqual(importedOther.project.id, idA)
    assert.deepEqual(importedOther.settings.skillAssignments, SENTINEL)
    const again = await handle.theater.exportOrchestration(idA, '', sessionId)
    const exportedOther = await handle.theater.exportOrchestration(importedOther.project.id, '', sessionId)
    assert.equal(again.ok, true, JSON.stringify(again))
    assert.equal(exportedOther.ok, true, JSON.stringify(exportedOther))
    assert.deepEqual(again.orchestration, settled.orchestration)
    assert.deepEqual(carriedEntry(again.orchestration.skillFiles), { name: SKILL_NAME, body: CARRIED })
    assert.equal(JSON.stringify(again.orchestration.skillFiles).includes(OTHER), false)
    assert.deepEqual(carriedEntry(exportedOther.orchestration.skillFiles), { name: SKILL_NAME, body: OTHER })
    assert.equal(JSON.stringify(exportedOther.orchestration.skillFiles).includes(CARRIED), false)

    const stored = await loadCanvas(handle.cwd)
    assert.deepEqual(stored.skillAssignments, SENTINEL)
    assert.deepEqual(carriedEntry(again.orchestration.skillFiles), { name: SKILL_NAME, body: CARRIED })
    assert.equal(await absent(path.join(handle.cwd, '.agents', 'skills', SKILL_NAME, 'SKILL.md')), true)
    assert.equal(await readSkillBody(handle.cwd, SKILL_NAME), null)
  } finally {
    await closeTheater(handle)
  }
})

test('a catalog skill of the same name wins over the carried body', { timeout: 40000 }, async () => {
  const sessionId = 'session-skill-file-catalog'
  const handle = await openTheater('skill-file-catalog-', sessionId)
  try {
    const catalogBody = `---\nname: ${SKILL_NAME}\ndescription: Catalog method for the same skill name.\n---\n\n${CATALOG_SENTENCE}\n`
    assert.equal(catalogBody.includes(CARRIED), false)
    assert.equal(CARRIED.includes(CATALOG_SENTENCE), false)
    await mkdir(path.join(handle.cwd, '.agents', 'skills', SKILL_NAME), { recursive: true })
    await writeFile(path.join(handle.skillDir, 'SKILL.md'), catalogBody)
    const catalog = await readSkills(handle.cwd)
    assert.equal(catalog.some((skill) => skill.name === SKILL_NAME), true)
    const onDisk = await readSkillBody(handle.cwd, SKILL_NAME)
    assert.equal(onDisk?.body, catalogBody)

    const workflow = graph('目录优先', CARRIED)
    assert.equal(workflow.nodes.find((node) => node.id === SCRIPT_ID).body, undefined)
    const settings = await handle.theater.updateSettings({
      runMode: 'auto',
      skillMode: 'free',
      skillAssignments: { record: ['default-method'] },
    }, sessionId)
    assert.equal(settings.ok, true, JSON.stringify(settings))
    assert.deepEqual(settings.settings.skillAssignments, SENTINEL)

    const imported = await handle.theater.importOrchestration(workflow, '', sessionId)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.deepEqual(imported.settings.skillAssignments, SENTINEL)
    assert.equal(imported.project.nodes.find((node) => node.id === SCRIPT_ID).body || '', '')
    const id = imported.project.id
    const { packet, detail } = await scriptPacket(handle, id)
    assert.ok(packet, detail)
    assert.equal(skillMethodContains(packet, SKILL_NAME, CATALOG_SENTENCE), true, `${detail}\n${packet.slice(0, 1200)}`)
    assert.equal(packet.includes(CARRIED), false, packet.slice(0, 1200))
    const exported = await handle.theater.exportOrchestration(id, '', sessionId)
    assert.equal(exported.ok, true, JSON.stringify(exported))
    const entry = carriedEntry(exported.orchestration.skillFiles)
    assert.equal(entry.body.includes(CATALOG_SENTENCE), true)
    assert.equal(entry.body.includes(CARRIED), false)
    assert.equal(handle.llmCalls.length, 0)
    assert.equal(await readFile(path.join(handle.skillDir, 'SKILL.md'), 'utf8'), catalogBody)
    const stored = await loadCanvas(handle.cwd)
    assert.deepEqual(stored.skillAssignments, SENTINEL)
  } finally {
    await closeTheater(handle)
  }
})

test('a connected writer is linked to the carried skill when the catalog lacks that name', { timeout: 40000 }, async () => {
  const sessionId = 'session-skill-file-connect'
  const handle = await openTheater('skill-file-connect-', sessionId)
  try {
    const catalog = await readSkills(handle.cwd)
    assert.equal(catalog.some((skill) => skill.name === SKILL_NAME), false)
    assert.equal(await readSkillBody(handle.cwd, SKILL_NAME), null)
    const workflow = graph('连接携带技能', CARRIED)
    assert.equal(workflow.nodes.find((node) => node.id === SCRIPT_ID).body, undefined)
    assert.deepEqual(workflow.skillAssignments, { record: [SKILL_NAME] })
    assert.deepEqual(workflow.skillFiles, [{ name: SKILL_NAME, body: CARRIED }])

    const settings = await handle.theater.updateSettings({
      runMode: 'manual',
      skillMode: 'free',
      skillAssignments: { record: ['default-method'] },
    }, sessionId)
    assert.equal(settings.ok, true, JSON.stringify(settings))
    assert.deepEqual(settings.settings.skillAssignments, SENTINEL)

    const paused = await handle.theater.setControls({ paused: true }, sessionId)
    assert.equal(paused.ok, true, JSON.stringify(paused))
    assert.equal(paused.paused, true)

    const imported = await handle.theater.importOrchestration(workflow, '', sessionId)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.templateDraft, false)
    assert.deepEqual(imported.settings.skillAssignments, SENTINEL)
    assert.equal(imported.project.nodes.find((node) => node.id === SCRIPT_ID).body || '', '')
    const idA = imported.project.id
    assert.equal(await absent(handle.skillDir), true)
    assert.equal(await absent(path.join(handle.skillDir, 'SKILL.md')), true)
    assert.equal(await readSkillBody(handle.cwd, SKILL_NAME), null)

    const opened = await loadCanvas(handle.cwd)
    const importedProject = opened?.projects?.[idA]
    assert.deepEqual(linkedSkillTitles(importedProject), [SKILL_NAME])

    const writer = await handle.theater.upsertNode(idA, {
      id: WRITER_TWO, type: 'agent', title: '第二编剧', role: 'writer',
    }, sessionId)
    assert.equal(writer.ok, true, JSON.stringify(writer))
    const script = await handle.theater.upsertNode(idA, {
      id: SCRIPT_TWO, type: 'record', title: '第二剧本',
    }, sessionId)
    assert.equal(script.ok, true, JSON.stringify(script))
    const connected = await handle.theater.connect(idA, WRITER_TWO, SCRIPT_TWO, sessionId, 'target', { priority: 1, loopLimit: 1 })
    assert.equal(connected.ok, true, JSON.stringify(connected))
    assert.equal(connected.edge?.from, WRITER_TWO)
    assert.equal(connected.edge?.to, SCRIPT_TWO)
    assert.equal(connected.edge?.role, 'target')

    const stored = await loadCanvas(handle.cwd)
    const project = stored?.projects?.[idA]
    assert.deepEqual(linkedSkillTitles(project, WRITER_TWO), [SKILL_NAME])
    assert.deepEqual(linkedSkillTitles(project), [SKILL_NAME])
    assert.equal(handle.runs.length, 0)
    assert.equal(handle.llmCalls.length, 0)
    assert.equal((await readSkills(handle.cwd)).some((skill) => skill.name === SKILL_NAME), false)
    assert.equal(await absent(handle.skillDir), true)
    assert.equal(await absent(path.join(handle.cwd, '.agents', 'skills', SKILL_NAME, 'SKILL.md')), true)
    assert.equal(await readSkillBody(handle.cwd, SKILL_NAME), null)

    const exported = await handle.theater.exportOrchestration(idA, '', sessionId)
    assert.equal(exported.ok, true, JSON.stringify(exported))
    assert.deepEqual(carriedEntry(exported.orchestration.skillFiles), { name: SKILL_NAME, body: CARRIED })
    assert.deepEqual(stored.skillAssignments, SENTINEL)
  } finally {
    await closeTheater(handle)
  }
})
