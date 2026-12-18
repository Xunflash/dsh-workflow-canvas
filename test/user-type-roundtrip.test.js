import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { STRUCTURAL_CONFIG_KEYS } from '../src/node-types.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const TYPE_ID = 'field-note'
const ACCENT = '#C45A12'
const FIELD_KEY = 'moodNote'
const LEFT_ID = 'field-a01'
const RIGHT_ID = 'field-b01'
const EDGE_ID = 'field-edge'

test('a user text type round-trips through a paused import and export', async () => {
  assert.equal(STRUCTURAL_CONFIG_KEYS.has(FIELD_KEY), false)
  const root = await mkdtemp(path.join(tmpdir(), 'user-type-roundtrip-'))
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
      if (name === 'llm') return { async *stream() { calls.push('llm'); throw new Error('user type round-trip must not call the model') } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const theater = createTheater(ctx, store, createExtensions())
  try {
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    const held = await theater.setControls({ paused: true }, session.id)
    assert.equal(held.paused, true)

    const imported = await theater.importOrchestration({
      kind: 'theater-orchestration',
      version: 1,
      title: '用户类型往返',
      nodes: [
        { id: LEFT_ID, type: TYPE_ID, title: '上游', body: '先写这一场。' },
        { id: RIGHT_ID, type: TYPE_ID, title: '下游', body: '接住上一场。' },
      ],
      edges: [
        { id: EDGE_ID, from: LEFT_ID, to: RIGHT_ID, role: 'source' },
      ],
      nodeTypes: [{
        id: TYPE_ID,
        group: 'text',
        title: '场记',
        appearance: { accent: ACCENT },
        configFields: [{ key: FIELD_KEY, label: '语气', kind: 'string' }],
      }],
    }, '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.templateDraft, false)
    assert.equal(imported.settings.paused, true)
    const published = publicType(imported.nodeTypes)
    assert.equal(published.group, 'text')
    assert.deepEqual(published.appearance, { accent: ACCENT })
    assert.deepEqual(published.configFields.find((field) => field.key === FIELD_KEY), { key: FIELD_KEY, label: '语气', kind: 'string' })
    assert.deepEqual(graphOf(imported.project), expectedGraph())

    const exported = await theater.exportOrchestration(imported.project.id, '', session.id)
    assert.equal(exported.ok, true, JSON.stringify(exported))
    const declared = (exported.orchestration.nodeTypes || []).find((item) => item.id === TYPE_ID)
    assert.ok(declared, 'export dropped nodeTypes.' + TYPE_ID)
    assert.equal(declared.appearance?.accent, ACCENT, 'export dropped appearance.accent')
    assert.deepEqual(
      declared.configFields?.find((field) => field.key === FIELD_KEY),
      { key: FIELD_KEY, label: '语气', kind: 'string' },
      'export dropped configFields.' + FIELD_KEY,
    )
    assert.deepEqual(graphOf({ nodes: exported.orchestration.nodes, edges: exported.orchestration.edges }), expectedGraph())

    const again = await theater.importOrchestration(exported.orchestration, '', session.id)
    assert.equal(again.ok, true, JSON.stringify(again))
    assert.equal(again.project.templateDraft, false)
    const republished = publicType(again.nodeTypes)
    assert.equal(republished.id, TYPE_ID)
    assert.deepEqual(republished.appearance, { accent: ACCENT })
    assert.deepEqual(republished.configFields.find((field) => field.key === FIELD_KEY), { key: FIELD_KEY, label: '语气', kind: 'string' })
    assert.deepEqual(graphOf(again.project), expectedGraph())
    assert.notEqual(again.project.id, imported.project.id)

    await new Promise((resolve) => setTimeout(resolve, 50))
    await theater.state(session.id)
    assert.deepEqual(calls, [])
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

function publicType(nodeTypes) {
  const item = (nodeTypes || []).find((entry) => entry.id === TYPE_ID)
  assert.ok(item, 'public node type ' + TYPE_ID + ' is missing')
  return item
}

function graphOf(project) {
  return {
    nodes: (project.nodes || [])
      .filter((node) => node.type === TYPE_ID)
      .map((node) => ({ id: node.id, type: node.type, title: node.title, body: node.body }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    edges: (project.edges || [])
      .filter((edge) => edge.from === LEFT_ID && edge.to === RIGHT_ID)
      .map((edge) => ({ id: edge.id, from: edge.from, to: edge.to, role: edge.role })),
  }
}

function expectedGraph() {
  return {
    nodes: [
      { id: LEFT_ID, type: TYPE_ID, title: '上游', body: '先写这一场。' },
      { id: RIGHT_ID, type: TYPE_ID, title: '下游', body: '接住上一场。' },
    ],
    edges: [
      { id: EDGE_ID, from: LEFT_ID, to: RIGHT_ID, role: 'source' },
    ],
  }
}
