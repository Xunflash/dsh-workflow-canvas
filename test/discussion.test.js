import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { toolDefinition } from '../index.js'
import { getAgentRole } from '../src/node-types.js'
import { normalizeProject } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { createDiscussionOrchestration } from '../src/workflow/discussion.js'

test('discussion composes connected perspectives and a dependent synthesis without copying production executors', () => {
  const project = normalizeProject({ id: 'discussion-source', nodeTypes: [{ id: 'media-clip', group: 'media' }], nodes: [
    { id: 'brief', type: 'record', body: 'Plan a release' },
    { id: 'engineer', type: 'agent', role: 'developer', title: 'Engineering', body: 'Implementation planning', collaboration: { skillNames: ['architecture'] } },
    { id: 'critic', type: 'agent', role: 'reviewer', title: 'Critic' },
    { id: 'team', type: 'team' }, { id: 'other', type: 'agent', title: 'Unrelated' },
    { id: 'asset', type: 'media-clip', media: { id: 'synthetic-media-0001', remoteUrl: 'https://example.invalid/reference.mp4', kind: 'video' } },
  ], edges: [{ from: 'brief', to: 'engineer', role: 'source' }, { from: 'team', to: 'engineer', role: 'source' }, { from: 'team', to: 'critic', role: 'source' }] })
  const before = JSON.stringify(project)
  const { ok, orchestration } = createDiscussionOrchestration(project, ['brief'])
  assert.equal(ok, true)
  assert.deepEqual(orchestration.nodes.filter((node) => node.type === 'agent').map((node) => node.title), ['Engineering', 'Critic', '讨论汇总'])
  assert.deepEqual(orchestration.nodes.find((node) => node.id === 'planner-0').collaboration.skillNames, ['architecture'])
  assert.ok(orchestration.nodes.filter((node) => node.type === 'agent').every((node) => node.role === 'planner'))
  assert.equal(orchestration.nodes.some((node) => node.type === 'media-clip'), false)
  assert.deepEqual(getAgentRole('planner').tools, ['edit_node', 'team_post', 'glob', 'read_file', 'read_image'])
  assert.deepEqual(orchestration.edges.filter((edge) => edge.to === 'synthesizer').map((edge) => edge.from), ['proposal-0', 'proposal-1'])
  assert.equal(JSON.stringify(project), before)
  const mediaDiscussion = createDiscussionOrchestration(project, ['asset']).orchestration
  assert.match(mediaDiscussion.nodes.find((node) => node.id === 'context-0').body, /reference\.mp4/)
  assert.equal(mediaDiscussion.nodes.find((node) => node.id === 'context-0').data.mediaReference.media.id, 'synthetic-media-0001')
})

test('root builds a discussion whose children recover after restart and export as an automatic graph', { timeout: 20000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-discussion-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const parent = { id: 'planning-owner', session: { id: 'planning-owner', header: { id: 'planning-owner', cwd: root, agentPreset: 'theater' }, append() {} } }
  const children = []
  const calls = []
  const failures = []
  let fault = true
  const registry = { get: (id) => id === parent.id ? parent : children.find((child) => child.id === id), async create(options) {
    const events = []
    const tools = new Map()
    const child = { id: options.sessionId, status: 'idle', session: { header: { id: options.sessionId, createdAt: 1, ...options.meta }, append(type, data) { events.push({ type, data }) }, snapshotEvents: () => events },
      ctx: { systemPrompt: { section() {} }, get: () => ({ register(def) { tools.set(def.name, def) }, guard() {}, restrict() {} }) },
      followup(message) {
        child.status = 'running'
        queueMicrotask(async () => {
          const target = child.ctx.__aitBox.target
          calls.push(target.node.id)
          try {
            assert.equal(target.role, 'planner')
            assert.equal(tools.has('write_file'), false)
            assert.equal(tools.has('run_check'), false)
            if (target.node.id === 'proposal-0' && fault) {
              fault = false
              events.push({ type: 'turn/end', data: { reason: { kind: 'error', error: 'recoverable-discussion-fault' } } })
              return
            }
            if (target.node.id === 'discussion-result') {
              for (const id of ['proposal-0', 'proposal-1']) assert.match(JSON.stringify(message), new RegExp(`Opinion ${id}`))
              assert.equal(target.project.nodes.find((node) => node.id === 'planner-0').status, 'done')
            }
            const written = await tools.get('edit_node').execute({ body: target.node.id === 'discussion-result' ? 'Synthesized plan' : `Opinion ${target.node.id}` })
            assert.equal(written.ok, true)
            events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
          } catch (error) {
            failures.push(error)
            events.push({ type: 'turn/end', data: { reason: { kind: 'error', error: error.message } } })
          } finally { child.status = 'idle' }
        })
      },
    }
    options.setup(child.ctx, child)
    children.push(child)
    return { agent: child, async dispose() {} }
  } }
  const ctx = { get: (name) => name === 'agents' ? registry : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'mock', model: 'local' }) } : undefined }
  const open = () => createTheater(ctx, createStore({ baseUrl: 'http://127.0.0.1:9', apiKey: '' }), createExtensions())
  let theater = open()
  const wait = async (check) => {
    const started = Date.now()
    while (Date.now() - started < 10000) {
      if (failures.length) throw failures[0]
      const state = await theater.state(parent.id)
      if (check(state)) return state
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    assert.fail(`Discussion did not settle: ${JSON.stringify(calls)}`)
  }
  try {
    await theater.setControls({ paused: true }, parent.id)
    const source = await theater.createProject('Source planning', parent.id)
    await theater.upsertNode(source.project.id, { id: 'brief', type: 'record', body: 'Release brief', frozen: true,
      data: { mediaReference: { type: 'video', media: { id: 'synthetic-media-0001', kind: 'video' } } } }, parent.id)
    const built = await toolDefinition(theater).execute({ action: 'discuss', projectId: source.project.id, nodeIds: ['brief'], note: 'Compare feasibility and risks' }, { agent: parent })
    assert.equal(built.ok, true, JSON.stringify(built))
    assert.notEqual(built.project.id, source.project.id)
    assert.equal(built.project.templateDraft, false)
    assert.equal(built.project.workflow.mode, 'loop')
    assert.equal(children.length, 0)
    await theater.setControls({ paused: false }, parent.id)
    await wait((state) => state.project.nodes.some((node) => node.error === 'recoverable-discussion-fault' && node.resumeAt))
    await theater.setControls({ paused: true }, parent.id)
    await theater.dispose()
    theater = open()
    const restored = await theater.state(parent.id)
    assert.equal(restored.project.id, built.project.id)
    assert.equal(restored.project.workflow.round, 1)
    await theater.setControls({ paused: false }, parent.id)
    const complete = await wait((state) => state.project.workflow.status === 'complete')
    assert.equal(complete.project.nodes.find((node) => node.id === 'discussion-result').body, 'Synthesized plan')
    assert.equal(calls.filter((id) => id === 'proposal-0').length, 2)
    const exported = await theater.exportOrchestration(built.project.id, '', parent.id)
    assert.equal(exported.ok, true)
    const reimported = await theater.importOrchestration(exported.orchestration, '', parent.id)
    assert.equal(reimported.ok, true)
    await wait((state) => state.project.id === reimported.project.id && state.project.workflow.status === 'complete')
    const again = await theater.exportOrchestration(reimported.project.id, '', parent.id)
    assert.deepEqual(again.orchestration, exported.orchestration)
    await theater.setActive(source.project.id, parent.id)
    const original = await theater.state(parent.id)
    assert.equal(original.project.nodes.find((node) => node.id === 'brief').body, 'Release brief')
    assert.equal(original.project.nodes.some((node) => node.type === 'agent'), false)
    assert.deepEqual(failures, [])
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
