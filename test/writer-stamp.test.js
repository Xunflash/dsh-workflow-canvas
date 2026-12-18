import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'

const SENTENCE = '孩子写下了这一句。'
const FORGED = 'forged-session'

test('a child write is stamped and a forged upsert is ignored', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-writer-stamp-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const cwd = path.join(root, 'stamp')
  await mkdir(cwd, { recursive: true })
  const parent = { id: 'session-lead', session: { id: 'session-lead', header: { id: 'session-lead', cwd }, append() {} } }
  const children = []
  let childSessionId = ''
  let failure = null
  const registry = {
    get(id) { return id === parent.id ? parent : children.find((child) => child.id === id) },
    async create(options) {
      childSessionId = options.sessionId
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

    const generated = await theater.generate(projectId, 'writer', parent.id)
    assert.equal(generated.ok, true, JSON.stringify(generated))
    if (failure) throw failure
    const written = (await theater.state(parent.id)).project.nodes.find((node) => node.id === 'scene')
    assert.equal(written.body, SENTENCE)
    assert.equal(childSessionId.length > 0, true)
    assert.deepEqual(written.writer, { source: 'child', sessionId: childSessionId })

    const renamed = await theater.upsertNode(projectId, {
      id: 'scene',
      title: '改名',
      writer: { source: 'child', sessionId: FORGED },
    }, parent.id)
    assert.equal(renamed.ok, true, JSON.stringify(renamed))
    const kept = (await theater.state(parent.id)).project.nodes.find((node) => node.id === 'scene')
    assert.equal(kept.title, '改名')
    assert.equal(kept.body, SENTENCE)
    assert.deepEqual(kept.writer, { source: 'child', sessionId: childSessionId })

    const forged = await theater.upsertNode(projectId, {
      id: 'forged',
      type: 'record',
      title: '伪造',
      writer: { source: 'child', sessionId: FORGED },
    }, parent.id)
    assert.equal(forged.ok, true, JSON.stringify(forged))
    const claimed = (await theater.state(parent.id)).project.nodes.find((node) => node.id === 'forged')
    assert.equal(claimed.title, '伪造')
    assert.equal(claimed.body, '')
    assert.deepEqual(claimed.writer, { source: '', sessionId: '' })
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

const CHILD_DIRECT = '孩子直接写下了这一句。'
const MODEL_DIRECT = '模型直接写下了这一句。'

async function withTheater(prefix, ctxGet, run) {
  const root = await mkdtemp(path.join(tmpdir(), prefix))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const cwd = path.join(root, 'direct')
  await mkdir(cwd, { recursive: true })
  const parent = { id: 'session-lead', session: { id: 'session-lead', header: { id: 'session-lead', cwd }, append() {} } }
  const sessions = new Map([[parent.id, parent.session]])
  const theater = createTheater({
    get: (name) => {
      if (name === 'sessions') return { get: (id) => sessions.get(id) }
      if (name === 'workingDirectory') return { get: (session) => session.header.cwd }
      return ctxGet(name, parent)
    },
  }, createStore(), createExtensions())
  try {
    await theater.updateSettings({ runMode: 'manual' }, parent.id)
    return await run(theater, parent)
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
}

test('a direct draft save stamps a child text return and a model fallback', async () => {
  let childSessionId = ''
  await withTheater('canvas-writer-direct-child-', (name, parent) => {
    if (name !== 'agents') return undefined
    return {
      get(id) { return id === parent.id ? parent : null },
      async create(options) {
        childSessionId = options.sessionId
        const events = []
        const bag = { register() {}, guard() {}, restrict() {} }
        const child = {
          id: options.sessionId,
          status: 'idle',
          session: {
            id: options.sessionId,
            header: { id: options.sessionId, createdAt: 1, ...options.meta },
            append(type, data) { events.push({ type, data }) },
            snapshotEvents: () => events,
          },
          ctx: { systemPrompt: { section() {} }, get: (tool) => tool === 'tools' ? bag : undefined },
          followup() {
            this.status = 'running'
            queueMicrotask(() => {
              events.push({
                type: 'assistant/message',
                data: { message: { content: [{ type: 'text', text: JSON.stringify({ body: CHILD_DIRECT }) }] } },
              })
              events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
              this.status = 'idle'
            })
          },
        }
        options.setup(child.ctx, child)
        return { agent: child, dispose: async () => {} }
      },
    }
  }, async (theater, parent) => {
    const projectId = (await theater.state(parent.id)).activeProjectId
    const inserted = await theater.upsertNode(projectId, {
      id: 'direct', type: 'record', title: '直接', context: { includeSkills: false },
    }, parent.id)
    assert.equal(inserted.ok, true, JSON.stringify(inserted))
    const generated = await theater.generate(projectId, 'direct', parent.id)
    assert.equal(generated.ok, true, JSON.stringify(generated))
    const node = (await theater.state(parent.id)).project.nodes.find((item) => item.id === 'direct')
    assert.equal(node.body, CHILD_DIRECT)
    assert.equal(childSessionId.length > 0, true)
    assert.deepEqual(node.writer, { source: 'child', sessionId: childSessionId })
  })

  let streamCalls = 0
  await withTheater('canvas-writer-direct-model-', (name, parent) => {
    if (name === 'agents') return { get(id) { return id === parent.id ? parent : null } }
    if (name === 'llm') return { async *stream() {
      streamCalls += 1
      yield { type: 'text-delta', text: JSON.stringify({ body: MODEL_DIRECT }) }
    } }
    return undefined
  }, async (theater, parent) => {
    const projectId = (await theater.state(parent.id)).activeProjectId
    const inserted = await theater.upsertNode(projectId, {
      id: 'model', type: 'record', title: '模型', provider: 'mock', model: 'mock', context: { includeSkills: false },
    }, parent.id)
    assert.equal(inserted.ok, true, JSON.stringify(inserted))
    const before = (await theater.state(parent.id)).project.nodes.find((item) => item.id === 'model')
    const generated = await theater.generate(projectId, 'model', parent.id)
    assert.equal(generated.ok, false, JSON.stringify(generated))
    assert.equal(generated.error, 'empty-output')
    const node = (await theater.state(parent.id)).project.nodes.find((item) => item.id === 'model')
    assert.notEqual(node.body, MODEL_DIRECT)
    assert.equal(node.body, before.body)
    assert.equal(String(node.body || '').trim(), '')
    assert.notDeepEqual(node.writer, { source: 'model', sessionId: '' })
    assert.equal(streamCalls, 0)
    assert.equal(node.status, 'error')
    assert.equal(node.attempts, 1)
  })
})
