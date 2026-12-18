import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { blankProject, normalizeProject } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { exportOrchestration, readOrchestration } from '../src/workflow/orchestration.js'

const WRITER_ID = 'writer001'
const SCRIPT_ID = 'script001'
const OUTLINE_ID = 'outline01'

test('an orchestration export omits an empty skill map and does not let it disagree with settings', () => {
  const project = sampleProject()
  assert.equal(Object.hasOwn(exportOrchestration(project), 'skillAssignments'), false)
  assert.equal(Object.hasOwn(exportOrchestration(project, { skillAssignments: {} }), 'skillAssignments'), false)
  const stored = { ...project, skillAssignments: { script: ['scene-craft'] } }
  assert.equal(Object.hasOwn(exportOrchestration(stored, { skillAssignments: {} }), 'skillAssignments'), false)
  assert.deepEqual(exportOrchestration(stored).skillAssignments, { script: ['scene-craft'] })
  assert.deepEqual(
    exportOrchestration(stored, { skillAssignments: { image: ['scene-craft'], script: ['scene-craft', 'scene-craft', 'bad name'], 'Bad Key': ['scene-craft'] } }).skillAssignments,
    { image: ['scene-craft'], script: ['scene-craft'] },
  )
})

test('reading a malformed skill assignment map fails closed', () => {
  const base = { kind: 'theater-orchestration', version: 1, nodes: [], edges: [] }
  assert.equal(readOrchestration({ ...base, skillAssignments: [] }).error, 'bad-skill-assignments')
  assert.equal(readOrchestration({ ...base, skillAssignments: { script: 'scene-craft' } }).error, 'bad-skill-assignments')
  assert.equal(readOrchestration({ ...base, skillAssignments: { script: ['scene-craft'], image: ['bad name'] } }).error, 'bad-skill-assignments')
  assert.equal(readOrchestration({ ...base, skillAssignments: { 'Bad Key': ['scene-craft'] } }).error, 'bad-skill-assignments')
  assert.deepEqual(readOrchestration({ ...base, skillAssignments: { script: [] } }).skillAssignments, { script: [] })
  assert.equal(readOrchestration({ ...base, skillAssignments: { script: Array.from({ length: 9 }, () => 'scene-craft') } }).error, 'bad-skill-assignments')
  const cleaned = readOrchestration({ ...base, skillAssignments: { script: ['scene-craft', 'scene-craft'] } })
  assert.equal(cleaned.ok, true)
  assert.deepEqual(cleaned.skillAssignments, { script: ['scene-craft'] })
  const absent = readOrchestration(base)
  assert.equal(absent.ok, true)
  assert.equal(Object.hasOwn(absent, 'skillAssignments'), false)
})

test('import attaches skill assignments and export keeps the map', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'skill-assignment-import-'))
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
            throw new Error('skill assignment import must not call the model')
          },
        }
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const theater = createTheater(ctx, store, createExtensions())
  try {
    await mkdir(path.join(root, '.agents', 'skills', 'scene-craft'), { recursive: true })
    await writeFile(path.join(root, '.agents', 'skills', 'scene-craft', 'SKILL.md'), [
      '---',
      'name: scene-craft',
      'description: Shape one scene before it is written.',
      '---',
      '',
      'Keep the scene concrete.',
      '',
    ].join('\n'))
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    const held = await theater.setControls({ paused: true }, session.id)
    assert.equal(held.paused, true)

    const plain = await theater.importOrchestration(graph(), '', session.id)
    assert.equal(plain.ok, true, JSON.stringify(plain))
    assert.equal(plain.project.templateDraft, false)
    assert.equal(plain.settings.paused, true)
    assert.equal(plain.autoStart?.started, false)
    assert.equal(sceneCraftEdges(plain.project).length, 0)
    const plainExport = await theater.exportOrchestration(plain.project.id, '', session.id)
    assert.equal(plainExport.ok, true, JSON.stringify(plainExport))
    assert.equal(Object.hasOwn(plainExport.orchestration, 'skillAssignments'), false)

    const beforeSkillImport = await theater.state(session.id)
    const imported = await theater.importOrchestration(graph({ record: ['scene-craft'] }), '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.templateDraft, false)
    assert.equal(imported.settings.paused, true)
    assert.equal(imported.autoStart?.started, false)
    assert.equal(imported.project.nodes.find((node) => node.id === WRITER_ID)?.status, 'idle')
    assert.equal(sceneCraftEdges(imported.project).length, 1)
    assert.deepEqual(imported.settings.skillAssignments, beforeSkillImport.settings.skillAssignments)
    assert.deepEqual(imported.project.skillAssignments, { record: ['scene-craft'] })

    const exported = await theater.exportOrchestration(imported.project.id, '', session.id)
    assert.equal(exported.ok, true, JSON.stringify(exported))
    assert.deepEqual(exported.orchestration.skillAssignments, { record: ['scene-craft'] })

    const beforeReimport = await theater.state(session.id)
    const again = await theater.importOrchestration(exported.orchestration, '', session.id)
    assert.equal(again.ok, true, JSON.stringify(again))
    assert.notEqual(again.project.id, imported.project.id)
    assert.equal(again.project.templateDraft, false)
    assert.equal(again.settings.paused, true)
    assert.equal(again.autoStart?.started, false)
    assert.equal(sceneCraftEdges(again.project).length, 1)
    assert.deepEqual(again.settings.skillAssignments, beforeReimport.settings.skillAssignments)
    assert.deepEqual(again.project.skillAssignments, { record: ['scene-craft'] })
    const againExport = await theater.exportOrchestration(again.project.id, '', session.id)
    assert.equal(againExport.ok, true, JSON.stringify(againExport))
    assert.deepEqual(againExport.orchestration.skillAssignments, { record: ['scene-craft'] })

    const before = await theater.state(session.id)
    const rejected = await theater.importOrchestration(graph({ record: ['scene-craft'], media: ['bad name'] }), '', session.id)
    assert.equal(rejected.ok, false)
    assert.equal(rejected.error, 'bad-skill-assignments')
    const after = await theater.state(session.id)
    assert.equal(after.projects.length, before.projects.length)
    assert.deepEqual(after.settings.skillAssignments, before.settings.skillAssignments)
    assert.equal(after.settings.paused, true)

    await new Promise((resolve) => setTimeout(resolve, 150))
    await theater.state(session.id)
    assert.deepEqual(calls, [])
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

function graph(skillAssignments) {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '技能分配',
    nodes: [
      { id: OUTLINE_ID, type: 'record', title: '大纲', body: '一场' },
      { id: WRITER_ID, type: 'agent', title: '编剧', role: 'writer' },
      { id: SCRIPT_ID, type: 'record', title: '剧本' },
    ],
    edges: [
      { id: 'outline-writer', from: OUTLINE_ID, to: WRITER_ID, role: 'source' },
      { id: 'writer-script', from: WRITER_ID, to: SCRIPT_ID, role: 'target', priority: 1, loopLimit: 1 },
    ],
    ...(skillAssignments ? { skillAssignments } : {}),
  }
}

function sampleProject() {
  return normalizeProject({ ...blankProject('无技能'), ...graph() })
}

function sceneCraftEdges(project) {
  const nodes = new Map((project?.nodes || []).map((node) => [node.id, node]))
  return (project?.edges || []).filter((edge) => {
    const skill = nodes.get(edge.from)
    return edge.role === 'skill' && edge.to === WRITER_ID && skill?.type === 'skill' && skill.title === 'scene-craft'
  })
}
