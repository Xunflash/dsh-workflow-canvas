import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { nodeInputHash, normalizeProject, reviewRun, skillNamesOn } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { readSkillBody, saveCanvas } from '../src/workspace.js'

const SESSION = 'session-edge-skill-stale'
const PROJECT_ID = 'edge-stale1'
const LINKED_ID = 'writerlink'
const PLAIN_ID = 'writerplain'
const LINKED_SCRIPT = 'scriptlink'
const PLAIN_SCRIPT = 'scriptplain'
const EDGE_SKILL_ID = 'skilledge1'
const OTHER_SKILL_ID = 'skillother'
const EDGE_SKILL = 'edge-scene'
const OTHER_SKILL = 'other-scene'
const LINKED_TEXT = 'LINKED-WRITER the lantern sentence stays.'
const PLAIN_TEXT = 'PLAIN-WRITER the bowl sentence stays.'
const SCRIPT_LINE = 'EDGE-SCRIPT the door stays shut.'
const EDGE_A = 'EDGE-SKILL-A the blue door stays shut.'
const EDGE_B = 'EDGE-SKILL-B the blue door stays open.'
const OTHER_A = 'OTHER-SKILL-A the window stays open.'
const OTHER_B = 'OTHER-SKILL-B the window stays shut.'

function skillText(name, sentence) {
  return `---\nname: ${name}\ndescription: Method body used only as a checksum.\n---\n\n${sentence}\n`
}

function project() {
  return normalizeProject({
    id: PROJECT_ID,
    title: '边技能过期',
    executionSessionId: SESSION,
    leadSkillsInitialized: true,
    autoRun: false,
    skillAssignments: {},
    nodes: [
      { id: EDGE_SKILL_ID, type: 'skill', title: EDGE_SKILL, body: '节点正文不是技能全文。' },
      { id: OTHER_SKILL_ID, type: 'skill', title: OTHER_SKILL, body: '无关技能节点。' },
      {
        id: LINKED_ID,
        type: 'agent',
        role: 'writer',
        title: '边写手',
        body: LINKED_TEXT,
        collaboration: { skillNames: [] },
      },
      {
        id: PLAIN_ID,
        type: 'agent',
        role: 'writer',
        title: '无边写手',
        body: PLAIN_TEXT,
        collaboration: { skillNames: [] },
      },
      { id: LINKED_SCRIPT, type: 'record', title: '边剧本' },
      { id: PLAIN_SCRIPT, type: 'record', title: '无边剧本' },
    ],
    edges: [
      { id: 'edge-skill-1', from: EDGE_SKILL_ID, to: LINKED_ID, role: 'skill' },
      { id: 'edge-target-1', from: LINKED_ID, to: LINKED_SCRIPT, role: 'target', priority: 1, loopLimit: 4 },
      { id: 'edge-target-2', from: PLAIN_ID, to: PLAIN_SCRIPT, role: 'target', priority: 1, loopLimit: 4 },
    ],
  })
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
        followup() {
          child.status = 'running'
          queueMicrotask(async () => {
            try {
              await perform?.({ tools, target: child.ctx.__aitBox?.target })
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

async function openTheater(root) {
  const cwd = path.join(root, 'theater')
  await mkdir(cwd, { recursive: true })
  const previousProfile = process.env.DSH_PROFILE_DIR
  const previousFetch = globalThis.fetch
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const calls = []
  globalThis.fetch = async () => {
    calls.push('fetch')
    throw new Error('an edge skill review must not call an image gateway')
  }
  const runs = []
  const agents = fakeAgents(async ({ tools, target }) => {
    const nodeType = target?.node?.type || ''
    if (nodeType !== 'record') throw new Error(`unexpected child target ${nodeType || 'none'}`)
    runs.push(target.node.id)
    const tool = tools.get('edit_node')
    if (!tool) throw new Error('edit_node was not registered')
    const written = await tool.execute({ body: SCRIPT_LINE })
    if (!written?.ok) throw new Error(`edit_node failed: ${JSON.stringify(written)}`)
  })
  agents.parent.session.header.cwd = cwd
  const services = {
    agents: agents.registry,
    agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) },
    llm: {
      async *stream() {
        calls.push('llm')
        throw new Error('an edge skill review must not call the model')
      },
    },
  }
  const ctx = { agents: agents.registry, get: (name) => services[name] }
  const store = createStore({})
  await store.snapshot()
  const theater = createTheater(ctx, store, createExtensions())
  return {
    cwd,
    theater,
    agents,
    runs,
    calls,
    async shutdown() {
      await theater.dispose().catch(() => {})
      globalThis.fetch = previousFetch
      if (previousProfile == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previousProfile
    },
  }
}

function nodeById(project, id) {
  return project?.nodes?.find((node) => node.id === id) || null
}

function skillEdges(project, writerId) {
  return (project?.edges || []).filter((edge) => edge.role === 'skill' && edge.to === writerId)
}

async function view(handle) {
  const state = await handle.theater.state(SESSION)
  return state.project
}

test('changing an edge-linked skill body marks the done writer stale', { timeout: 60000 }, async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'edge-skill-stale-'))
  const handle = await openTheater(root)
  try {
    await mkdir(path.join(handle.cwd, '.agents', 'skills', EDGE_SKILL), { recursive: true })
    await mkdir(path.join(handle.cwd, '.agents', 'skills', OTHER_SKILL), { recursive: true })
    const edgeFile = path.join(handle.cwd, '.agents', 'skills', EDGE_SKILL, 'SKILL.md')
    const otherFile = path.join(handle.cwd, '.agents', 'skills', OTHER_SKILL, 'SKILL.md')
    await writeFile(edgeFile, skillText(EDGE_SKILL, EDGE_A))
    await writeFile(otherFile, skillText(OTHER_SKILL, OTHER_A))
    const edgeSkill = await readSkillBody(handle.cwd, EDGE_SKILL)
    const otherSkill = await readSkillBody(handle.cwd, OTHER_SKILL)
    assert.equal(edgeSkill?.body.includes(EDGE_A), true)
    assert.equal(otherSkill?.body.includes(OTHER_A), true)

    const saved = project()
    await saveCanvas(handle.cwd, {
      revision: 1,
      activeProjectId: saved.id,
      activeProjectBySession: { [SESSION]: saved.id },
      skillMode: 'preset',
      skillAssignments: {},
      runMode: 'manual',
      paused: true,
      autoRetry: 0,
      projects: { [saved.id]: saved },
    })

    const opened = await view(handle)
    const linked = nodeById(opened, LINKED_ID)
    const plain = nodeById(opened, PLAIN_ID)
    assert.equal(linked?.body, LINKED_TEXT)
    assert.equal(plain?.body, PLAIN_TEXT)
    assert.deepEqual(linked.collaboration.skillNames, [])
    assert.deepEqual(plain.collaboration.skillNames, [])
    assert.deepEqual(skillNamesOn(opened, linked), [EDGE_SKILL])
    assert.deepEqual(skillNamesOn(opened, plain), [])
    assert.equal(skillEdges(opened, LINKED_ID).length, 1)
    assert.equal(skillEdges(opened, PLAIN_ID).length, 0)

    const firstLinked = await handle.theater.generate(PROJECT_ID, LINKED_ID, SESSION)
    assert.equal(firstLinked.ok, true, JSON.stringify(firstLinked))
    const firstPlain = await handle.theater.generate(PROJECT_ID, PLAIN_ID, SESSION)
    assert.equal(firstPlain.ok, true, JSON.stringify(firstPlain))
    const sealed = await view(handle)
    const sealedLinked = nodeById(sealed, LINKED_ID)
    const sealedPlain = nodeById(sealed, PLAIN_ID)
    const failure = handle.agents.children.map((child) => child.failure?.message).filter(Boolean).join('; ')
    assert.equal(failure, '')
    assert.equal(sealedLinked.status, 'done', sealedLinked.error)
    assert.equal(sealedPlain.status, 'done', sealedPlain.error)
    assert.equal(sealedLinked.body, LINKED_TEXT)
    assert.equal(sealedPlain.body, PLAIN_TEXT)
    assert.deepEqual(sealedLinked.collaboration.skillNames, [])
    assert.deepEqual(skillEdges(sealed, PLAIN_ID), [])
    assert.deepEqual(handle.runs, [LINKED_SCRIPT, PLAIN_SCRIPT])
    const linkedSeal = nodeInputHash(sealed, sealedLinked, { [EDGE_SKILL]: edgeSkill.checksum }).hash
    assert.equal(sealedLinked.inputHash, linkedSeal)
    assert.equal(sealedPlain.inputHash, nodeInputHash(sealed, sealedPlain, { [OTHER_SKILL]: otherSkill.checksum }).hash)
    assert.equal(reviewRun(sealed, LINKED_ID, { [EDGE_SKILL]: edgeSkill.checksum }).nodes.find((node) => node.id === LINKED_ID).action, 'ready')
    assert.equal(reviewRun(sealed, PLAIN_ID, { [OTHER_SKILL]: otherSkill.checksum }).nodes.find((node) => node.id === PLAIN_ID).action, 'ready')

    await writeFile(edgeFile, skillText(EDGE_SKILL, EDGE_B))
    const changedEdge = await readSkillBody(handle.cwd, EDGE_SKILL)
    assert.notEqual(changedEdge.checksum, edgeSkill.checksum)
    assert.equal(changedEdge.body.includes(EDGE_A), false)
    const beforeReview = await view(handle)
    const beforeLinked = nodeById(beforeReview, LINKED_ID)
    const beforePlain = nodeById(beforeReview, PLAIN_ID)
    assert.equal(beforeLinked.body, LINKED_TEXT)
    assert.equal(beforePlain.body, PLAIN_TEXT)
    assert.equal(beforePlain.inputHash, sealedPlain.inputHash)
    const staleReview = reviewRun(beforeReview, LINKED_ID, { [EDGE_SKILL]: changedEdge.checksum })
    assert.equal(staleReview.nodes.find((node) => node.id === LINKED_ID).action, 'stale')
    const rested = await handle.theater.generate(PROJECT_ID, LINKED_ID, SESSION)
    assert.equal(rested.ok, true, JSON.stringify(rested))
    const afterEdge = await view(handle)
    const restaled = nodeById(afterEdge, LINKED_ID)
    const untouched = nodeById(afterEdge, PLAIN_ID)
    assert.equal(handle.runs.at(-1), LINKED_SCRIPT)
    assert.equal(handle.runs.length, 3)
    assert.equal(restaled.body, LINKED_TEXT)
    assert.equal(untouched.body, PLAIN_TEXT)
    assert.equal(restaled.status, 'done', restaled.error)
    assert.notEqual(restaled.inputHash, sealedLinked.inputHash)
    assert.equal(restaled.inputHash, nodeInputHash(afterEdge, restaled, { [EDGE_SKILL]: changedEdge.checksum }).hash)
    assert.equal(untouched.inputHash, sealedPlain.inputHash)
    assert.equal(reviewRun(afterEdge, PLAIN_ID, {
      [EDGE_SKILL]: changedEdge.checksum,
      [OTHER_SKILL]: otherSkill.checksum,
    }).nodes.find((node) => node.id === PLAIN_ID).action, 'ready')

    await writeFile(otherFile, skillText(OTHER_SKILL, OTHER_B))
    const changedOther = await readSkillBody(handle.cwd, OTHER_SKILL)
    assert.notEqual(changedOther.checksum, otherSkill.checksum)
    const plainBefore = await view(handle)
    const runsBefore = handle.runs.length
    const held = await handle.theater.generate(PROJECT_ID, PLAIN_ID, SESSION)
    assert.equal(held.ok, true, JSON.stringify(held))
    const afterOther = await view(handle)
    const heldPlain = nodeById(afterOther, PLAIN_ID)
    const heldLinked = nodeById(afterOther, LINKED_ID)
    assert.equal(handle.runs.length, runsBefore)
    assert.equal(heldPlain.body, PLAIN_TEXT)
    assert.equal(heldLinked.body, LINKED_TEXT)
    assert.equal(heldPlain.status, 'done', heldPlain.error)
    assert.equal(heldPlain.inputHash, nodeById(plainBefore, PLAIN_ID).inputHash)
    assert.equal(skillEdges(afterOther, PLAIN_ID).length, 0)
    assert.equal(reviewRun(afterOther, PLAIN_ID, { [OTHER_SKILL]: changedOther.checksum }).nodes.find((node) => node.id === PLAIN_ID).action, 'ready')
    assert.equal(handle.calls.length, 0)
    t.diagnostic(JSON.stringify({
      sealed: sealedLinked.inputHash,
      restaled: restaled.inputHash,
      plain: heldPlain.inputHash,
      runs: handle.runs,
    }))
  } finally {
    await handle.shutdown()
    await rm(root, { recursive: true, force: true })
  }
})
