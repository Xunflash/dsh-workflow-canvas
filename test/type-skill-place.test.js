import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const WRITER_ID = 'writer0001'
const CARD_ID = 'card000001'
const DECLARED_TYPE = 'scene-card'
const BARE_TYPE = 'bare-card'
const IMPORT_TYPE = 'import-card'
const SKILL_NAME = 'scene-note'

test('placeTypeSkills links a skill declared on the target type and shows that trace to the child', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'type-skill-place-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const calls = []
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const ctx = {
    agents: { get: (id) => id === session.id ? session : undefined },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') {
        return {
          async *stream() {
            calls.push('llm')
            throw new Error('type skill placement must not call a model')
          },
        }
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => null }
      return undefined
    },
  }
  const theater = createTheater(ctx, store, createExtensions())
  try {
    await mkdir(path.join(root, '.agents', 'skills', SKILL_NAME), { recursive: true })
    await writeFile(path.join(root, '.agents', 'skills', SKILL_NAME, 'SKILL.md'), [
      '---',
      'name: scene-note',
      'description: Keep the scene concrete.',
      '---',
      '',
      'Name the place before the action.',
      '',
    ].join('\n'))
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    const held = await theater.setControls({ paused: true }, session.id)
    assert.equal(held.paused, true)

    const declared = await theater.importOrchestration(graph(DECLARED_TYPE, [SKILL_NAME]), '', session.id)
    assert.equal(declared.ok, true, JSON.stringify(declared))
    assert.equal(declared.settings.paused, true)
    const declaredId = declared.project.id
    const linked = await theater.connect(declaredId, WRITER_ID, CARD_ID, session.id, 'target')
    assert.equal(linked.ok, true, JSON.stringify(linked))
    const writer = await writerNode(theater, session.id, declaredId)
    assert.equal(writer.collaboration.skillNames.includes(SKILL_NAME), true, JSON.stringify(writer.collaboration))
    assert.deepEqual(writer.skillTrace.find((item) => item.name === SKILL_NAME), { name: SKILL_NAME, source: 'type' })
    const preview = await theater.tool('preview', { projectId: declaredId, nodeId: WRITER_ID }, session.id)
    assert.equal(preview.ok, true, JSON.stringify(preview))
    assert.match(preview.context.packet, /skillTrace/)
    assert.match(preview.context.packet, /scene-note/)
    assert.match(preview.context.packet, /"source":"type"/)

    const bare = await theater.importOrchestration(graph(BARE_TYPE), '', session.id)
    assert.equal(bare.ok, true, JSON.stringify(bare))
    const bareId = bare.project.id
    const bareLink = await theater.connect(bareId, WRITER_ID, CARD_ID, session.id, 'target')
    assert.equal(bareLink.ok, true, JSON.stringify(bareLink))
    const plain = await writerNode(theater, session.id, bareId)
    assert.equal(plain.collaboration.skillNames.includes(SKILL_NAME), false, JSON.stringify(plain.collaboration))
    assert.equal((plain.skillTrace || []).some((item) => item.name === SKILL_NAME), false, JSON.stringify(plain.skillTrace))
    assert.deepEqual(calls, [])
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

test('an imported graph places a declared skill before the writer starts', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'type-skill-import-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const calls = []
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const ctx = {
    agents: { get: (id) => id === session.id ? session : undefined },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') {
        return {
          async *stream() {
            calls.push('llm')
            throw new Error('imported type skill placement must not call a model')
          },
        }
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => null }
      return undefined
    },
  }
  const theater = createTheater(ctx, store, createExtensions())
  try {
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    const held = await theater.setControls({ paused: true }, session.id)
    assert.equal(held.paused, true)

    const imported = await theater.importOrchestration(graph(IMPORT_TYPE, [SKILL_NAME], true), '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.settings.paused, true)
    assert.equal(imported.autoStart?.started, false)
    const writer = await writerNode(theater, session.id, imported.project.id)
    assert.equal(writer.collaboration.skillNames.includes(SKILL_NAME), true, JSON.stringify(writer.collaboration))
    assert.deepEqual(writer.skillTrace.find((item) => item.name === SKILL_NAME), { name: SKILL_NAME, source: 'type' })
    const project = await theater.tool('get_project', { projectId: imported.project.id }, session.id)
    assert.equal(project.edges.some((edge) => edge.role === 'target' && edge.from === WRITER_ID && edge.to === CARD_ID), true)
    assert.equal(project.nodes.find((node) => node.id === CARD_ID)?.type, IMPORT_TYPE)
    assert.deepEqual(calls, [])
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

function graph(typeId, skills, linked = false) {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: typeId,
    nodes: [
      { id: WRITER_ID, type: 'agent', title: '编剧', role: 'writer' },
      { id: CARD_ID, type: typeId, title: '场记', body: '' },
    ],
    edges: linked ? [{ id: 'writer-card', from: WRITER_ID, to: CARD_ID, role: 'target', priority: 1, loopLimit: 1 }] : [],
    nodeTypes: [{
      id: typeId,
      group: 'text',
      title: '场记',
      ...(skills ? { skills } : {}),
    }],
    ...(skills ? { skillFiles: [{ name: SKILL_NAME, body: 'Name the place before the action.' }] } : {}),
  }
}

async function writerNode(theater, sessionId, projectId) {
  const viewed = await theater.tool('get_project', { projectId, nodeId: WRITER_ID }, sessionId)
  assert.equal(viewed.ok, true, JSON.stringify(viewed))
  return viewed.nodes.find((node) => node.id === WRITER_ID)
}
