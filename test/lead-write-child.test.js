import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'

const SENTENCE = '孩子写下了这一句。'

test('a child still writes the node a lead may not', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-lead-write-child-'))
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
    assert.equal(built.nodes.find((node) => node.id === 'writer').role, 'writer')
    assert.equal(built.edges.some((edge) => edge.from === 'writer' && edge.to === 'scene' && edge.role === 'target'), true)
    assert.equal(built.nodes.find((node) => node.id === 'scene').body, '')

    const rejected = await theater.upsertNode(projectId, { id: 'scene', body: '主人不该写这一句。' }, parent.id)
    assert.equal(rejected.ok, false)
    assert.equal(rejected.error, 'lead-write')
    assert.equal((await theater.state(parent.id)).project.nodes.find((node) => node.id === 'scene').body, '')

    const generated = await theater.generate(projectId, 'writer', parent.id)
    assert.equal(generated.ok, true, JSON.stringify(generated))
    if (failure) throw failure
    assert.equal((await theater.state(parent.id)).project.nodes.find((node) => node.id === 'scene').body, SENTENCE)
    await theater.setControls({ paused: true }, parent.id)
    const completed = (await theater.state(parent.id)).project
    const targetEdge = completed.edges.find((edge) => edge.from === 'writer' && edge.to === 'scene')
    assert.equal((await theater.disconnect(projectId, targetEdge.id, parent.id)).ok, true)
    assert.equal((await theater.upsertNode(projectId, { id: 'scene', body: 'Root replacement' }, parent.id)).error, 'lead-write')
    for (const body of [null, false, 0, {}, []]) assert.equal((await theater.upsertNode(projectId, { id: 'scene', body }, parent.id)).error, 'lead-write')
    assert.equal((await theater.upsertNodes(projectId, [{ id: 'scene', body: 'Root replacement', writer: null }], parent.id)).error, 'lead-write')
    assert.equal((await theater.state(parent.id)).project.nodes.find((node) => node.id === 'scene').body, SENTENCE)
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
