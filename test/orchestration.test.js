import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { blankProject, listNodeTypes, normalizeProject, registerNodeType, retireNodeType, withMainAgent } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { exportOrchestration, nodesWithLead, readOrchestration, stripDefaultLeadSkills } from '../src/workflow/orchestration.js'

test('an orchestration file round-trips nodes and edges without runtime fields', () => {
  const project = normalizeProject({ ...blankProject('一场'), nodes: [
    { id: 'brief', type: 'record', title: '简报', body: '事实', status: 'done', attempts: 2 },
    { id: 'writer', type: 'agent', title: '编剧', role: 'writer', body: '写剧本' },
    { id: 'scene', type: 'record', title: '剧本' },
  ], edges: [
    { id: 'brief-writer', from: 'brief', to: 'writer', role: 'source' },
    { id: 'writer-scene', from: 'writer', to: 'scene', role: 'target', loopLimit: 1 },
  ] })
  const file = exportOrchestration(project)
  assert.equal(file.kind, 'theater-orchestration')
  assert.equal(file.nodes.some((node) => node.type === 'lead' || node.attempts != null || node.status != null), false)
  const back = readOrchestration(file)
  assert.equal(back.ok, true)
  assert.deepEqual(back.edges.map((edge) => edge.role), ['source', 'target'])
})

test('importing an orchestration drops channel from nodes', () => {
  const source = {
    kind: 'theater-orchestration',
    version: 1,
    title: '一场',
    nodes: [
      { id: 'teamnode01', type: 'team', title: '组', channel: [{ from: '甲', text: '内部对话', at: '2026-11-07T00:00:00.000Z' }] },
      { id: 'brief0001', type: 'record', title: '简报', body: '事实', channel: [{ from: '乙', text: '不该留下' }] },
    ],
    edges: [],
  }
  const back = readOrchestration(source)
  assert.equal(back.ok, true)
  assert.equal(back.nodes.length, 2)
  for (const node of back.nodes) assert.equal(Object.hasOwn(node, 'channel'), false)
  assert.equal(source.nodes[0].channel.length, 1)
})

test('importing an orchestration drops the same runtime fields export removes', () => {
  const runtime = {
    status: 'done',
    error: '失败',
    media: { id: 'media-1', url: 'https://example.test/clip.mp4' },
    poster: { id: 'poster-1' },
    images: [{ id: 'image-1' }],
    videoRequestId: 'request-1',
    lastRequest: { id: 'last-1' },
    inputHash: 'hash-1',
    attempts: 4,
    runs: [{ messages: [{ role: 'assistant', text: '磁盘上的对话' }] }],
    liveSessionId: 'live-1',
    review: 'needs-review',
    output: { text: '生成结果' },
  }
  const source = {
    kind: 'theater-orchestration',
    version: 1,
    title: '一场',
    nodes: [
      { id: 'teamnode01', type: 'team', title: '组', ...runtime, channel: [{ from: '甲', text: '内部对话', at: '2026-11-07T00:00:00.000Z' }] },
      { id: 'brief0001', type: 'record', title: '简报', body: '事实', ...runtime, channel: [{ from: '乙', text: '不该留下' }] },
    ],
    edges: [],
  }
  const back = readOrchestration(source)
  assert.equal(back.ok, true)
  const fields = ['status', 'error', 'media', 'poster', 'images', 'videoRequestId', 'lastRequest', 'inputHash', 'attempts', 'runs', 'liveSessionId', 'review', 'output', 'channel']
  for (const node of back.nodes) {
    for (const key of fields) assert.equal(Object.hasOwn(node, key), false, `${node.id}.${key}`)
  }
  const team = back.nodes.find((node) => node.type === 'team')
  assert.equal(team.channel, undefined)
  assert.equal(team.title, '组')
  assert.equal(back.nodes.find((node) => node.id === 'brief0001').body, '事实')
  assert.equal(source.nodes[0].channel[0].text, '内部对话')
  assert.equal(source.nodes[0].runs[0].messages[0].text, '磁盘上的对话')
  assert.equal(source.nodes[1].status, 'done')
  assert.equal(source.nodes[1].videoRequestId, 'request-1')
  assert.equal(source.nodes[1].media.id, 'media-1')
})

test('an exported team node does not keep its channel', () => {
  const project = normalizeProject({
    ...blankProject('一场'),
    nodes: [{ id: 'teamnode01', type: 'team', title: '组', channel: [{ from: '甲', text: '内部对话', at: '2026-11-07T00:00:00.000Z' }] }],
  })
  assert.equal(project.nodes.find((node) => node.id === 'teamnode01').channel.length, 1)
  const file = exportOrchestration(project)
  const team = file.nodes.find((node) => node.id === 'teamnode01')
  assert.ok(team)
  assert.equal(Object.hasOwn(team, 'channel'), false)
})

test('a skill edge to the lead keeps the same lead id across export and import', () => {
  const nodes = nodesWithLead([
    { id: 'custom-skill', type: 'skill', title: '自定义技能' },
  ], [{ id: 'custom-skill-lead', from: 'custom-skill', to: 'lead-main', role: 'skill' }])
  assert.equal(nodes.some((node) => node.id === 'lead-main' && node.type === 'lead'), true)
})

test('importing an orchestration file runs, pauses, and keeps skill edges', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-orchestration-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const child = { id: 'child-session', session: { header: { cwd: root, parentSession: session.id } } }
  const agents = new Map([[session.id, session], [child.id, child]])
  const ctx = { agents: { get: (id) => agents.get(id) }, get: (name) => name === 'agents' ? ctx.agents : undefined }
  const theater = createTheater(ctx, store, createExtensions())
  const pipeline = {
    kind: 'theater-orchestration',
    version: 1,
    title: 'Pipeline',
    nodes: [
      { id: 'brief', type: 'record', title: '简报', body: '事实', frozen: true },
      { id: 'writer', type: 'agent', title: '编剧', role: 'writer', body: '写剧本' },
      { id: 'scene', type: 'record', title: '剧本' },
      { id: 'reviewer', type: 'agent', title: '评审', role: 'reviewer', body: '评审' },
      { id: 'review', type: 'record', title: '结论' },
    ],
    edges: [
      { id: 'brief-writer', from: 'brief', to: 'writer', role: 'source' },
      { id: 'writer-scene', from: 'writer', to: 'scene', role: 'target', priority: 1, loopLimit: 1 },
      { id: 'scene-reviewer', from: 'scene', to: 'reviewer', role: 'source' },
      { id: 'reviewer-review', from: 'reviewer', to: 'review', role: 'target', priority: 1, loopLimit: 1 },
    ],
  }
  try {
    await theater.updateSettings({ runMode: 'manual' }, session.id)
    assert.equal((await theater.importOrchestration({ kind: 'theater-orchestration', version: 1 }, '', child.id)).error, 'canvas-lead-required')
    await writeFile(path.join(root, 'pipeline.orchestration.json'), JSON.stringify(pipeline, null, 2))
    await theater.setControls({ paused: true }, session.id)
    const paused = await theater.importOrchestration(null, 'pipeline.orchestration.json', session.id)
    assert.equal(paused.ok, true, JSON.stringify(paused))
    const pausedState = await waitFor(async () => {
      const current = await theater.state(session.id)
      return current.scheduler.status === 'idle' ? current : null
    })
    assert.ok(pausedState, 'paused import left the scheduler running')
    assert.equal(pausedState.project.nodes.find((node) => node.id === 'writer').status, 'idle')
    assert.equal(pausedState.project.nodes.find((node) => node.id === 'reviewer').status, 'idle')
    await theater.setControls({ paused: false }, session.id)
    const imported = await theater.importOrchestration({
      kind: 'theater-orchestration', version: 1, title: '带技能的一场',
      nodes: [
        { id: 'brief', type: 'record', title: '简报', body: '事实' },
        { id: 'writer', type: 'agent', title: '编剧', role: 'writer', body: '写剧本' },
        { id: 'scene', type: 'record', title: '剧本' },
        { id: 'custom-skill', type: 'skill', title: '自定义技能', body: '按这个写。' },
      ],
      edges: [
        { id: 'brief-writer', from: 'brief', to: 'writer', role: 'source' },
        { id: 'writer-scene', from: 'writer', to: 'scene', role: 'target', priority: 4, loopLimit: 3 },
        { id: 'custom-skill-lead', from: 'custom-skill', to: 'lead-main', role: 'skill' },
      ],
    }, '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.autoRun, true)
    assert.equal(imported.project.templateDraft, false)
    const started = await waitFor(async () => {
      const current = await theater.state(session.id)
      const writer = current.project.nodes.find((node) => node.id === 'writer')
      return writer && writer.status !== 'idle' ? current : null
    })
    assert.ok(started, 'writer never left idle')
    const again = await theater.exportOrchestration(imported.project.id, '', session.id)
    const target = again.orchestration.edges.find((edge) => edge.id === 'writer-scene')
    assert.equal(target.priority, 4)
    assert.equal(target.loopLimit, 3)
    assert.equal(again.orchestration.edges.some((edge) => edge.id === 'custom-skill-lead' && edge.to === 'lead-main' && edge.role === 'skill'), true)
    const before = (await theater.state(session.id)).projects.length
    const missing = await theater.importOrchestration({ kind: 'theater-orchestration', version: 1, templateId: 'nonexistent-template' }, '', session.id)
    assert.equal(missing.ok, false)
    assert.equal((await theater.state(session.id)).projects.length, before)
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

for (const autoRetry of [null, 0]) {
  test(`automatic import holds downstream without child output at retry cap ${autoRetry}`, { timeout: 5000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'canvas-pipeline-held-'))
    const previousProfile = process.env.DSH_PROFILE_DIR
    const previousFetch = globalThis.fetch
    process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
    let networkCalls = 0
    let rootModelCalls = 0
    globalThis.fetch = async () => { networkCalls += 1; throw new Error('Network prohibited in missing-child fixture') }
    const session = { id: 'lead-session', header: { cwd: root, agentPreset: 'theater' } }
    const sessions = new Map([[session.id, session]])
    const ctx = { get(name) {
      if (name === 'sessions') return sessions
      if (name === 'llm') return { async *stream() {
        rootModelCalls += 1
        throw new Error('Root model production prohibited')
      } }
      return undefined
    } }
    const theater = createTheater(ctx, createStore({ baseUrl: 'http://127.0.0.1:9', apiKey: '' }), createExtensions())
    theater.rememberLead({ session })
    const pipeline = {
      kind: 'theater-orchestration',
      version: 1,
      title: 'Held Pipeline',
      nodes: [
        { id: 'brief', type: 'record', title: 'Brief', body: 'Concrete seed', frozen: true },
        { id: 'writer', type: 'agent', title: 'Writer', role: 'writer', body: 'Write draft' },
        { id: 'scene', type: 'record', title: 'Scene' },
        { id: 'downstream', type: 'agent', title: 'Downstream', role: 'writer', body: 'Polish' },
        { id: 'final', type: 'record', title: 'Final' },
      ],
      edges: [
        { id: 'brief-writer', from: 'brief', to: 'writer', role: 'source' },
        { id: 'writer-scene', from: 'writer', to: 'scene', role: 'target', priority: 1, loopLimit: 1 },
        { id: 'scene-downstream', from: 'scene', to: 'downstream', role: 'source' },
        { id: 'downstream-final', from: 'downstream', to: 'final', role: 'target', priority: 1, loopLimit: 1 },
      ],
    }
    try {
      await theater.setControls({ autoRetry }, session.id)
      await writeFile(path.join(root, 'pipeline.orchestration.json'), JSON.stringify(pipeline, null, 2))
      const imported = await theater.importOrchestration(null, 'pipeline.orchestration.json', session.id)
      assert.equal(imported.ok, true, JSON.stringify(imported))
      assert.equal(imported.project.autoRun, true)
      const held = await waitFor(async () => {
        const current = await theater.workflowStatus(imported.project.id, session.id)
        return current.nodes?.find((node) => node.id === 'scene')?.status === 'error' ? current : null
      })
      assert.ok(held, 'Automatic import did not report the missing child output')
      assert.equal(held.nodes.find((node) => node.id === 'scene').error, 'empty-output')
      for (const id of ['downstream', 'final']) {
        const node = held.nodes.find((item) => item.id === id)
        assert.equal(node.status, 'idle', JSON.stringify(node))
        assert.equal(node.attempts, 0)
      }
      await theater.setControls({ paused: true }, session.id)
      const exported = await theater.exportOrchestration(imported.project.id, '', session.id)
      assert.equal(exported.ok, true, JSON.stringify(exported))
      const source = exported.orchestration.nodes.find((node) => node.id === 'scene')
      assert.equal(String(source.body || '').trim(), '')
      assert.equal(exported.orchestration.edges.some((edge) => edge.from === 'scene' && edge.to === 'downstream' && edge.role === 'source'), true)
      assert.equal(networkCalls, 0)
      assert.equal(rootModelCalls, 0)
    } finally {
      try { await theater.dispose() }
      finally {
        globalThis.fetch = previousFetch
        if (previousProfile == null) delete process.env.DSH_PROFILE_DIR
        else process.env.DSH_PROFILE_DIR = previousProfile
        await rm(root, { recursive: true, force: true })
      }
    }
  })
}

test('importing a declared text node type keeps the id, menu, and nodeTypes round-trip', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-node-type-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const agents = new Map([[session.id, session]])
  const ctx = { agents: { get: (id) => agents.get(id) }, get: (name) => name === 'agents' ? ctx.agents : undefined }
  const theater = createTheater(ctx, store, createExtensions())
  try {
    await theater.setControls({ paused: true }, session.id)
    const imported = await theater.importOrchestration({
      kind: 'theater-orchestration',
      version: 1,
      title: '自定义类型',
      nodeTypes: [{
        id: 'shot-note',
        group: 'text',
        title: '分镜备注',
        menu: { fields: ['body'], actions: ['generate', 'preview'] },
        configFields: [{ key: 'takes', label: '条数', kind: 'number' }],
        defaults: { data: { takes: 3 } },
      }],
      nodes: [{ id: 'note-main', type: 'shot-note', title: '第一场', body: '备注' }],
      edges: [],
    }, '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const node = imported.project.nodes.find((item) => item.id === 'note-main')
    assert.equal(node.type, 'shot-note')
    assert.equal(node.data.takes, 3)
    const listed = listNodeTypes().find((item) => item.id === 'shot-note')
    assert.equal(listed.labelKey, '分镜备注')
    assert.deepEqual(listed.menu.fields, ['body', 'takes'])
    const again = await theater.exportOrchestration(imported.project.id, '', session.id)
    const declared = again.orchestration.nodeTypes.find((item) => item.id === 'shot-note')
    assert.equal(declared.group, 'text')
    assert.ok(declared.menu.fields.includes('takes'))
    assert.equal(declared.configFields[0].key, 'takes')
    const reread = readOrchestration(again.orchestration)
    assert.equal(reread.ok, true)
    assert.equal(reread.nodeTypes.some((item) => item.id === 'shot-note'), true)
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

test('a new import and template fill missing default data, and a later connect does not', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-default-data-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const calls = []
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const agents = new Map([[session.id, session]])
  const ctx = {
    agents: { get: (id) => agents.get(id) },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') return { async *stream() { calls.push('stream'); throw new Error('orchestration test must not call the model') } }
      return undefined
    },
  }
  const extensions = createExtensions()
  extensions.registerWorkflowTemplate({ id: 'partial-note', title: 'Partial note' }, () => {
    registerNodeType({
      id: 'tpl-note',
      group: 'text',
      labelKey: 'typeOutline',
      defaults: { data: { nested: { a: 1, b: 2 }, extra: true, tags: ['default'] } },
    })
    return {
      nodes: [{ id: 'tplnote001', type: 'tpl-note', title: '模板', data: { nested: { a: 0, flag: false }, note: '', tags: ['caller'] } }],
      edges: [],
    }
  })
  const theater = createTheater(ctx, store, extensions)
  try {
    await theater.updateSettings({ runMode: 'manual' }, session.id)
    await theater.setControls({ paused: true }, session.id)
    const imported = await theater.importOrchestration({
      kind: 'theater-orchestration',
      version: 1,
      title: '默认数据',
      nodeTypes: [{
        id: 'orch-note',
        group: 'text',
        title: '编排备注',
        defaults: { data: { nested: { a: 1, b: 2 }, extra: true, tags: ['default'] } },
      }],
      nodes: [
        { id: 'notemain01', type: 'orch-note', title: '主', data: { nested: { a: 0, flag: false }, note: '', tags: ['caller'] } },
        { id: 'noteside01', type: 'orch-note', title: '副', data: { nested: { a: 0 } } },
      ],
      edges: [],
    }, '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const main = imported.project.nodes.find((node) => node.id === 'notemain01')
    assert.deepEqual(main.data, { nested: { a: 0, b: 2, flag: false }, extra: true, note: '', tags: ['caller'] })
    registerNodeType({
      id: 'orch-note',
      group: 'text',
      labelKey: 'typeOutline',
      defaults: { data: { nested: { a: 1, b: 2, c: 3 }, extra: true, later: true, tags: ['default'] } },
    })
    const connected = await theater.connect(imported.project.id, 'notemain01', 'noteside01', session.id, 'source')
    assert.equal(connected.ok, true, JSON.stringify(connected))
    const after = (await theater.state(session.id)).project.nodes.find((node) => node.id === 'notemain01')
    assert.deepEqual(after.data, { nested: { a: 0, b: 2, flag: false }, extra: true, note: '', tags: ['caller'] })
    assert.equal(Object.hasOwn(after.data, 'later'), false)
    assert.equal(Object.hasOwn(after.data.nested, 'c'), false)

    const created = await theater.instantiateTemplate('partial-note', {}, session.id)
    assert.equal(created.ok, true, JSON.stringify(created))
    const templated = created.project.nodes.find((node) => node.id === 'tplnote001')
    assert.deepEqual(templated.data, { nested: { a: 0, b: 2, flag: false }, extra: true, note: '', tags: ['caller'] })
    assert.deepEqual(calls, [])
  } finally {
    retireNodeType('orch-note')
    retireNodeType('tpl-note')
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

test('stripDefaultLeadSkills removes auto-attached lead skill while keeping custom lead skills', () => {
  const project = withMainAgent(blankProject('Clean Export'))
  const lead = project.nodes.find((node) => node.type === 'lead')
  const defaultSkill = project.nodes.find((node) => node.type === 'skill' && node.title === 'theater-canvas')
  assert.ok(lead)
  assert.ok(defaultSkill)
  const customSkill = { id: 'custom-lead-skill', type: 'skill', title: 'my-custom-skill', body: 'Keep me.' }
  project.nodes.push(customSkill)
  project.edges.push({ id: 'e-custom-lead', from: customSkill.id, to: lead.id, role: 'skill' })
  const exported = stripDefaultLeadSkills(exportOrchestration(project))
  assert.equal(exported.nodes.some((node) => node.id === defaultSkill.id), false)
  assert.equal(exported.edges.some((edge) => edge.from === defaultSkill.id), false)
  assert.equal(exported.nodes.some((node) => node.id === customSkill.id), true)
  assert.equal(exported.edges.some((edge) => edge.id === 'e-custom-lead' && edge.to === lead.id), true)
})

async function waitFor(read) {
  const start = Date.now()
  while (Date.now() - start < 3000) {
    const value = await read()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return null
}
