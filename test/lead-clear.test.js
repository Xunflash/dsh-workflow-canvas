import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'

const SENTENCE = '孩子写下的一句。'
const NEXT_SENTENCE = '写手还在写下一句。'

async function openCanvas() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-lead-clear-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const store = createStore()
  await store.snapshot()
  const theater = createTheater({ get() { return undefined } }, store, createExtensions())
  await theater.updateSettings({ runMode: 'manual' })
  const projectId = (await theater.createProject('Lead clear')).activeProjectId
  assert.equal((await theater.upsertNode(projectId, { id: 'writer-a', type: 'agent', title: '写手', body: '按场写' })).ok, true)
  assert.equal((await theater.upsertNode(projectId, { id: 'target-a', type: 'record', title: '成稿', body: SENTENCE })).ok, true)
  const linked = await theater.connect(projectId, 'writer-a', 'target-a', undefined, 'target')
  assert.equal(linked.ok, true)
  assert.equal(linked.edge.role, 'target')
  await store.update((data) => {
    const owner = data.projects[projectId].nodes.find((node) => node.id === 'writer-a')
    owner.status = 'done'
  })
  return {
    theater,
    store,
    projectId,
    async node(id) {
      const project = (await theater.state()).project
      return project.nodes.find((item) => item.id === id)
    },
    async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}

test('a blank lead edit does not erase a worker target', async () => {
  const canvas = await openCanvas()
  try {
    const owner = await canvas.node('writer-a')
    assert.equal(owner.status, 'done')
    const project = (await canvas.theater.state()).project
    assert.equal(project.edges.some((edge) => edge.from === 'writer-a' && edge.to === 'target-a' && edge.role === 'target'), true)
    assert.equal(project.nodes.find((node) => node.id === 'target-a').body, SENTENCE)

    const cleared = await canvas.theater.upsertNode(canvas.projectId, { id: 'target-a', body: '' })
    assert.deepEqual(cleared, { ok: false, error: 'lead-write' })
    assert.equal((await canvas.node('target-a')).body, SENTENCE)

    await canvas.store.update((data) => {
      const writer = data.projects[canvas.projectId].nodes.find((node) => node.id === 'writer-a')
      writer.status = 'generating'
    })
    const written = await canvas.theater.upsertNode(canvas.projectId, { id: 'target-a', body: NEXT_SENTENCE })
    assert.deepEqual(written, { ok: false, error: 'lead-write' })
    assert.equal((await canvas.node('target-a')).body, SENTENCE)
  } finally {
    await canvas.close()
  }
})
