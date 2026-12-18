import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { loadCanvas, saveCanvas } from '../src/workspace.js'

test('an imported canvas keeps a declared accent, arms itself, and rejects child graph edits', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-cycle-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const calls = []
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const child = { id: 'child-session', session: { header: { cwd: root, parentSession: session.id, agentPreset: 'theater' } } }
  const agents = new Map([[session.id, session], [child.id, child]])
  const ctx = {
    agents: { get: (id) => agents.get(id) },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') return { async *stream() { calls.push('stream'); throw new Error('canvas cycle must not call the model') } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const extensions = createExtensions()
  extensions.registerWorkflowCapability({ id: 'cycle-hold', title: 'Cycle hold' }, {
    matches: (project) => project?.title === '强调一场',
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
    const portable = JSON.parse(await readFile(new URL('../templates/portable-text.orchestration.json', import.meta.url), 'utf8'))
    const drama = await theater.importOrchestration(portable, '', session.id)
    assert.equal(drama.ok, true, JSON.stringify(drama))
    assert.equal(drama.project.templateDraft, false)
    assert.equal(drama.project.autoRun, true)
    assert.equal(drama.project.nodes.find((node) => node.id === 'release').status, 'idle')
    assert.equal(drama.project.nodes.some((node) => node.status === 'generating'), false)

    const imported = await theater.importOrchestration({
      kind: 'theater-orchestration',
      version: 1,
      title: '强调一场',
      nodes: [
        { id: 'brief', type: 'record', title: '本场简报', body: '一场戏的事实。' },
        { id: 'writer', type: 'agent', title: '编剧', role: 'writer', body: '根据左侧简报写这场剧本。' },
        { id: 'scene', type: 'record', title: '这场剧本' },
        { id: 'card', type: 'accent-card', title: '强调' },
      ],
      edges: [
        { id: 'brief-writer', from: 'brief', to: 'writer', role: 'source' },
        { id: 'writer-scene', from: 'writer', to: 'scene', role: 'target', loopLimit: 1 },
      ],
      nodeTypes: [{
        id: 'accent-card',
        group: 'config',
        title: '强调卡',
        appearance: { accent: '#1A2B3C' },
        configFields: [{ key: 'takes', label: '条数', kind: 'number' }],
        defaults: { data: { takes: 2 } },
      }],
    }, '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.templateDraft, false)
    assert.equal(imported.project.autoRun, true)
    assert.equal(imported.project.nodes.find((node) => node.id === 'card').data.takes, 2)
    assert.deepEqual(imported.nodeTypes.find((item) => item.id === 'accent-card').appearance, { accent: '#1A2B3C' })
    const before = snapshot(imported.project)
    const saved = structuredClone(imported.project)
    saved.nodes.find((node) => node.id === 'brief').body = 'CHILD MUTATION'

    const rejected = [
      await theater.saveProject(saved, child.id),
      await theater.upsertNode(imported.project.id, { id: 'intruder', type: 'record', body: 'no' }, child.id),
      await theater.deleteNode(imported.project.id, 'card', child.id),
      await theater.disconnect(imported.project.id, 'brief-writer', child.id),
      await theater.connect(imported.project.id, 'card', 'scene', child.id, 'source'),
    ]
    for (const result of rejected) assert.deepEqual(result, { ok: false, error: 'canvas-lead-required' })
    assert.deepEqual(snapshot((await theater.state(session.id)).project), before)
    assert.equal((await theater.state(child.id)).project.nodes.some((node) => node.id === 'intruder'), false)

    const exported = await theater.exportOrchestration(imported.project.id, '', session.id)
    const declared = exported.orchestration.nodeTypes.find((item) => item.id === 'accent-card')
    assert.deepEqual(declared.appearance, { accent: '#1A2B3C' })
    assert.equal(declared.configFields[0].key, 'takes')

    await theater.setControls({ paused: false }, session.id)
    const linked = await waitForSkill(theater, session.id)
    assert.deepEqual(linked, ['record'])
    const quiet = await theater.state(session.id)
    assert.equal(quiet.project.templateDraft, false)
    assert.equal(quiet.project.nodes.some((node) => node.status === 'generating'), false)
    assert.deepEqual(calls, [])
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

function snapshot(project) {
  return {
    nodes: project.nodes.map((node) => ({ id: node.id, type: node.type, body: node.body || '' })).sort((a, b) => a.id.localeCompare(b.id)),
    edges: project.edges.map((edge) => ({ id: edge.id, from: edge.from, to: edge.to, role: edge.role })).sort((a, b) => a.id.localeCompare(b.id)),
  }
}

test('a plain template and a capability template are armed when saved', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-template-'))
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
      if (name === 'llm') return { async *stream() { calls.push('stream'); throw new Error('template test must not call the model') } }
      return undefined
    },
  }
  const starts = []
  const extensions = createExtensions()
  extensions.registerWorkflowTemplate({ id: 'plain-canvas', title: 'Plain canvas' }, () => ({
    nodes: [{ id: 'note', type: 'record', title: '笔记', body: '已经写好' }],
    edges: [],
  }))
  extensions.registerWorkflowCapability({ id: 'held-method', title: 'Held' }, {
    status: () => ({ status: 'ready', controls: [{ action: 'start', confirmation: { message: 'hold' } }] }),
    async control() { starts.push('control'); return { ok: true } },
  })
  extensions.registerWorkflowTemplate({ id: 'held-canvas', capabilityId: 'held-method', title: 'Held canvas' }, () => ({
    nodes: [{ id: 'held-note', type: 'record', body: '等待确认' }],
    edges: [],
    capabilityState: { id: 'held-method', status: 'ready' },
  }))
  const theater = createTheater(ctx, store, extensions)
  try {
    await theater.updateSettings({ runMode: 'manual' }, session.id)
    await theater.setControls({ paused: true }, session.id)
    const plain = await theater.instantiateTemplate('plain-canvas', {}, session.id)
    assert.equal(plain.ok, true, JSON.stringify(plain))
    assert.equal(plain.project.templateDraft, false)
    assert.equal(plain.project.autoRun, true)
    assert.equal(plain.project.nodes.some((node) => node.id === 'note' && node.body === '已经写好'), true)
    assert.equal(plain.project.nodes.some((node) => node.status === 'generating'), false)
    const held = await theater.instantiateTemplate('held-canvas', {}, session.id)
    assert.equal(held.ok, true, JSON.stringify(held))
    assert.equal(held.project.templateDraft, false)
    assert.equal(held.project.autoRun, true)
    assert.notEqual(held.project.workflow.status, 'paused')
    assert.equal(held.project.capabilityState.status, 'ready')
    assert.equal(held.project.nodes.some((node) => node.status === 'generating'), false)
    const heldStart = Date.now()
    while (Date.now() - heldStart < 400) {
      assert.deepEqual(calls, [])
      assert.deepEqual(starts, [])
      const view = await theater.state(session.id)
      assert.equal(view.settings.paused, true)
      assert.equal(view.project.id, held.project.id)
      assert.equal(view.project.templateDraft, false)
      assert.equal(view.project.nodes.some((node) => node.videoRequestId || node.status === 'generating'), false)
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

test('a paused manual canvas creates an auto-run project without calling the model', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-new-project-'))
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
      if (name === 'llm') return { async *stream() { calls.push('stream'); throw new Error('a new project must not call the model') } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const theater = createTheater(ctx, store, createExtensions())
  try {
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    await theater.setControls({ paused: true }, session.id)
    const created = await theater.createProject('新项目', session.id)
    assert.equal(created.ok, true, JSON.stringify(created))
    assert.equal(created.project.autoRun, true)
    assert.notEqual(created.project.templateDraft, true)
    assert.equal(created.project.nodes.some((node) => node.status === 'generating' || node.videoRequestId), false)
    assert.deepEqual(calls, [])
    await theater.setControls({ paused: false }, session.id)
    const start = Date.now()
    while (Date.now() - start < 800) {
      assert.deepEqual(calls, [])
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    const viewed = await theater.state(session.id)
    assert.equal(viewed.project.autoRun, true)
    assert.notEqual(viewed.project.templateDraft, true)
    assert.equal(viewed.project.nodes.some((node) => node.status === 'generating' || node.videoRequestId), false)
    assert.deepEqual(calls, [])
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

test('manual mode schedules a saved autoRun false project, and pause still does not', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-manual-run-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const modelCalls = []
  const executorCalls = []
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const ctx = {
    agents: { get: (id) => id === session.id ? session : undefined },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') return { async *stream() { modelCalls.push('stream'); throw new Error('manual scheduling must not call the model') } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const extensions = createExtensions()
  const removeType = extensions.registerNodeType({
    id: 'cycle-step',
    group: 'text',
    executor: 'cycle-engine',
    executable: true,
    autoRun: true,
  })
  const removeExecutor = extensions.registerNodeExecutor('cycle-engine', async () => {
    executorCalls.push('run')
    return { ok: true, body: 'ran' }
  })
  const theater = createTheater(ctx, store, extensions)
  try {
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    await theater.setControls({ paused: true }, session.id)
    const created = await theater.createProject('手动仍调度', session.id)
    const projectId = created.activeProjectId
    assert.equal((await theater.upsertNode(projectId, { id: 'cyclenode1', type: 'cycle-step', title: '一步', body: '等待' }, session.id)).ok, true)
    const canvas = await loadCanvas(root)
    canvas.projects[projectId].autoRun = false
    await saveCanvas(root, canvas)
    const parked = await theater.state(session.id)
    assert.equal(parked.settings.runMode, 'manual')
    assert.equal(parked.settings.paused, true)
    assert.equal(parked.project.autoRun, false)
    const start = Date.now()
    while (Date.now() - start < 400) {
      assert.deepEqual(executorCalls, [])
      assert.deepEqual(modelCalls, [])
      await new Promise((resolve) => setTimeout(resolve, 40))
    }

    await theater.setControls({ paused: false }, session.id)
    const ran = Date.now()
    while (Date.now() - ran < 4000 && executorCalls.length < 1) await new Promise((resolve) => setTimeout(resolve, 30))
    assert.deepEqual(executorCalls, ['run'])
    assert.deepEqual(modelCalls, [])
    const done = await theater.state(session.id)
    assert.equal(done.settings.paused, false)
    assert.equal(done.project.autoRun, false)
    const node = done.project.nodes.find((item) => item.id === 'cyclenode1')
    assert.equal(node.status, 'done')
    assert.equal(node.body, 'ran')
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.deepEqual(executorCalls, ['run'])
    assert.deepEqual(modelCalls, [])
  } finally {
    removeExecutor()
    removeType()
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

test('a custom text type linked by a target edge gets the group skill and does not call a model', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-group-skill-'))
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
      if (name === 'llm') return { async *stream() { calls.push('stream'); throw new Error('group skill linking must not call the model') } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const extensions = createExtensions()
  const removeType = extensions.registerNodeType({ id: 'group-beat', group: 'text' })
  const theater = createTheater(ctx, store, extensions)
  try {
    await mkdir(path.join(root, '.agents', 'skills', 'text'), { recursive: true })
    await writeFile(path.join(root, '.agents', 'skills', 'text', 'SKILL.md'), '---\nname: text\ndescription: 按文本组写节点。\n---\n\n写文本。\n')
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    await theater.setControls({ paused: true }, session.id)
    const created = await theater.createProject('组技能', session.id)
    const projectId = created.activeProjectId
    assert.equal((await theater.upsertNode(projectId, { id: 'groupwriter', type: 'agent', title: '编剧' }, session.id)).ok, true)
    assert.equal((await theater.upsertNode(projectId, { id: 'groupbeat01', type: 'group-beat', title: '分场' }, session.id)).ok, true)
    const wired = await theater.connect(projectId, 'groupwriter', 'groupbeat01', session.id, 'target')
    assert.equal(wired.ok, true, JSON.stringify(wired))
    assert.deepEqual(await skillTitles(theater, session.id, projectId, 'groupwriter'), ['text'])

    assert.equal((await theater.upsertNode(projectId, { id: 'reviewer0001', type: 'agent', role: 'reviewer', title: '评审' }, session.id)).ok, true)
    assert.equal((await theater.connect(projectId, 'reviewer0001', 'groupbeat01', session.id, 'target')).ok, true)
    assert.deepEqual(await skillTitles(theater, session.id, projectId, 'reviewer0001'), [])

    assert.equal((await theater.upsertNode(projectId, { id: 'keptwriter01', type: 'agent', title: '已有技能' }, session.id)).ok, true)
    assert.equal((await theater.upsertNode(projectId, { id: 'customskill1', type: 'skill', title: '用户指定' }, session.id)).ok, true)
    assert.equal((await theater.connect(projectId, 'customskill1', 'keptwriter01', session.id, 'skill')).ok, true)
    assert.equal((await theater.connect(projectId, 'keptwriter01', 'groupbeat01', session.id, 'target')).ok, true)
    assert.deepEqual(await skillTitles(theater, session.id, projectId, 'keptwriter01'), ['用户指定', 'text'])
    assert.deepEqual(calls, [])
  } finally {
    removeType()
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

test('a new batch node keeps type defaults when the patch is empty and drops server fields', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-batch-defaults-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const modelCalls = []
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const ctx = {
    agents: { get: (id) => id === session.id ? session : undefined },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') return { async *stream() { modelCalls.push('stream'); throw new Error('batch defaults must not call the model') } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const extensions = createExtensions()
  const removeType = extensions.registerNodeType({
    id: 'batch-card',
    group: 'text',
    executable: false,
    autoRun: false,
    defaults: {
      title: '默认标题',
      prompt: '默认提示',
      body: '默认正文',
      data: { takes: 1 },
      status: 'error',
      attempts: 99,
      media: { id: 'media-id-not-kept1', kind: 'image', mime: 'image/png', remoteUrl: 'https://example.invalid/a.png' },
      videoRequestId: 'request-should-not-stick',
      runs: [{ at: '2020-01-01T00:00:00.000Z', sessionId: 'stale', messages: [{ role: 'assistant', text: 'old' }] }],
      images: [{ id: 'media-id-not-kept1', kind: 'image', mime: 'image/png', remoteUrl: 'https://example.invalid/a.png' }],
      slots: [{ id: 'scene-1', text: '上游' }],
      paused: true,
      frozen: true,
    },
  })
  const theater = createTheater(ctx, store, extensions)
  try {
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    await theater.setControls({ paused: true }, session.id)
    const projectId = (await theater.createProject('批量默认', session.id)).activeProjectId
    const saved = await theater.upsertNodes(projectId, [
      { id: 'batchomit1', type: 'batch-card' },
      { id: 'batchempty', type: 'batch-card', title: '', prompt: '', body: '', data: {} },
      { id: 'batchuser01', type: 'batch-card', title: '用户', data: { takes: 9 } },
    ], session.id)
    assert.equal(saved.ok, true, JSON.stringify(saved))
    const nodes = (await theater.state(session.id)).project.nodes
    const omitted = nodes.find((node) => node.id === 'batchomit1')
    const empty = nodes.find((node) => node.id === 'batchempty')
    const named = nodes.find((node) => node.id === 'batchuser01')
    for (const node of [omitted, empty, named]) {
      assert.equal(node.status, 'idle', node.id)
      assert.equal(Object.hasOwn(node, 'attempts'), true, node.id)
      assert.equal(node.attempts, 0, node.id)
      assert.equal(node.media, null, node.id)
      assert.equal(Object.hasOwn(node, 'runs'), true, node.id)
      assert.deepEqual(node.runs, [], node.id)
      assert.equal(node.error, '', node.id)
      assert.equal(Object.hasOwn(node, 'images'), true, node.id)
      assert.deepEqual(node.images, [], node.id)
      assert.equal(Object.hasOwn(node, 'slots'), true, node.id)
      assert.deepEqual(node.slots, [], node.id)
      assert.equal(node.paused, false, node.id)
      assert.equal(node.frozen, false, node.id)
    }
    assert.equal(omitted.title, '默认标题')
    assert.equal(omitted.prompt, '默认提示')
    assert.equal(omitted.body, '默认正文')
    assert.deepEqual(omitted.data, { takes: 1 })
    assert.equal(empty.title, '默认标题')
    assert.equal(empty.prompt, '默认提示')
    assert.equal(empty.body, '默认正文')
    assert.deepEqual(empty.data, { takes: 1 })
    assert.equal(named.title, '用户')
    assert.deepEqual(named.data, { takes: 9 })
    const cleared = await theater.upsertNodes(projectId, [
      { id: 'batchuser01', type: 'batch-card', title: '', prompt: '', body: '' },
    ], session.id)
    assert.equal(cleared.ok, true, JSON.stringify(cleared))
    const stored = (await theater.state(session.id)).project.nodes.find((node) => node.id === 'batchuser01')
    assert.equal(stored.title, '')
    assert.equal(stored.prompt, '')
    assert.equal(stored.body, '')
    assert.deepEqual(stored.data, { takes: 9 })
    assert.deepEqual(modelCalls, [])
  } finally {
    removeType()
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

test('saveProject, connect, and reload keep stored node data and do not add default keys', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-stored-data-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const modelCalls = []
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const ctx = {
    agents: { get: (id) => id === session.id ? session : undefined },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') return { async *stream() { modelCalls.push('stream'); throw new Error('stored data must not call the model') } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const extensions = createExtensions()
  const removeType = extensions.registerNodeType({
    id: 'cycle-note',
    group: 'text',
    executable: false,
    autoRun: false,
    defaults: { data: { takes: 2, extra: true } },
  })
  let theater = createTheater(ctx, store, extensions)
  try {
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    await theater.setControls({ paused: true }, session.id)
    const projectId = (await theater.createProject('已存数据', session.id)).activeProjectId
    assert.equal((await theater.upsertNode(projectId, { id: 'storednode1', type: 'cycle-note', title: '已存', data: { takes: 9 } }, session.id)).ok, true)
    assert.equal((await theater.upsertNode(projectId, { id: 'storednode1', type: 'cycle-note', data: { takes: 9 } }, session.id)).ok, true)
    const stored = (await theater.state(session.id)).project.nodes.find((node) => node.id === 'storednode1')
    assert.deepEqual(stored.data, { takes: 9 })
    assert.equal(Object.hasOwn(stored.data, 'extra'), false)

    const project = structuredClone((await theater.state(session.id)).project)
    const saved = await theater.saveProject(project, session.id)
    assert.equal(saved.ok, true, JSON.stringify(saved))
    const afterSave = saved.project.nodes.find((node) => node.id === 'storednode1')
    assert.deepEqual(afterSave.data, { takes: 9 })
    assert.equal(Object.hasOwn(afterSave.data, 'extra'), false)

    assert.equal((await theater.upsertNode(projectId, { id: 'othernode01', type: 'record', title: '另一' }, session.id)).ok, true)
    const linked = await theater.connect(projectId, 'storednode1', 'othernode01', session.id, 'source')
    assert.equal(linked.ok, true, JSON.stringify(linked))
    const afterConnect = (await theater.state(session.id)).project
    const connected = afterConnect.nodes.find((node) => node.id === 'storednode1')
    assert.deepEqual(connected.data, { takes: 9 })
    assert.equal(Object.hasOwn(connected.data, 'extra'), false)
    assert.equal(afterConnect.edges.some((edge) => edge.from === 'storednode1' && edge.to === 'othernode01'), true)

    await theater.dispose()
    theater = createTheater(ctx, store, extensions)
    const reloaded = (await theater.state(session.id)).project.nodes.find((node) => node.id === 'storednode1')
    assert.deepEqual(reloaded.data, { takes: 9 })
    assert.equal(Object.hasOwn(reloaded.data, 'extra'), false)
    assert.deepEqual(modelCalls, [])
  } finally {
    removeType()
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

test('nested stored data stays exact through save, connect, and reload, while a new batch node deep-merges defaults', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-nested-data-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const modelCalls = []
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const ctx = {
    agents: { get: (id) => id === session.id ? session : undefined },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') return { async *stream() { modelCalls.push('stream'); throw new Error('nested data must not call the model') } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const extensions = createExtensions()
  const removeType = extensions.registerNodeType({
    id: 'cycle-nest',
    group: 'text',
    executable: false,
    autoRun: false,
    defaults: { data: { nested: { a: 1, b: 2 }, extra: true } },
  })
  let theater = createTheater(ctx, store, extensions)
  try {
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    await theater.setControls({ paused: true }, session.id)
    const projectId = (await theater.createProject('嵌套数据', session.id)).activeProjectId
    assert.equal((await theater.upsertNode(projectId, { id: 'nestedstore', type: 'cycle-nest', title: '已存', data: { nested: { a: 0 } } }, session.id)).ok, true)
    assert.equal((await theater.upsertNode(projectId, { id: 'nestedstore', type: 'cycle-nest', data: { nested: { a: 0 } } }, session.id)).ok, true)
    const stored = (await theater.state(session.id)).project.nodes.find((node) => node.id === 'nestedstore')
    assert.deepEqual(stored.data, { nested: { a: 0 } })

    const project = structuredClone((await theater.state(session.id)).project)
    const saved = await theater.saveProject(project, session.id)
    assert.equal(saved.ok, true, JSON.stringify(saved))
    assert.deepEqual(saved.project.nodes.find((node) => node.id === 'nestedstore').data, { nested: { a: 0 } })

    assert.equal((await theater.upsertNode(projectId, { id: 'othernest01', type: 'record', title: '另一' }, session.id)).ok, true)
    const linked = await theater.connect(projectId, 'nestedstore', 'othernest01', session.id, 'source')
    assert.equal(linked.ok, true, JSON.stringify(linked))
    const afterConnect = await theater.state(session.id)
    assert.deepEqual(afterConnect.project.nodes.find((node) => node.id === 'nestedstore').data, { nested: { a: 0 } })
    assert.equal(afterConnect.project.edges.some((edge) => edge.from === 'nestedstore' && edge.to === 'othernest01'), true)

    await theater.dispose()
    theater = createTheater(ctx, store, extensions)
    const reloaded = (await theater.state(session.id)).project.nodes.find((node) => node.id === 'nestedstore')
    assert.deepEqual(reloaded.data, { nested: { a: 0 } })

    const fresh = await theater.upsertNodes(projectId, [{ id: 'nestedfresh', type: 'cycle-nest', data: { nested: { a: 0 } } }], session.id)
    assert.equal(fresh.ok, true, JSON.stringify(fresh))
    const freshNode = (await theater.state(session.id)).project.nodes.find((node) => node.id === 'nestedfresh')
    assert.deepEqual(freshNode.data, { nested: { a: 0, b: 2 }, extra: true })
    assert.deepEqual((await theater.state(session.id)).project.nodes.find((node) => node.id === 'nestedstore').data, { nested: { a: 0 } })
    assert.deepEqual(modelCalls, [])
  } finally {
    removeType()
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

async function skillTitles(theater, sessionId, projectId, writerId) {
  const view = await theater.state(sessionId)
  assert.equal(view.project?.id, projectId)
  const titles = new Map((view.project?.nodes || []).map((node) => [node.id, node.title]))
  return (view.project?.edges || []).filter((edge) => edge.role === 'skill' && edge.to === writerId).map((edge) => titles.get(edge.from))
}

async function waitForSkill(theater, sessionId) {
  const start = Date.now()
  let latest = []
  while (Date.now() - start < 4000) {
    const view = await theater.state(sessionId)
    const titles = new Map((view.project?.nodes || []).map((node) => [node.id, node.title]))
    latest = (view.project?.edges || []).filter((edge) => edge.role === 'skill' && edge.to === 'writer').map((edge) => titles.get(edge.from))
    if (latest.includes('record')) return latest
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
  return latest
}
