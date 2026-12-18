import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { toolDefinition } from '../index.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const SENTENCE = '孩子写下了这一句。'

async function openTool() {
  const dir = await mkdtemp(path.join(tmpdir(), 'lead-cannot-produce-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = dir
  const calls = []
  const llm = {
    listProviders() { return [{ id: 'mock', name: 'Mock' }] },
    async listModels() { return [{ id: 'mock-text', name: 'Mock Text' }] },
    async resolveModelInfo() { return { reasoning: { efforts: [] } } },
    async *stream(request) {
      calls.push(request)
      yield { type: 'text-delta', text: '{"prompt":"should-not-run","intent":"x","subscribe":[]}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const store = createStore({ apiKey: 'test-key', baseUrl: 'http://127.0.0.1:9/v1' })
  const theater = createTheater({
    get(name) {
      if (name === 'llm') return llm
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }, store, createExtensions())
  return {
    calls,
    store,
    theater,
    tool: toolDefinition(theater),
    async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(dir, { recursive: true, force: true })
    },
  }
}

test('the lead tool cannot produce and a child call stays lead-only', async () => {
  const harness = await openTool()
  const originalFetch = globalThis.fetch
  const fetches = []
  globalThis.fetch = async (url) => {
    fetches.push(String(url))
    return new Response(JSON.stringify({ status: 'pending' }), { status: 200 })
  }
  try {
    await harness.theater.updateSettings({ runMode: 'manual' })
    const created = await harness.tool.execute({ action: 'create_project', title: '主智能体不能生产' })
    assert.equal(created.ok, true, JSON.stringify(created))
    const script = await harness.tool.execute({
      action: 'upsert_node',
      node: { id: 'scriptnode01', type: 'record', title: '开场', prompt: '写一场见面' },
    })
    assert.equal(script.ok, true, JSON.stringify(script))
    assert.equal(script.node.id, 'scriptnode01')
    const image = await harness.tool.execute({
      action: 'upsert_node',
      node: { id: 'imagenode01', type: 'record', title: '定妆', prompt: '一张见面的画面' },
    })
    assert.equal(image.ok, true, JSON.stringify(image))
    const video = await harness.tool.execute({
      action: 'upsert_node',
      node: { id: 'videonode001', type: 'record', title: '转头', prompt: '两人转头' },
    })
    assert.equal(video.ok, true, JSON.stringify(video))
    const assigned = await harness.tool.execute({
      action: 'assign_skills',
      assignments: [{ type: 'record', skills: ['clear-expression'] }],
    })
    assert.equal(assigned.ok, true, JSON.stringify(assigned))
    assert.deepEqual(assigned.assignments.record, ['clear-expression'])
    const linked = await harness.tool.execute({ action: 'connect', from: 'scriptnode01', to: 'imagenode01' })
    assert.equal(linked.ok, true, JSON.stringify(linked))
    assert.equal(linked.edge.from, 'scriptnode01')
    assert.equal(linked.edge.to, 'imagenode01')
    assert.equal(linked.edge.role, 'source')

    const projectId = created.activeProjectId
    await harness.store.update((data) => {
      const node = data.projects[projectId].nodes.find((item) => item.id === 'videonode001')
      node.status = 'generating'
    })

    const generated = await harness.tool.execute({ action: 'generate', projectId, nodeId: 'imagenode01' })
    const polled = await harness.tool.execute({ action: 'poll_video', projectId, nodeId: 'videonode001' })
    assert.deepEqual(generated, { ok: false, error: 'lead-cannot-produce' })
    assert.deepEqual(polled, { ok: false, error: 'lead-cannot-produce' })
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.deepEqual(fetches, [])
    assert.deepEqual(harness.calls, [])
    const still = await harness.tool.execute({ action: 'get_project', nodeId: 'imagenode01' })
    assert.equal(still.nodes[0].status, 'idle')
    const unchanged = await harness.tool.execute({ action: 'get_project', nodeId: 'videonode001' })
    assert.equal(unchanged.nodes[0].status, 'generating')

    const child = {
      id: 'session-child',
      session: { id: 'session-child', header: { id: 'session-child', parentSession: 'session-lead' } },
    }
    assert.equal((await harness.tool.execute({ action: 'generate', projectId, nodeId: 'imagenode01' }, { agent: child })).error, 'lead-only')
    assert.equal((await harness.tool.execute({ action: 'poll_video', projectId, nodeId: 'videonode001' }, { agent: child })).error, 'lead-only')
    assert.equal((await harness.tool.execute({
      action: 'upsert_node',
      node: { id: 'childnode01', type: 'record', prompt: '不要写' },
    }, { agent: child })).error, 'lead-only')
    assert.deepEqual(fetches, [])
    assert.equal((await harness.tool.execute({ action: 'get_project' })).nodes.some((node) => node.id === 'childnode01'), false)
  } finally {
    globalThis.fetch = originalFetch
    await harness.close()
  }
})

test('theater.generate for a wired agent still returns ok', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'lead-cannot-produce-agent-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const cwd = path.join(root, 'lead')
  await mkdir(cwd, { recursive: true })
  const parent = { id: 'session-lead', session: { id: 'session-lead', header: { id: 'session-lead', cwd }, append() {} } }
  const children = []
  let failure = null
  const registry = {
    get(id) { return id === parent.id ? parent : children.find((child) => child.id === id) },
    async create(options) {
      const events = []
      const tools = new Map()
      const bag = {
        register(definition) { tools.set(definition.name, definition) },
        guard() {},
        restrict() {},
      }
      const child = {
        id: options.sessionId,
        status: 'idle',
        session: {
          id: options.sessionId,
          header: { id: options.sessionId, createdAt: 1, ...options.meta },
          append(type, data) { events.push({ type, data }) },
          snapshotEvents: () => events,
        },
        ctx: { systemPrompt: { section() {} }, get: (name) => name === 'tools' ? bag : undefined },
        followup() {
          this.status = 'running'
          queueMicrotask(async () => {
            try {
              const written = await tools.get('edit_node').execute({ body: SENTENCE })
              if (!written?.ok) throw new Error(`edit_node failed: ${JSON.stringify(written)}`)
            } catch (error) {
              failure = error
            } finally {
              events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
              this.status = 'idle'
            }
          })
        },
      }
      options.setup(child.ctx, child)
      children.push(child)
      return { agent: child, dispose: async () => {} }
    },
  }
  const sessions = new Map([[parent.id, parent.session]])
  const theater = createTheater({
    get: (name) => name === 'agents' ? registry : name === 'sessions' ? { get: (id) => sessions.get(id) } : name === 'workingDirectory' ? { get: (session) => session.header.cwd } : undefined,
  }, createStore(), createExtensions())
  try {
    await theater.updateSettings({ runMode: 'manual' }, parent.id)
    const projectId = (await theater.state(parent.id)).activeProjectId
    const inserted = await theater.upsertNodes(projectId, [
      { id: 'writer', type: 'agent', role: 'writer', title: '编剧', context: { includeSkills: false } },
      { id: 'scene', type: 'record', title: '场', upstream: [{ id: 'writer', role: 'target' }] },
    ], parent.id)
    assert.equal(inserted.ok, true, JSON.stringify(inserted))
    const built = (await theater.state(parent.id)).project
    assert.equal(built.edges.some((edge) => edge.from === 'writer' && edge.to === 'scene' && edge.role === 'target'), true)
    const generated = await theater.generate(projectId, 'writer', parent.id)
    assert.equal(generated.ok, true, JSON.stringify(generated))
    if (failure) throw failure
    assert.equal((await theater.state(parent.id)).project.nodes.find((node) => node.id === 'scene').body, SENTENCE)
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
