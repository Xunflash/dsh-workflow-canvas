import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'

const SENTENCE = '模型写下了这一句。'

test('a model fallback is not a child write', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-writer-model-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const cwd = path.join(root, 'model')
  await mkdir(cwd, { recursive: true })
  const parent = { id: 'session-lead', session: { id: 'session-lead', header: { id: 'session-lead', cwd }, append() {} } }
  const registry = {
    get(id) { return id === parent.id ? parent : undefined },
  }
  const drafts = []
  const llm = {
    async *stream(request) {
      drafts.push({ provider: request?.provider, model: request?.model })
      yield { type: 'text-delta', text: JSON.stringify({ body: SENTENCE }) }
    },
  }
  const sessions = new Map([[parent.id, parent.session]])
  const theater = createTheater({
    get: (name) => {
      if (name === 'agents') return registry
      if (name === 'sessions') return { get: (id) => sessions.get(id) }
      if (name === 'workingDirectory') return { get: (session) => session.header.cwd }
      if (name === 'llm') return llm
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) }
      return undefined
    },
  }, createStore(), createExtensions())
  try {
    await theater.updateSettings({ runMode: 'manual' }, parent.id)
    const projectId = (await theater.state(parent.id)).activeProjectId
    const inserted = await theater.upsertNodes(projectId, [
      { id: 'writer', type: 'agent', role: 'writer', title: '编剧', provider: 'test-provider', model: 'test-model', context: { includeSkills: false } },
      { id: 'scene', type: 'record', title: '场', upstream: [{ id: 'writer', role: 'target' }] },
    ], parent.id)
    assert.equal(inserted.ok, true, JSON.stringify(inserted))
    const built = (await theater.state(parent.id)).project
    assert.equal(built.nodes.some((node) => node.type === 'image' || node.type === 'video'), false)
    assert.equal(built.nodes.find((node) => node.id === 'scene').body, '')

    const generated = await theater.generate(projectId, 'writer', parent.id)
    assert.equal(generated.ok, false, JSON.stringify(generated))
    assert.equal(generated.error, 'empty-output')
    assert.equal(drafts.length, 0)
    const project = (await theater.state(parent.id)).project
    assert.equal(project.nodes.some((node) => node.type === 'image' || node.type === 'video'), false)
    const scene = project.nodes.find((node) => node.id === 'scene')
    const agent = project.nodes.find((node) => node.id === 'writer')
    assert.notEqual(scene.body, SENTENCE)
    assert.equal(String(scene.body || '').trim(), '')
    assert.notDeepEqual(scene.writer, { source: 'model', sessionId: '' })
    assert.equal(scene.status, 'error')
    assert.equal(scene.attempts, 1)
    assert.equal(agent.status, 'error')
    assert.equal(agent.attempts, 1)
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
