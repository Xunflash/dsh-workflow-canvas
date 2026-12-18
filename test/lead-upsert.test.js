import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'

async function openCanvas() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-lead-upsert-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const sessions = new Map()
  const agents = new Map()
  const services = {
    agents: { get: (id) => agents.get(id) },
    sessions: { get: (id) => sessions.get(id) },
    workingDirectory: { get: (session) => session.header.cwd },
  }
  const theater = createTheater({ get: (name) => services[name] }, createStore(), createExtensions())
  const sessionId = 'session-lead'
  const cwd = path.join(root, 'lead')
  await mkdir(cwd, { recursive: true })
  const session = { id: sessionId, header: { id: sessionId, cwd } }
  sessions.set(sessionId, session)
  agents.set(sessionId, { id: sessionId, session })
  const created = await theater.createProject('Lead canvas', sessionId)
  const projectId = created.activeProjectId
  assert.equal((await theater.upsertNode(projectId, { id: 'worker-a', type: 'agent', title: '写手', body: '按场写' }, sessionId)).ok, true)
  assert.equal((await theater.upsertNode(projectId, { id: 'target-a', type: 'record', title: '成稿', body: 'original body', prompt: 'original prompt' }, sessionId)).ok, true)
  assert.equal((await theater.upsertNode(projectId, { id: 'source-a', type: 'record', title: '素材', body: 'source body', prompt: 'source prompt' }, sessionId)).ok, true)
  const linked = await theater.connect(projectId, 'worker-a', 'target-a', sessionId, 'target')
  assert.equal(linked.ok, true)
  assert.equal(linked.edge.role, 'target')
  return {
    theater,
    projectId,
    sessionId,
    async node(id) {
      const project = (await theater.state(sessionId)).project
      return project.nodes.find((item) => item.id === id)
    },
    async project() {
      return (await theater.state(sessionId)).project
    },
    async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}

test('a lead upsert cannot rewrite a worker target body or prompt', async () => {
  const canvas = await openCanvas()
  try {
    const bodyWrite = await canvas.theater.upsertNode(canvas.projectId, { id: 'target-a', body: 'lead rewrote body' }, canvas.sessionId)
    assert.deepEqual(bodyWrite, { ok: false, error: 'lead-write' })
    const promptWrite = await canvas.theater.upsertNode(canvas.projectId, { id: 'target-a', prompt: 'lead rewrote prompt' }, canvas.sessionId)
    assert.deepEqual(promptWrite, { ok: false, error: 'lead-write' })
    const batchWrite = await canvas.theater.upsertNodes(canvas.projectId, [{ id: 'target-a', prompt: 'batch rewrote prompt' }], canvas.sessionId)
    assert.deepEqual(batchWrite, { ok: false, error: 'lead-write' })

    const target = await canvas.node('target-a')
    assert.equal(target.body, 'original body')
    assert.equal(target.prompt, 'original prompt')

    const same = await canvas.theater.upsertNode(canvas.projectId, { id: 'target-a', body: 'original body' }, canvas.sessionId)
    assert.equal(same.ok, true)
    const titled = await canvas.theater.upsertNode(canvas.projectId, { id: 'target-a', title: 'renamed target' }, canvas.sessionId)
    assert.equal(titled.ok, true)
    const kept = await canvas.node('target-a')
    assert.equal(kept.body, 'original body')
    assert.equal(kept.prompt, 'original prompt')
    assert.equal(kept.title, 'renamed target')
  } finally {
    await canvas.close()
  }
})

test('a source outline can still be updated by the lead', async () => {
  const canvas = await openCanvas()
  try {
    const updated = await canvas.theater.upsertNode(canvas.projectId, { id: 'source-a', body: 'updated source' }, canvas.sessionId)
    assert.equal(updated.ok, true)
    const batched = await canvas.theater.upsertNodes(canvas.projectId, [{ id: 'source-a', body: 'batched source' }], canvas.sessionId)
    assert.equal(batched.ok, true)
    assert.equal((await canvas.node('source-a')).body, 'batched source')
    const target = await canvas.node('target-a')
    assert.equal(target.body, 'original body')
    assert.equal(target.prompt, 'original prompt')
  } finally {
    await canvas.close()
  }
})

test('creating a new node with a body still works', async () => {
  const canvas = await openCanvas()
  try {
    const created = await canvas.theater.upsertNode(canvas.projectId, { id: 'fresh-outline', type: 'record', body: 'new body' }, canvas.sessionId)
    assert.equal(created.ok, true)
    assert.equal((await canvas.node('fresh-outline')).body, 'new body')
    const target = await canvas.node('target-a')
    assert.equal(target.body, 'original body')
    assert.equal(target.prompt, 'original prompt')
  } finally {
    await canvas.close()
  }
})

test('a batch that contains one forbidden lead write saves nothing', async () => {
  const canvas = await openCanvas()
  try {
    const before = await canvas.project()
    const rejected = await canvas.theater.upsertNodes(canvas.projectId, [
      { id: 'source-a', body: 'batch source should not land' },
      { id: 'target-a', body: 'batch target should not land' },
      { id: 'batch-new', type: 'record', body: 'batch new should not land' },
    ], canvas.sessionId)
    assert.deepEqual(rejected, { ok: false, error: 'lead-write' })
    const after = await canvas.project()
    assert.equal(after.nodes.find((node) => node.id === 'source-a').body, 'source body')
    assert.equal(after.nodes.find((node) => node.id === 'target-a').body, 'original body')
    assert.equal(after.nodes.find((node) => node.id === 'target-a').prompt, 'original prompt')
    assert.equal(after.nodes.some((node) => node.id === 'batch-new'), false)
    assert.equal(after.nodes.length, before.nodes.length)
  } finally {
    await canvas.close()
  }
})
