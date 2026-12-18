import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds, nodeInputHash, normalizeProject, sourceStampOf } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

test('an imported canvas preserves its type and skills while a failed source holds only its dependent', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-round-'))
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
      if (name === 'llm') return { async *stream() { calls.push('stream'); throw new Error('picker must not call the model') } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const extensions = createExtensions()
  extensions.registerWorkflowCapability({ id: 'round-skill', title: 'Round skill' }, {
    matches: (project) => project?.title === '技能一场',
    status: () => ({ status: 'idle', controls: [] }),
    async control() { return { ok: true } },
    policy: () => ({ managed: true, concurrency: 0 }),
  })
  const theater = createTheater(ctx, store, extensions)
  try {
    await mkdir(path.join(root, '.agents', 'skills', 'record'), { recursive: true })
    await writeFile(path.join(root, '.agents', 'skills', 'record', 'SKILL.md'), '---\nname: record\ndescription: 写记录。\n---\n\n写记录。\n')
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    await theater.setControls({ paused: true }, session.id)
    const mediaType = {
      id: 'shot-frame',
      group: 'media',
      title: '画面帧',
      executor: 'skill-script',
      autoRun: true,
      script: { skill: 'demo', name: 'noop.mjs' },
    }
    const graph = normalizeProject({
      id: 'project-round',
      title: '画布一轮',
      nodeTypes: [mediaType],
      nodes: [
        { id: 'briefnode01', type: 'record', title: '简报', body: '事实' },
        { id: 'writernode1', type: 'agent', title: '编剧', body: '写剧本' },
        { id: 'scriptnode1', type: 'record', title: '剧本' },
        { id: 'badimage001', type: 'shot-frame', title: '失败画面', prompt: '失败' },
        { id: 'nextimage01', type: 'shot-frame', title: '下一张', prompt: '继续' },
        { id: 'posteragent', type: 'agent', title: '画师', body: '画' },
        { id: 'posternode1', type: 'shot-frame', title: '海报', prompt: '书生' },
      ],
      edges: [
        { id: 'edge-brief01', from: 'briefnode01', to: 'writernode1', role: 'source' },
        { id: 'edge-write01', from: 'writernode1', to: 'scriptnode1', role: 'target', verdict: 'pass' },
        { id: 'edge-fail001', from: 'badimage001', to: 'nextimage01', role: 'source' },
        { id: 'edge-poster1', from: 'posteragent', to: 'posternode1', role: 'target', verdict: 'pass' },
      ],
    })
    for (const edgeId of ['edge-write01', 'edge-poster1']) {
      const edge = graph.edges.find((item) => item.id === edgeId)
      const writer = graph.nodes.find((node) => node.id === edge.from)
      edge.sourceStamp = sourceStampOf(graph, writer.id)
      edge.readHash = nodeInputHash(graph, writer).hash
    }
    const imported = await theater.importOrchestration({
      kind: 'theater-orchestration',
      version: 1,
      title: '画布一轮',
      nodes: [{ id: 'beatnote01', type: 'beat-sheet', title: '节拍', body: '开场' }, ...graph.nodes.filter((node) => node.type !== 'lead').map((node) => {
        const copy = { ...node }
        delete copy.status
        delete copy.error
        return copy
      })],
      edges: graph.edges,
      nodeTypes: [mediaType, {
        id: 'beat-sheet',
        group: 'text',
        title: '节拍表',
        menu: { fields: ['body'], actions: ['preview'] },
        configFields: [{ key: 'beats', label: '拍数', kind: 'number' }],
        defaults: { data: { beats: 4 } },
      }],
    }, '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.templateDraft, false)
    assert.equal(imported.project.autoRun, true)
    const beat = imported.project.nodes.find((node) => node.id === 'beatnote01')
    assert.equal(beat.type, 'beat-sheet')
    assert.equal(beat.data.beats, 4)
    assert.equal(imported.nodeTypes.find((item) => item.id === 'beat-sheet').labelKey, '节拍表')
    const failed = imported.project.nodes.find((node) => node.id === 'badimage001')
    assert.notEqual(failed.status, 'error')
    assert.equal(failed.error, '')
    failed.status = 'error'
    failed.error = 'gateway'
    const ready = autoReadyIds(imported.project)
    assert.equal(ready.includes('badimage001'), true)
    assert.equal(ready.includes('nextimage01'), false)
    assert.equal(ready.includes('posternode1'), true)
    assert.equal(ready.includes('scriptnode1'), false)
    failed.status = 'done'
    failed.error = ''
    assert.equal(autoReadyIds(imported.project).includes('nextimage01'), false)
    failed.media = { id: 'fixture-source-image', mime: 'image/png' }
    failed.inputHash = nodeInputHash(imported.project, failed).hash
    assert.equal(autoReadyIds(imported.project).includes('nextimage01'), true)
    assert.equal(imported.project.nodes.some((node) => node.status === 'generating'), false)

    const exported = await theater.exportOrchestration(imported.project.id, '', session.id)
    assert.equal(exported.orchestration.nodeTypes.some((item) => item.id === 'beat-sheet' && item.configFields[0].key === 'beats'), true)

    const skills = await theater.importOrchestration({
      kind: 'theater-orchestration',
      version: 1,
      title: '技能一场',
      nodes: [
        { id: 'skillbrief1', type: 'record', title: '简报', body: '事实' },
        { id: 'skillwriter', type: 'agent', title: '编剧', role: 'writer', body: '写这场' },
        { id: 'skillscript', type: 'record', title: '剧本' },
      ],
      edges: [
        { id: 'edge-skill01', from: 'skillbrief1', to: 'skillwriter', role: 'source' },
        { id: 'edge-skill02', from: 'skillwriter', to: 'skillscript', role: 'target', loopLimit: 1 },
      ],
    }, '', session.id)
    assert.equal(skills.ok, true, JSON.stringify(skills))
    await theater.setControls({ paused: false }, session.id)
    const linked = await waitForSkill(theater, session.id)
    assert.deepEqual(linked, ['record'])
    assert.deepEqual(calls, [])
    const quiet = await theater.state(session.id)
    assert.equal(quiet.project.nodes.some((node) => node.status === 'generating'), false)
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

async function waitForSkill(theater, sessionId) {
  const start = Date.now()
  let latest = []
  while (Date.now() - start < 4000) {
    const view = await theater.state(sessionId)
    const titles = new Map((view.project?.nodes || []).map((node) => [node.id, node.title]))
    latest = (view.project?.edges || []).filter((edge) => edge.role === 'skill' && edge.to === 'skillwriter').map((edge) => titles.get(edge.from))
    if (latest.includes('record')) return latest
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
  return latest
}
