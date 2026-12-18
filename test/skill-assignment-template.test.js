import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const WRITER_ID = 'writer001'
const SCRIPT_ID = 'script001'
const OUTLINE_ID = 'outline01'
const TEMPLATE_ID = 'scene-assign'

test('a template import applies skill assignments before the project is armed', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'skill-assignment-template-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const calls = []
  const builtInputs = []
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
            throw new Error('template skill assignment must not call the model')
          },
        }
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const extensions = createExtensions()
  extensions.registerWorkflowTemplate({ id: TEMPLATE_ID, title: '技能分配' }, (input) => {
    builtInputs.push(input)
    return {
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
    }
  })
  const theater = createTheater(ctx, store, extensions)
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

    const absent = await theater.importOrchestration({
      kind: 'theater-orchestration',
      version: 1,
      templateId: TEMPLATE_ID,
    }, '', session.id)
    assert.equal(absent.ok, true, JSON.stringify(absent))
    assert.equal(absent.project.templateDraft, false)
    assert.equal(absent.settings.paused, true)
    assert.equal(absent.autoStart?.started, false)
    assert.equal(sceneCraftEdges(absent.project).length, 0)
    assert.deepEqual(absent.settings.skillAssignments, {})
    assert.equal(Object.hasOwn(builtInputs[0], 'skillAssignments'), false)

    const empty = await theater.importOrchestration({
      kind: 'theater-orchestration',
      version: 1,
      templateId: TEMPLATE_ID,
      skillAssignments: {},
    }, '', session.id)
    assert.equal(empty.ok, true, JSON.stringify(empty))
    assert.equal(empty.project.templateDraft, false)
    assert.equal(sceneCraftEdges(empty.project).length, 0)
    assert.deepEqual(empty.settings.skillAssignments, {})
    assert.equal(Object.hasOwn(builtInputs.at(-1), 'skillAssignments'), false)

    const beforeSkillImport = await theater.state(session.id)
    const imported = await theater.importOrchestration({
      kind: 'theater-orchestration',
      version: 1,
      templateId: TEMPLATE_ID,
      skillAssignments: { record: ['scene-craft'] },
    }, '', session.id)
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
    assert.equal(Object.hasOwn(builtInputs.at(-1), 'skillAssignments'), false)

    const before = await theater.state(session.id)
    await writeFile(path.join(root, 'bad-template-skills.json'), JSON.stringify({
      kind: 'theater-orchestration',
      version: 1,
      templateId: TEMPLATE_ID,
      skillAssignments: { record: 'scene-craft' },
    }))
    const rejected = await theater.importOrchestration(null, 'bad-template-skills.json', session.id)
    assert.equal(rejected.ok, false)
    assert.equal(rejected.error, 'bad-skill-assignments')
    const after = await theater.state(session.id)
    assert.equal(after.projects.length, before.projects.length)
    assert.deepEqual(after.settings.skillAssignments, before.settings.skillAssignments)
    assert.equal(after.project.id, before.project.id)
    assert.equal(after.settings.paused, true)

    await new Promise((resolve) => setTimeout(resolve, 300))
    await theater.state(session.id)
    assert.deepEqual(calls, [])
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

function sceneCraftEdges(project) {
  const nodes = new Map((project?.nodes || []).map((node) => [node.id, node]))
  return (project?.edges || []).filter((edge) => {
    const skill = nodes.get(edge.from)
    return edge.role === 'skill' && edge.to === WRITER_ID && skill?.type === 'skill' && skill.title === 'scene-craft'
  })
}
