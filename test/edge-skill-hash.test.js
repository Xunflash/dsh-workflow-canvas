import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { readSkillBody } from '../src/workspace.js'

const OUTLINE_ID = 'outline01'
const WRITER_ID = 'writer001'
const SCRIPT_ID = 'script001'
const SKILL_ID = 'skill0001'
const SKILL_NAME = 'edge-only-scene'
const CARRIED_A = 'EDGE-CARRIED-A the lantern stays behind the door.'
const CARRIED_B = 'EDGE-CARRIED-B the blue bowl is under the table.'
const CATALOG_A = 'EDGE-CATALOG-A the window stays open.'
const CATALOG_B = 'EDGE-CATALOG-B the window stays shut.'
const SCRIPT_LINE = 'EDGE-SCRIPT the door stays shut.'

function messageText(message) {
  const content = message?.content || message?.message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((item) => typeof item?.text === 'string' ? item.text : '').join('\n')
  return ''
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
      { id: WRITER_ID, type: 'agent', title: '编剧', role: 'writer', collaboration: { skillNames: [] } },
      { id: SCRIPT_ID, type: 'record', title: '剧本', collaboration: { skillNames: [] } },
      { id: SKILL_ID, type: 'skill', title: SKILL_NAME },
    ],
    edges: [
      { id: 'outline-writer', from: OUTLINE_ID, to: WRITER_ID, role: 'source' },
      { id: 'writer-script', from: WRITER_ID, to: SCRIPT_ID, role: 'target', priority: 1, loopLimit: 1 },
      { id: 'skill-writer', from: SKILL_ID, to: WRITER_ID, role: 'skill' },
    ],
    skillFiles: [{ name: SKILL_NAME, body }],
  }
}

function catalogText(sentence) {
  return `---\nname: ${SKILL_NAME}\ndescription: Catalog method for the edge-only scene skill.\n---\n\n${sentence}\n`
}

function skillEdgesTo(project, nodeId) {
  return (project?.edges || []).filter((edge) => edge.role === 'skill' && edge.to === nodeId)
}

function linkedSkillTitles(project) {
  const nodes = new Map((project?.nodes || []).map((node) => [node.id, node]))
  return skillEdgesTo(project, WRITER_ID)
    .map((edge) => nodes.get(edge.from))
    .filter((node) => node?.type === 'skill')
    .map((node) => node.title)
}

function carriedBody(project) {
  const matches = (Array.isArray(project?.skillFiles) ? project.skillFiles : []).filter((item) => item?.name === SKILL_NAME)
  assert.equal(matches.length, 1, JSON.stringify(project?.skillFiles))
  return matches[0].body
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

function insideRoot(file, root) {
  const resolved = path.resolve(file)
  const base = path.resolve(root)
  return resolved === base || resolved.startsWith(base + path.sep)
}

async function openTheater(label, sessionId) {
  const root = await mkdtemp(path.join(tmpdir(), label))
  const cwd = path.join(root, 'theater')
  await mkdir(cwd, { recursive: true })
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const llmCalls = []
  const perform = async ({ child, tools, target }) => {
    const packet = child.packets.map(messageText).join('\n')
    child.packet = packet
    const nodeType = target?.node?.type || ''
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
        throw new Error('an edge-only skill hash must not call the model')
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
    llmCalls,
    skillDir: path.join(cwd, '.agents', 'skills', SKILL_NAME),
    skillFile: path.join(cwd, '.agents', 'skills', SKILL_NAME, 'SKILL.md'),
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

async function settledHashes(handle, sessionId, projectId) {
  const deadline = Date.now() + 20000
  let detail = ''
  while (Date.now() < deadline) {
    const failure = handle.agents.children.map((child) => child.failure?.message).filter(Boolean).join('; ')
    if (failure) throw new Error(failure)
    const view = await handle.theater.state(sessionId)
    const project = view.project
    const writer = project?.id === projectId ? project.nodes.find((node) => node.id === WRITER_ID) : null
    const script = project?.id === projectId ? project.nodes.find((node) => node.id === SCRIPT_ID) : null
    const hash = writer?.inputHash || ''
    const scriptHash = script?.inputHash || ''
    const busy = handle.agents.children.some((child) => child.status === 'running')
    detail = JSON.stringify({
      active: project?.id || '',
      linked: linkedSkillTitles(project),
      skills: writer?.collaboration?.skillNames || [],
      scriptSkills: script?.collaboration?.skillNames || [],
      scriptSkillEdges: project?.id === projectId ? skillEdgesTo(project, SCRIPT_ID).length : -1,
      status: writer?.status || '',
      error: writer?.error || '',
      hash,
      scriptHash,
      script: script?.body || '',
      busy,
    })
    if (writer?.status === 'error') throw new Error(detail)
    if (project?.id === projectId && writer?.status === 'done' && /^[a-f0-9]{64}$/.test(hash) && /^[a-f0-9]{64}$/.test(scriptHash) && script?.body === SCRIPT_LINE && !busy) {
      return {
        writer: hash,
        script: scriptHash,
        skillNames: writer.collaboration?.skillNames || [],
        scriptSkillNames: script.collaboration?.skillNames || [],
        linked: linkedSkillTitles(project),
        scriptSkillEdges: skillEdgesTo(project, SCRIPT_ID).length,
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`writer hash was not stored: ${detail}`)
}

test('a skill linked only by an edge changes the writer input hash', { timeout: 120000 }, async (t) => {
  const sessionId = 'session-edge-skill-hash'
  const handle = await openTheater('edge-skill-hash-', sessionId)
  const hashes = {}
  try {
    assert.equal(insideRoot(handle.cwd, handle.root), true)
    assert.equal(insideRoot(handle.skillFile, handle.root), true)
    assert.equal(path.resolve(handle.root).startsWith(path.resolve(tmpdir()) + path.sep), true)
    assert.equal(await readSkillBody(handle.cwd, SKILL_NAME), null)
    assert.equal(await absent(handle.skillFile), true)

    await mkdir(path.join(handle.cwd, '.agents', 'skills', 'base-method'), { recursive: true })
    await writeFile(path.join(handle.cwd, '.agents', 'skills', 'base-method', 'SKILL.md'), '---\nname: base-method\ndescription: Base method skill.\n---\n\nBase method.\n')

    const settings = await handle.theater.updateSettings({
      runMode: 'auto',
      skillMode: 'preset',
      skillAssignments: { record: ['base-method'] },
    }, sessionId)
    assert.equal(settings.ok, true, JSON.stringify(settings))

    const first = await handle.theater.importOrchestration(graph('边技能甲', CARRIED_A), '', sessionId)
    assert.equal(first.ok, true, JSON.stringify(first))
    assert.equal(first.project.templateDraft, false)
    assert.notEqual(first.settings?.paused, true)
    assert.equal(carriedBody(first.project), CARRIED_A)
    assert.deepEqual(linkedSkillTitles(first.project), [SKILL_NAME, 'base-method'])
    assert.equal(skillEdgesTo(first.project, WRITER_ID).length, 2)
    assert.equal(skillEdgesTo(first.project, SCRIPT_ID).length, 0)
    const writer = first.project.nodes.find((node) => node.id === WRITER_ID)
    const script = first.project.nodes.find((node) => node.id === SCRIPT_ID)
    assert.deepEqual(writer.collaboration.skillNames, ['base-method', SKILL_NAME], JSON.stringify(writer.collaboration))
    assert.deepEqual(script.collaboration.skillNames, [], JSON.stringify(script.collaboration))
    const withoutCatalogA = await settledHashes(handle, sessionId, first.project.id)
    assert.deepEqual(withoutCatalogA.skillNames, ['base-method', SKILL_NAME])
    assert.deepEqual(withoutCatalogA.linked, [SKILL_NAME, 'base-method'])
    assert.deepEqual(withoutCatalogA.scriptSkillNames, [])
    assert.equal(withoutCatalogA.scriptSkillEdges, 0)
    hashes.withoutCatalogA = withoutCatalogA.writer
    hashes.untouchedA = withoutCatalogA.script

    const second = await handle.theater.importOrchestration(graph('边技能乙', CARRIED_B), '', sessionId)
    assert.equal(second.ok, true, JSON.stringify(second))
    assert.notEqual(second.project.id, first.project.id)
    assert.equal(carriedBody(second.project), CARRIED_B)
    assert.deepEqual(linkedSkillTitles(second.project), [SKILL_NAME, 'base-method'])
    const secondWriter = second.project.nodes.find((node) => node.id === WRITER_ID)
    assert.deepEqual(secondWriter.collaboration.skillNames, ['base-method', SKILL_NAME], JSON.stringify(secondWriter.collaboration))
    const withoutCatalogB = await settledHashes(handle, sessionId, second.project.id)
    assert.deepEqual(withoutCatalogB.skillNames, ['base-method', SKILL_NAME])
    assert.deepEqual(withoutCatalogB.scriptSkillNames, [])
    assert.equal(withoutCatalogB.scriptSkillEdges, 0)
    hashes.withoutCatalogB = withoutCatalogB.writer
    hashes.untouchedB = withoutCatalogB.script
    assert.notEqual(hashes.withoutCatalogB, hashes.withoutCatalogA)
    assert.equal(hashes.untouchedB, hashes.untouchedA)
    assert.equal(await readSkillBody(handle.cwd, SKILL_NAME), null)
    assert.equal(await absent(handle.skillFile), true)

    const catalogA = catalogText(CATALOG_A)
    assert.equal(catalogA.includes(CARRIED_A), false)
    assert.equal(catalogA.includes(CARRIED_B), false)
    await mkdir(handle.skillDir, { recursive: true })
    await writeFile(handle.skillFile, catalogA)
    assert.equal((await readSkillBody(handle.cwd, SKILL_NAME))?.body, catalogA)

    const catalogFirst = await handle.theater.importOrchestration(graph('目录优先甲', CARRIED_A), '', sessionId)
    assert.equal(catalogFirst.ok, true, JSON.stringify(catalogFirst))
    assert.equal(carriedBody(catalogFirst.project), CARRIED_A)
    assert.deepEqual(linkedSkillTitles(catalogFirst.project), [SKILL_NAME, 'base-method'])
    const catalogWriter = catalogFirst.project.nodes.find((node) => node.id === WRITER_ID)
    assert.deepEqual(catalogWriter.collaboration.skillNames, ['base-method', SKILL_NAME])
    const catalogSettledA = await settledHashes(handle, sessionId, catalogFirst.project.id)
    assert.deepEqual(catalogSettledA.skillNames, ['base-method', SKILL_NAME])
    hashes.catalogA = catalogSettledA.writer
    hashes.untouchedCatalogA = catalogSettledA.script

    const catalogSecond = await handle.theater.importOrchestration(graph('目录优先乙', CARRIED_B), '', sessionId)
    assert.equal(catalogSecond.ok, true, JSON.stringify(catalogSecond))
    assert.equal(carriedBody(catalogSecond.project), CARRIED_B)
    const catalogSettledB = await settledHashes(handle, sessionId, catalogSecond.project.id)
    assert.deepEqual(catalogSettledB.skillNames, ['base-method', SKILL_NAME])
    assert.deepEqual(catalogSettledB.scriptSkillNames, [])
    hashes.catalogB = catalogSettledB.writer
    hashes.untouchedCatalogB = catalogSettledB.script
    assert.equal(hashes.catalogB, hashes.catalogA)
    assert.notEqual(hashes.catalogA, hashes.withoutCatalogA)
    assert.equal(hashes.untouchedCatalogA, hashes.untouchedA)
    assert.equal(hashes.untouchedCatalogB, hashes.untouchedA)

    const catalogB = catalogText(CATALOG_B)
    assert.notEqual(catalogB, catalogA)
    await writeFile(handle.skillFile, catalogB)
    assert.equal((await readSkillBody(handle.cwd, SKILL_NAME))?.body, catalogB)
    const catalogChanged = await handle.theater.importOrchestration(graph('目录改文', CARRIED_A), '', sessionId)
    assert.equal(catalogChanged.ok, true, JSON.stringify(catalogChanged))
    assert.equal(carriedBody(catalogChanged.project), CARRIED_A)
    const changed = await settledHashes(handle, sessionId, catalogChanged.project.id)
    assert.deepEqual(changed.skillNames, ['base-method', SKILL_NAME])
    assert.deepEqual(changed.scriptSkillNames, [])
    assert.equal(changed.scriptSkillEdges, 0)
    hashes.catalogChanged = changed.writer
    hashes.untouchedChanged = changed.script
    assert.notEqual(hashes.catalogChanged, hashes.catalogA)
    assert.equal(hashes.untouchedChanged, hashes.untouchedA)
    assert.notEqual(hashes.withoutCatalogA, hashes.untouchedA)
    assert.equal(await readSkillBody(handle.cwd, SKILL_NAME).then((skill) => skill?.body), catalogB)
    assert.equal(handle.llmCalls.length, 0)
    t.diagnostic(JSON.stringify(hashes))
  } finally {
    await closeTheater(handle)
  }
})
